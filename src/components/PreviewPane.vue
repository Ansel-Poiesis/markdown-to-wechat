<script setup lang="ts">
import { ref, computed, nextTick, onMounted, onUnmounted, watch } from 'vue'
import { useThemeStore } from '@/stores/theme'
import { useSettingsStore } from '@/stores/settings'
import type { BlockLineAnchor, FigureLocateTarget } from '@/types'
import AppIcon from '@/components/ui/AppIcon.vue'

const props = defineProps<{
  html: string | null
  error?: string
  scrollRatio?: number
  visibleLine?: number
  anchors?: BlockLineAnchor[]
  figureTarget?: FigureLocateTarget
}>()

const emit = defineEmits<{
  'locate-line': [line: number]
}>()

const themeStore = useThemeStore()
const settingsStore = useSettingsStore()
const scrollHost = ref<HTMLElement>()
const hostWidth = ref(0)
let resizeObserver: ResizeObserver | null = null
let resizeFrame: number | null = null

// Desktop / Mobile preview toggle
const previewDevice = ref<'desktop' | 'mobile'>('mobile')

const WECHAT_DESKTOP_ARTICLE_WIDTH = 677
const WECHAT_MOBILE_ARTICLE_WIDTH = 375

const previewWidth = computed(() =>
  previewDevice.value === 'mobile' ? WECHAT_MOBILE_ARTICLE_WIDTH : WECHAT_DESKTOP_ARTICLE_WIDTH,
)

const previewZoom = computed(() => Number(settingsStore.previewZoom) || 1)
const effectiveZoom = computed(() => {
  const desiredZoom = previewZoom.value
  const availableWidth = hostWidth.value
  if (!availableWidth) return desiredZoom
  const basePadding = previewDevice.value === 'desktop' ? 0 : 48
  const fitZoom = Math.max(0.1, (availableWidth - basePadding) / previewWidth.value)
  return Math.max(0.1, Math.min(desiredZoom, fitZoom))
})
const previewSidePadding = computed(() => {
  if (previewDevice.value === 'desktop') return 0
  const availableWidth = hostWidth.value
  const scaledWidth = previewWidth.value * effectiveZoom.value
  if (!availableWidth) return 24
  return Math.max(0, Math.min(24, (availableWidth - scaledWidth) / 2))
})

const previewCanvasStyle = computed(() => ({
  '--preview-canvas-min': `${Math.round(
    previewWidth.value * effectiveZoom.value + previewSidePadding.value * 2,
  )}px`,
  '--preview-canvas-x-padding': `${previewSidePadding.value}px`,
}))

const previewStyle = computed(() => ({
  width: `${previewWidth.value}px`,
  maxWidth: `${previewWidth.value}px`,
  zoom: String(effectiveZoom.value),
}))

const contentStyle = computed(() => ({
  width: '100%',
}))

function getTopLevelBlockContainer(host: HTMLElement): HTMLElement | null {
  const wrapper = host.querySelector<HTMLElement>('.preview-page > div')
  if (!wrapper) return null
  if (wrapper.children.length === 1 && wrapper.firstElementChild?.tagName === 'SECTION') {
    return wrapper.firstElementChild as HTMLElement
  }
  return wrapper
}

function getTopLevelBlocks(host: HTMLElement): HTMLElement[] {
  const container = getTopLevelBlockContainer(host)
  if (!container) return []
  return Array.from(container.children).filter(
    (node): node is HTMLElement => node instanceof HTMLElement,
  )
}

function centerPreview() {
  void nextTick(() => {
    const el = scrollHost.value
    if (!el) return
    const maxLeft = el.scrollWidth - el.clientWidth
    el.scrollLeft = maxLeft > 0 ? maxLeft / 2 : 0
  })
}

function setPreviewDevice(device: 'desktop' | 'mobile') {
  previewDevice.value = device
  settingsStore.previewZoom = device === 'mobile' ? '1.25' : '1'
  centerPreview()
}

function scrollByAnchors(line: number): boolean {
  const host = scrollHost.value
  const anchors = props.anchors
  if (!host || !anchors?.length) return false
  const blocks = getTopLevelBlocks(host)
  if (!blocks.length) return false
  const maxScroll = host.scrollHeight - host.clientHeight
  if (maxScroll <= 0) return true

  const sorted = anchors
  if (line <= sorted[0]!.startLine) {
    host.scrollTop = 0
    return true
  }

  let current = sorted[0]!
  let next: BlockLineAnchor | undefined
  for (let i = 0; i < sorted.length; i++) {
    const anchor = sorted[i]!
    if (anchor.startLine <= line) {
      current = anchor
      next = sorted[i + 1]
    } else {
      next = anchor
      break
    }
  }

  const currentEl = blocks[current.blockIndex]
  if (!currentEl) return false

  const hostRect = host.getBoundingClientRect()
  const topOf = (el: HTMLElement) => el.getBoundingClientRect().top - hostRect.top + host.scrollTop
  const currentTop = topOf(currentEl)
  const currentHeight = currentEl.getBoundingClientRect().height

  let targetTop = currentTop
  if (line <= current.endLine) {
    const span = Math.max(1, current.endLine - current.startLine + 1)
    const frac = Math.min(1, Math.max(0, (line - current.startLine) / span))
    targetTop = currentTop + frac * currentHeight
  } else if (next && blocks[next.blockIndex]) {
    const nextTop = topOf(blocks[next.blockIndex]!)
    const gap = Math.max(1, next.startLine - current.endLine)
    const frac = Math.min(1, Math.max(0, (line - current.endLine) / gap))
    const currentBottom = currentTop + currentHeight
    targetTop = currentBottom + frac * Math.max(0, nextTop - currentBottom)
  } else {
    targetTop = currentTop + currentHeight
  }

  const clamped = Math.max(0, Math.min(maxScroll, targetTop - 24))
  host.scrollTop = clamped
  return true
}

function handlePreviewClick(event: MouseEvent) {
  const host = scrollHost.value
  const anchors = props.anchors
  if (!host || !anchors?.length) return
  if (window.getSelection()?.toString().trim()) return
  const target = event.target as HTMLElement | null
  if (!target || target.closest('a')) return
  const container = getTopLevelBlockContainer(host)
  if (!container) return
  let node: HTMLElement | null = target
  while (node && node.parentElement !== container) {
    node = node.parentElement
  }
  if (!node) return
  const blocks = Array.from(container.children)
  const blockIndex = blocks.indexOf(node)
  if (blockIndex < 0) return
  const anchor = anchors.find((item) => item.blockIndex === blockIndex) ?? anchors[blockIndex]
  if (anchor && anchor.startLine >= 1) {
    emit('locate-line', anchor.startLine)
  }
}

function resolveTargetImage(
  host: HTMLElement,
  target: FigureLocateTarget,
): { image?: HTMLImageElement; allImages: HTMLImageElement[] } {
  const allImages = Array.from(host.querySelectorAll<HTMLImageElement>('.preview-page img'))
  if (!allImages.length) return { allImages }

  // 1. Prefer exact block anchor match by source line or blockIndex.
  if (props.anchors?.length && (target.line !== undefined || target.blockIndex !== undefined)) {
    const blocks = getTopLevelBlocks(host)
    const anchor =
      (target.blockIndex !== undefined
        ? props.anchors.find((a) => a.blockIndex === target.blockIndex)
        : undefined) ??
      (target.line !== undefined
        ? props.anchors.find(
            (a) => a.kind === 'image' && target.line! >= a.startLine && target.line! <= a.endLine,
          )
        : undefined)
    if (anchor && blocks[anchor.blockIndex]) {
      const anchoredImg = blocks[anchor.blockIndex]!.querySelector<HTMLImageElement>('img')
      if (anchoredImg) return { image: anchoredImg, allImages }
    }
  }

  // 2. Prefer standalone block figures (outside inline <p> text) to eliminate inline-image index drift.
  const standaloneImages = allImages.filter((img) => !img.closest('p'))
  const candidates = standaloneImages.length ? standaloneImages : allImages

  const matchIn = (pool: HTMLImageElement[]): HTMLImageElement | undefined => {
    const occurrence = target.altOccurrence ?? 0
    if (target.src) {
      const exactSrcAndAlt = pool.filter(
        (img) => img.getAttribute('src') === target.src && img.alt === target.alt,
      )
      if (exactSrcAndAlt.length) return exactSrcAndAlt[occurrence] ?? exactSrcAndAlt[0]
      const exactSrc = pool.filter((img) => img.getAttribute('src') === target.src)
      if (exactSrc.length) return exactSrc[0]
    }
    const direct = pool[target.index]
    if (direct && direct.alt === target.alt) return direct
    const altMatches = pool.filter((img) => img.alt === target.alt)
    if (altMatches.length) return altMatches[occurrence] ?? altMatches[0]
    return direct
  }

  const image = matchIn(candidates) ?? matchIn(allImages)
  return { image, allImages }
}

// Locate the actual image after the editor selection and the preview have both settled.
watch(
  () => props.figureTarget,
  (target, _, onCleanup) => {
    const host = scrollHost.value
    if (!host || !target) return
    const { image, allImages } = resolveTargetImage(host, target)
    if (!image) return
    const resolvedIndex = allImages.indexOf(image)
    let frame = 0
    const align = () => {
      if (!host.contains(image)) return
      const top = image.getBoundingClientRect().top - host.getBoundingClientRect().top
      host.scrollTop += top - Math.min(144, host.clientHeight * 0.25)
    }
    const schedule = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(align)
      })
    }
    // Earlier local images can still change the target's position while decoding.
    const pending = allImages
      .slice(0, resolvedIndex + 1)
      .filter((i) => !i.complete && i.src.startsWith('data:'))
    for (const i of pending) i.addEventListener('load', schedule, { once: true })
    schedule()
    onCleanup(() => {
      cancelAnimationFrame(frame)
      for (const i of pending) i.removeEventListener('load', schedule)
    })
  },
  { flush: 'post' },
)

// Prefer block-anchor line sync when anchors are available.
watch(
  () => props.visibleLine,
  (line) => {
    if (line === undefined) return
    scrollByAnchors(line)
  },
)

// Fallback ratio sync when block anchors are unavailable.
watch(
  () => props.scrollRatio,
  (ratio) => {
    if (ratio === undefined || !scrollHost.value || props.anchors?.length) return
    const el = scrollHost.value
    const maxScroll = el.scrollHeight - el.clientHeight
    if (maxScroll <= 0) return
    el.scrollTop = ratio * maxScroll
  },
)

watch(
  [previewDevice, () => settingsStore.previewZoom, () => props.html, effectiveZoom],
  centerPreview,
  {
    flush: 'post',
  },
)

onMounted(() => {
  resizeObserver = new ResizeObserver((entries) => {
    const width = entries[0]?.contentRect.width ?? 0
    if (resizeFrame !== null) cancelAnimationFrame(resizeFrame)
    // The fitted preview can change scrollbars. Defer its reactive layout write
    // beyond observer delivery to avoid ResizeObserver feedback-loop errors.
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = null
      if (hostWidth.value !== width) hostWidth.value = width
    })
  })
  if (scrollHost.value) {
    hostWidth.value = scrollHost.value.clientWidth
    resizeObserver.observe(scrollHost.value)
  }
  centerPreview()
})

onUnmounted(() => {
  if (resizeFrame !== null) cancelAnimationFrame(resizeFrame)
  resizeObserver?.disconnect()
  resizeObserver = null
})

defineExpose({ scrollHost })
</script>

<template>
  <section class="workspace-panel" aria-label="预览区">
    <div class="panel-toolbar">
      <div class="panel-heading">
        <span class="panel-heading__icon"><AppIcon name="eye" :size="15" /></span>
        <strong class="panel-heading__label">输出预览</strong>
      </div>
      <div class="flex items-center gap-2">
        <!-- Device toggle -->
        <div class="preview-device-switch" aria-label="预览设备">
          <button
            type="button"
            class="preview-device-button"
            :class="{ 'preview-device-button--active': previewDevice === 'mobile' }"
            title="移动端预览 (375px)"
            :aria-pressed="previewDevice === 'mobile'"
            @click="setPreviewDevice('mobile')"
          >
            <AppIcon name="smartphone" :size="14" />
            <span>手机</span>
          </button>
          <button
            type="button"
            class="preview-device-button"
            :class="{ 'preview-device-button--active': previewDevice === 'desktop' }"
            title="网页端预览"
            :aria-pressed="previewDevice === 'desktop'"
            @click="setPreviewDevice('desktop')"
          >
            <AppIcon name="monitor" :size="14" />
            <span>网页</span>
          </button>
        </div>
      </div>
    </div>
    <div ref="scrollHost" class="preview-scroll">
      <p
        v-if="error"
        role="alert"
        class="m-5 self-start rounded-md border border-border bg-surface p-4 text-sm leading-relaxed text-danger"
      >
        {{ error }}
      </p>
      <div v-else-if="html !== null" class="preview-canvas" :style="previewCanvasStyle">
        <article
          class="preview-page"
          :style="{ ...previewStyle, background: themeStore.themeBase.canvas || '#ffffff' }"
          @click="handlePreviewClick"
        >
          <div :style="contentStyle" v-html="html" />
        </article>
      </div>
    </div>
  </section>
</template>

<style scoped>
.preview-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  background: var(--color-workspace);
  display: grid;
  margin: 0 12px 12px;
  border-radius: 12px;
  box-shadow: var(--shadow-inset);
}

.preview-canvas {
  width: max-content;
  min-width: max(100%, var(--preview-canvas-min, 100%));
  min-height: 100%;
  padding: 22px var(--preview-canvas-x-padding, 24px) 22px;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  box-sizing: border-box;
}

.preview-page {
  min-height: calc(100dvh - 170px);
  flex: 0 0 auto;
  overflow: hidden;
  overflow-wrap: break-word;
  border-radius: 3px;
  box-shadow: var(--shadow-canvas);
  transition:
    width 0.2s ease,
    box-shadow 0.2s ease;
}

.preview-device-switch {
  display: flex;
  gap: 3px;
  padding: 3px;
  border-radius: 10px;
  border: 1px solid var(--color-border-subtle);
  background: var(--color-bg);
}

.preview-device-button {
  min-height: 34px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 0 11px;
  border-radius: 7px;
  color: var(--color-text-secondary);
  font-size: 13px;
  font-weight: 550;
  white-space: nowrap;
  transition:
    color 150ms ease,
    background-color 150ms ease,
    box-shadow 150ms ease;
}

.preview-device-button:hover {
  color: var(--color-text);
}

.preview-device-button--active {
  color: var(--color-text);
  background: var(--color-surface-pressed);
  box-shadow: var(--shadow-inset-soft);
  font-weight: 650;
}

@media (max-width: 767px) {
  .panel-toolbar {
    padding-top: 8px;
    padding-bottom: 8px;
  }
  .preview-scroll {
    margin: 0 10px 10px;
  }
  .preview-device-button {
    min-height: 44px;
    padding: 0 12px;
  }
}
</style>
