<script setup lang="ts">
import { computed, ref, nextTick, onMounted, onBeforeUnmount, watch } from 'vue'
import { usesPhotoGroups } from '@/config/reading'
import { EditorView, basicSetup } from 'codemirror'
import { createDocumentTextReader } from '@/utils/documentText'
import { createFigureHistoryTracker } from '@/utils/figureHistory'
import { inspectImagePlacement, placeImage, type ImageAction } from '@/utils/imagePlacement'
import { embeddedImageFold } from '@/utils/embeddedImageFold'
import { Compartment } from '@codemirror/state'
import { markdown } from '@codemirror/lang-markdown'
import { keymap } from '@codemirror/view'
import { oneDark, oneDarkHighlightStyle, color as oneDarkColor } from '@codemirror/theme-one-dark'
import { markdownCommandsKeymap } from '@/composables/useMarkdownCommands'
import { computeFormatDiffSummary, useAiFormatting } from '@/composables/useAiFormatting'
import { markdownToPlainText } from '@/composables/usePlainText'
import { useEditorStore } from '@/stores/editor'
import { useDraftStore } from '@/stores/drafts'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import {
  processImageFile,
  getImageFilesFromClipboard,
  getImageFilesFromDragDrop,
  formatFileSize,
} from '@/composables/useImageUpload'
import type { FigureLocateTarget } from '@/types'
import AppIcon from '@/components/ui/AppIcon.vue'
import AiFormatConfirmModal from '@/components/modals/AiFormatConfirmModal.vue'

defineOptions({ inheritAttrs: false })

const props = defineProps<{
  modelValue: string
  saveRevision: number
  saveFailed: boolean
  locateLine?: { line: number; seq: number }
}>()
const emit = defineEmits<{
  'update:modelValue': [value: string]
  loadSample: []
  scroll: [ratio: number]
  'visible-line': [line: number]
  locateImage: [target: FigureLocateTarget]
}>()

const editorHost = ref<HTMLDivElement>()
const editorStore = useEditorStore()
const draftStore = useDraftStore()
const settings = useSettingsStore()
const ui = useUiStore()
const readDocumentText = createDocumentTextReader()
let view: EditorView | null = null
let suppressScrollEmitUntil = 0

const isPhotoGroupTheme = computed(() => usesPhotoGroups(settings.activeStylePreset))
const imageFoldCompartment = new Compartment()
const imageFold = computed(() => (isPhotoGroupTheme.value ? embeddedImageFold : []))
watch(imageFold, (extension) => {
  view?.dispatch({ effects: imageFoldCompartment.reconfigure(extension) })
})

const DARK_TOKEN_COLOR_OVERRIDES = new Map<string, string>([
  [oneDarkColor.coral.toLowerCase(), '#f28b92'],
  [oneDarkColor.stone.toLowerCase(), '#9aa6ba'],
])

function buildDarkEditorTheme() {
  const overrides: Record<string, { color: string }> = {
    '.cm-gutters': { color: '#9aa6ba' },
  }
  const rules = oneDarkHighlightStyle.module?.getRules() ?? ''
  for (const line of rules.split('\n')) {
    const match = /^([^{]+)\{([^}]+)\}/.exec(line.trim())
    if (!match) continue
    const selector = match[1]?.trim()
    const body = match[2] ?? ''
    const colorMatch = /(?:^|;)\s*color\s*:\s*(#[0-9a-fA-F]{3,8})\b/i.exec(body)
    const replacement = colorMatch?.[1]
      ? DARK_TOKEN_COLOR_OVERRIDES.get(colorMatch[1].toLowerCase())
      : undefined
    if (selector && replacement) {
      overrides[selector] = { color: replacement }
    }
  }
  return [oneDark, EditorView.theme(overrides, { dark: true })]
}

const darkEditorTheme = buildDarkEditorTheme()

const colorModeCompartment = new Compartment()
const editorStyle = computed(() => ({
  fontSize: `${Number(settings.fontSize) || 16}px`,
}))

// Track which format mode is active for toggle styling
const formatMode = ref<'none' | 'pure' | 'format'>('none')
let formatJustApplied = false
const modelValue = computed(() => props.modelValue)
const aiDiffDismissed = ref(false)

const {
  confirmOpen,
  formatLoading,
  requiresApiKey,
  hasBrowserApiKey,
  canUndo,
  formatDiffSummary,
  requestFormat,
  closeConfirm,
  confirmFormat,
  cancelFormat,
  undoFormat,
  clearBrowserApiKey,
} = useAiFormatting({
  content: modelValue,
  documentId: computed(() => draftStore.activeDraftId),
  applyContent: (value) => {
    formatJustApplied = true
    emit('update:modelValue', value)
  },
  onApplied: () => {
    aiDiffDismissed.value = false
    formatMode.value = 'format'
  },
  onUndone: () => {
    aiDiffDismissed.value = false
    formatMode.value = 'none'
  },
})

const articleCheckSummary = computed(() => {
  if (!confirmOpen.value) return ''
  const summary = computeFormatDiffSummary('', props.modelValue)
  const numbers = summary.addedNumbers.length
  const urls = summary.addedUrls.length
  if (!urls && !numbers) return ''
  return `当前稿件含 ${numbers} 处数字、${urls} 个外链，整理后建议快速核对。`
})

const aiDiffWarning = computed(() => {
  if (aiDiffDismissed.value) return ''
  const summary = formatDiffSummary.value
  if (!summary?.hasSuspiciousChanges) return ''
  const detailParts: string[] = []
  const numberChanges = summary.addedNumbers.length + summary.missingNumbers.length
  const urlChanges = summary.addedUrls.length + summary.missingUrls.length
  if (numberChanges > 0) detailParts.push(`${numberChanges} 处数字`)
  if (urlChanges > 0) detailParts.push(`${urlChanges} 处链接`)
  const largeWordShift =
    Math.abs(summary.wordDelta) > Math.max(20, Math.round(summary.originalWordCount * 0.15))
  const wordPart = largeWordShift
    ? summary.wordDelta < 0
      ? `正文减少 ${Math.abs(summary.wordDelta)} 字`
      : `正文增加 ${summary.wordDelta} 字`
    : ''
  if (detailParts.length && wordPart) {
    return `辅助排版可能改动了 ${detailParts.join('和')}，且${wordPart}，请核对原文或一键撤销。`
  }
  if (detailParts.length) {
    return `辅助排版可能改动了 ${detailParts.join('和')}，请核对原文或一键撤销。`
  }
  if (wordPart) {
    return `辅助排版使${wordPart}，请核对原文或一键撤销。`
  }
  return '辅助排版存在较大内容变化，请核对原文或一键撤销。'
})

function handleConfirmFormat(apiKey: string) {
  void confirmFormat(apiKey)
}

function handleClearApiKey() {
  clearBrowserApiKey()
  ui.showToast('已清除当前会话暂存的 API Key', 'info')
}

const figureOpen = ref(false)
const currentLine = ref(1)
const lastFigureLine = ref(1)
const figureHistory = createFigureHistoryTracker()
const figureUndoDepth = ref(0)
const canUndoFigure = computed(() => figureUndoDepth.value > 0)
const hasImageSyntax = computed(() => props.modelValue.includes('!['))
// Keep collapsed figure rail zero-cost during typing; inspect full placement only when expanded.
const figures = computed(() =>
  figureOpen.value && hasImageSyntax.value ? inspectImagePlacement(props.modelValue) : [],
)
const selectedFigure = computed(() => {
  const match = figures.value.find(
    (f) => currentLine.value >= f.startLine && currentLine.value <= f.endLine,
  )
  return (
    match ?? figures.value.find((f) => f.startLine === lastFigureLine.value) ?? figures.value[0]
  )
})
watch(selectedFigure, (f) => {
  if (f) lastFigureLine.value = f.startLine
})
watch(
  () => draftStore.activeDraftId,
  () => {
    figureOpen.value = false
    lastFigureLine.value = 1
    figureHistory.reset()
    figureUndoDepth.value = 0
    aiDiffDismissed.value = false
  },
)
watch(hasImageSyntax, (hasImages) => {
  if (!hasImages) figureOpen.value = false
})

function extractFigureSrc(lineNumber: number): string | undefined {
  if (!view || lineNumber < 1 || lineNumber > view.state.doc.lines) return undefined
  const text = view.state.doc.line(lineNumber).text.trim()
  const match = /^!\[[^\]]*\]\((?:<([^>\r\n]+)>|([^)\s]+))/.exec(text)
  return match?.[1] || match?.[2] || undefined
}

function toggleFigure() {
  figureOpen.value = !figureOpen.value
  if (figureOpen.value) {
    void nextTick(() => {
      if (selectedFigure.value) locateFigure(selectedFigure.value.startLine)
    })
  }
}

// An image can occupy half the preview while its source fits on one line.
// The editor's normal percentage scroll is not a useful locator here.
async function revealFigure() {
  await nextTick()
  const selected = selectedFigure.value
  if (!view || !figureOpen.value || !selected) return
  const targetAlt = selected.alts[0] ?? ''
  const targetSrc = extractFigureSrc(selected.startLine)
  let index = 0
  let altOccurrence = 0
  for (const group of figures.value) {
    if (group === selected) {
      emit('locateImage', {
        index,
        alt: targetAlt,
        src: targetSrc,
        line: selected.startLine,
        altOccurrence,
      })
      return
    }
    for (const alt of group.alts) {
      if (alt === targetAlt) altOccurrence += 1
    }
    index += group.alts.length
  }
}

function locateFigure(line: number) {
  if (!view || line > view.state.doc.lines) return
  suppressScrollEmitUntil = performance.now() + 350
  view.dispatch({ selection: { anchor: view.state.doc.line(line).from }, scrollIntoView: true })
  void revealFigure()
}
function adjustFigure(action: ImageAction) {
  const f = selectedFigure.value
  if (!view || !f || formatLoading.value) return
  const doc = readDocumentText(view.state.doc)
  if (doc !== props.modelValue && doc !== props.modelValue.replace(/\r\n?/g, '\n')) return
  const change = placeImage(doc, f.startLine, action)
  if (!change) return
  suppressScrollEmitUntil = performance.now() + 350
  view.dispatch(figureHistory.tagFigureChange({ ...change, scrollIntoView: true }))
  figureUndoDepth.value = figureHistory.depth()
  void revealFigure()
}
function undoFigure() {
  if (!view || !canUndoFigure.value) return
  suppressScrollEmitUntil = performance.now() + 350
  const undid = figureHistory.undoFigure(view)
  figureUndoDepth.value = figureHistory.depth()
  if (undid) void revealFigure()
}

function handlePure() {
  const stripped = markdownToPlainText(props.modelValue)
  formatJustApplied = true
  aiDiffDismissed.value = false
  emit('update:modelValue', stripped)
  formatMode.value = 'pure'
  ui.showToast('已清除格式', 'info')
}

function handleAutoFormat() {
  if (formatLoading.value) {
    cancelFormat()
    return
  }
  requestFormat()
}

const saveLabel = ref('已自动保存')
const saveVisible = ref(false)
let fadeTimer: ReturnType<typeof setTimeout> | null = null

function showSaveState(label: string, keepVisible = false) {
  saveLabel.value = label
  saveVisible.value = true
  if (fadeTimer) clearTimeout(fadeTimer)
  if (!keepVisible && label !== '保存中...') {
    fadeTimer = setTimeout(() => {
      saveVisible.value = false
    }, 2000)
  }
}

function wrapSelection(editorView: EditorView, before: string, after: string) {
  const state = editorView.state
  const { from, to } = state.selection.main
  const selected = state.sliceDoc(from, to)
  const replacement = `${before}${selected || '文本'}${after}`
  editorView.dispatch({
    changes: { from, to, insert: replacement },
    selection: {
      anchor: from + before.length,
      head: from + before.length + (selected || '文本').length,
    },
  })
  return true
}

const formatKeymap = keymap.of([
  { key: 'Mod-b', run: (v) => wrapSelection(v, '**', '**') },
  { key: 'Mod-i', run: (v) => wrapSelection(v, '*', '*') },
  { key: 'Mod-Shift-x', run: (v) => wrapSelection(v, '~~', '~~') },
  { key: 'Mod-Shift-h', run: (v) => wrapSelection(v, '==', '==') },
  { key: 'Mod-e', run: (v) => wrapSelection(v, '`', '`') },
])

async function insertImages(files: File[], target: EditorView, from: number, to = from) {
  const originalDoc = target.state.doc
  const originalDraftId = draftStore.activeDraftId
  try {
    const results = []
    for (const file of files) {
      if (view !== target) return
      ui.showToast(`处理图片 ${file.name}...`, 'info')
      results.push(await processImageFile(file))
    }
    if (view !== target) return
    // Avoid inserting into a newly selected draft or stale offsets while decoding images.
    if (target.state.doc !== originalDoc || draftStore.activeDraftId !== originalDraftId) {
      ui.showToast('处理图片期间原稿已变化，请重新粘贴或拖入图片。', 'warning')
      return
    }
    const humanist = usesPhotoGroups(settings.activeStylePreset)
    const grouped = humanist && (results.length === 2 || results.length === 3)
    const lines = results.map(({ markdown: md }) => (humanist ? md.slice(0, -1) + ' "")' : md))
    const snippet = humanist
      ? '\n\n' + lines.join(grouped ? '\n' : '\n\n') + '\n\n'
      : lines.join('\n\n')
    target.dispatch({
      changes: { from, to, insert: snippet },
      selection: { anchor: from + snippet.length },
    })
    const size = results.reduce((total, result) => total + result.compressedSize, 0)
    ui.showToast(
      grouped
        ? '已排成图组。图片行之间加空行即可拆开。'
        : `已插入 ${results.length} 张图片 (${formatFileSize(size)})`,
      'success',
    )
  } catch (error) {
    if (view !== target) return
    ui.showToast(
      error instanceof Error ? `图片插入失败：${error.message}` : '图片插入失败，请重试。',
      'error',
    )
  }
}

onMounted(() => {
  if (!editorHost.value) return
  view = new EditorView({
    doc: props.modelValue,
    extensions: [
      basicSetup,
      markdown(),
      markdownCommandsKeymap(),
      formatKeymap,
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({ 'aria-label': 'Markdown 原稿编辑器' }),
      imageFoldCompartment.of(imageFold.value),
      colorModeCompartment.of(ui.colorMode === 'dark' ? darkEditorTheme : []),
      EditorView.updateListener.of((update) => {
        if (update.docChanged || update.selectionSet)
          currentLine.value = update.state.doc.lineAt(update.state.selection.main.head).number
        if (update.docChanged) {
          figureHistory.onTransactions(update.transactions, true)
          figureUndoDepth.value = figureHistory.depth()
          emit('update:modelValue', readDocumentText(update.state.doc))
          showSaveState('保存中...')
        }
      }),
      EditorView.domEventHandlers({
        scroll: (_event, v) => {
          if (performance.now() < suppressScrollEmitUntil) return
          const scroller = v.scrollDOM
          const maxScroll = scroller.scrollHeight - scroller.clientHeight
          if (maxScroll > 0) {
            emit('scroll', scroller.scrollTop / maxScroll)
          }
          try {
            const block = v.lineBlockAtHeight(scroller.scrollTop)
            const lineObj = v.state.doc.lineAt(block.from)
            const frac =
              block.height > 0
                ? Math.min(0.99, Math.max(0, (scroller.scrollTop - block.top) / block.height))
                : 0
            emit('visible-line', lineObj.number + frac)
          } catch {
            // Fallback to scroll ratio when line block height cannot be resolved yet.
          }
        },
        paste: (event, v) => {
          const files = getImageFilesFromClipboard(event)
          if (files.length === 0) return false
          event.preventDefault()
          const { from, to } = v.state.selection.main
          void insertImages(files, v, from, to)
          return true
        },
        drop: (event, v) => {
          const files = getImageFilesFromDragDrop(event)
          if (files.length === 0) return false
          const pos = v.posAtCoords({ x: event.clientX, y: event.clientY })
          if (pos === null) return false
          event.preventDefault()
          void insertImages(files, v, pos)
          return true
        },
      }),
    ],
    parent: editorHost.value,
  })
  editorStore.editorView = view as unknown
})

onBeforeUnmount(() => {
  if (fadeTimer) clearTimeout(fadeTimer)
  if (editorStore.editorView === view) editorStore.editorView = null
  view?.destroy()
  view = null
})

watch(
  () => props.locateLine,
  (req) => {
    if (!req || !view) return
    const targetLine = Math.max(1, Math.min(view.state.doc.lines, Math.round(req.line)))
    const lineInfo = view.state.doc.line(targetLine)
    suppressScrollEmitUntil = performance.now() + 450
    view.dispatch({
      selection: { anchor: lineInfo.from },
      effects: EditorView.scrollIntoView(lineInfo.from, { y: 'center' }),
    })
    view.focus()
  },
)

watch(
  () => props.modelValue,
  (v, oldV) => {
    if (view && v !== readDocumentText(view.state.doc)) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: v },
      })
    }
    // Reset format mode when user edits (not when we just applied a format)
    if (formatJustApplied) {
      formatJustApplied = false
    } else if (oldV && v !== oldV) {
      formatMode.value = 'none'
    }
  },
)

watch(
  [() => props.saveRevision, () => props.saveFailed],
  () => showSaveState(props.saveFailed ? '保存失败' : '已保存', props.saveFailed),
  { immediate: true },
)

watch(
  () => ui.colorMode,
  (mode) => {
    view?.dispatch({
      effects: colorModeCompartment.reconfigure(mode === 'dark' ? darkEditorTheme : []),
    })
  },
)
</script>

<template>
  <section v-bind="$attrs" class="workspace-panel" aria-label="Markdown 编辑区">
    <div class="panel-toolbar">
      <div class="panel-heading">
        <span class="panel-heading__icon"><AppIcon name="pen" :size="15" /></span>
        <strong class="panel-heading__label flex items-center gap-2">
          原稿
          <span
            v-if="saveVisible"
            class="inline-flex items-center gap-1 text-[13px] font-normal text-text-secondary"
            role="status"
            aria-live="polite"
          >
            <AppIcon v-if="saveLabel === '保存中...'" name="save" :size="13" />
            <AppIcon v-else-if="saveLabel === '保存失败'" name="alertCircle" :size="13" />
            <AppIcon v-else name="checkCircle" :size="13" />
            {{ saveLabel }}
          </span>
        </strong>
      </div>
      <div class="editor-actions">
        <button
          v-if="canUndo"
          type="button"
          class="editor-action-button"
          title="撤销最近一次辅助排版"
          aria-label="撤销辅助排版"
          @click="undoFormat"
        >
          <AppIcon name="undo" :size="14" />
          <span>撤销</span>
        </button>
        <button
          type="button"
          class="editor-action-button"
          :class="formatMode === 'pure' ? 'editor-action-button--active' : ''"
          title="清除所有 Markdown 格式，仅保留纯文本"
          :aria-pressed="formatMode === 'pure'"
          @click="handlePure"
        >
          清除格式
        </button>
        <button
          type="button"
          class="editor-action-button"
          :class="[
            formatMode === 'format' ? 'editor-action-button--active' : '',
            formatLoading && 'opacity-70 cursor-wait',
          ]"
          title="通过 AI 自动识别标题、加粗、引用等并写入 Markdown 语法（流式输出，再次点击取消）"
          :aria-pressed="formatMode === 'format'"
          @click="handleAutoFormat"
        >
          <svg v-if="formatLoading" class="animate-spin h-3.5 w-3.5" viewBox="0 0 24 24" fill="none">
            <circle
              class="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              stroke-width="3"
            />
            <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
          </svg>
          {{ formatLoading ? '取消' : '辅助排版' }}
        </button>
      </div>
    </div>

    <div v-if="aiDiffWarning" class="ai-diff-banner" role="status">
      <div class="ai-diff-banner__copy">
        <AppIcon name="warning" :size="15" aria-hidden="true" />
        <span>{{ aiDiffWarning }}</span>
      </div>
      <div class="ai-diff-banner__actions">
        <button v-if="canUndo" type="button" class="ai-diff-banner__btn" @click="undoFormat">
          撤销
        </button>
        <button type="button" class="ai-diff-banner__btn" @click="aiDiffDismissed = true">
          知道了
        </button>
      </div>
    </div>

    <div v-if="hasImageSyntax" class="figure-rail" role="group" aria-label="图片位置">
      <button type="button" class="figure-toggle" :aria-expanded="figureOpen" @click="toggleFigure">
        <AppIcon name="image" :size="15" />
        <strong>调整图位</strong>
        <span>{{
          figureOpen && selectedFigure
            ? selectedFigure.alts[0] || '第 ' + selectedFigure.startLine + ' 行'
            : '移动段落位置'
        }}</span>
        <AppIcon name="chevronDown" :size="15" />
      </button>
      <template v-if="figureOpen">
        <template v-if="selectedFigure">
          <select
            :value="selectedFigure.startLine"
            aria-label="选择图片或图组"
            @change="locateFigure(Number(($event.target as HTMLSelectElement).value))"
          >
            <option v-for="(fig, i) in figures" :key="fig.startLine" :value="fig.startLine">
              {{ i + 1 }}　{{
                fig.alts.length > 1
                  ? fig.alts.length +
                    (isPhotoGroupTheme && fig.alts.length <= 3 ? ' 张图组　' : ' 张单图　')
                  : ''
              }}{{
                fig.alts
                  .map((alt) => alt || '未命名')
                  .join('、')
                  .slice(0, 60)
              }}
            </option>
          </select>
          <div class="figure-buttons">
            <button
              type="button"
              :title="
                selectedFigure.before
                  ? '移到这段之前　' + selectedFigure.before.slice(0, 60)
                  : '前面没有可跨过的段落'
              "
              :disabled="!selectedFigure.canEarlier || formatLoading"
              @click="adjustFigure('earlier')"
            >
              提前一段
            </button>
            <button
              type="button"
              :title="
                selectedFigure.after
                  ? '移到这段之后　' + selectedFigure.after.slice(0, 60)
                  : '后面没有可跨过的段落'
              "
              :disabled="!selectedFigure.canLater || formatLoading"
              @click="adjustFigure('later')"
            >
              推后一段
            </button>
            <button
              v-if="isPhotoGroupTheme && selectedFigure.canJoin"
              type="button"
              :disabled="formatLoading"
              @click="adjustFigure('join')"
            >
              向后合组
            </button>
            <button
              v-if="isPhotoGroupTheme && selectedFigure.alts.length > 1"
              type="button"
              :disabled="formatLoading"
              @click="adjustFigure('split')"
            >
              拆开图组
            </button>
            <button type="button" :disabled="!canUndoFigure || formatLoading" @click="undoFigure">
              撤销
            </button>
          </div>
        </template>
        <p v-else class="figure-empty">当前正文没有可跨段移动的独立图片行。</p>
      </template>
    </div>

    <div class="editor-scroll">
      <div class="editor-canvas">
        <div
          ref="editorHost"
          class="editor-host font-mono leading-relaxed"
          :style="editorStyle"
        ></div>
        <Transition name="fade">
          <div
            v-if="!modelValue"
            class="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 text-text-secondary select-none pointer-events-none"
          >
            <AppIcon name="fileText" :size="32" class="opacity-45" />
            <div class="text-center">
              <p class="text-[14px] font-medium text-text-secondary mb-1.5">
                粘贴 Markdown 或拖入图片开始排版
              </p>
              <button
                type="button"
                class="text-[13px] font-medium text-accent hover:underline pointer-events-auto"
                @click="emit('loadSample')"
              >
                加载欢迎文本
              </button>
            </div>
          </div>
        </Transition>
      </div>
    </div>
  </section>

  <AiFormatConfirmModal
    :open="confirmOpen"
    :requires-api-key="requiresApiKey"
    :has-saved-api-key="hasBrowserApiKey"
    :article-check-summary="articleCheckSummary"
    @cancel="closeConfirm"
    @confirm="handleConfirmFormat"
    @clear-api-key="handleClearApiKey"
  />
</template>

<style scoped>
.ai-diff-banner {
  margin: 0 14px 10px;
  padding: 9px 12px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--color-warning) 50%, transparent);
  background: var(--color-warning-bg);
  color: var(--color-text);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
}

.ai-diff-banner__copy {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.ai-diff-banner__actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.ai-diff-banner__btn {
  min-height: 30px;
  padding: 0 10px;
  border-radius: 7px;
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: 13px;
  font-weight: 550;
  white-space: nowrap;
}

.ai-diff-banner__btn:hover {
  background: var(--color-surface-hover);
}

.figure-rail {
  margin: 0 14px 10px;
  padding: 6px 8px;
  min-width: 0;
  border-radius: 10px;
  border: 1px solid var(--color-border-subtle);
  background: var(--color-bg);
}

.figure-rail select {
  width: 100%;
  margin-top: 6px;
  font-size: 13px;
  height: 36px;
}

.figure-rail button {
  min-height: 34px;
  display: flex;
  gap: 6px;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 550;
  color: var(--color-text);
  white-space: nowrap;
  transition:
    background-color 150ms ease,
    border-color 150ms ease;
}

.figure-rail button:hover:not(:disabled) {
  background: var(--color-surface-hover);
}

.figure-rail button:disabled {
  background: var(--color-surface-pressed);
  color: var(--color-text-secondary);
  border-color: var(--color-border-subtle);
  cursor: not-allowed;
}

.figure-rail button:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}

.figure-toggle {
  width: 100%;
  padding: 0 6px;
}

.figure-toggle strong {
  font-weight: 600;
}

.figure-toggle span {
  flex: 1;
  text-align: right;
  font-weight: 450;
  color: var(--color-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
}

.figure-toggle[aria-expanded='true'] svg:last-child {
  transform: rotate(180deg);
}

.figure-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.figure-buttons button {
  flex: 1 0 auto;
  padding: 0 10px;
  border: 1px solid var(--color-border);
  background: var(--color-surface);
}

.figure-empty {
  margin: 8px 4px 2px;
  font-size: 13px;
  color: var(--color-text-secondary);
}

.editor-scroll {
  flex: 1;
  min-height: 0;
  padding: 0 14px 14px;
  background: transparent;
  overflow: hidden;
  display: flex;
  align-items: stretch;
}

.editor-canvas {
  position: relative;
  min-width: 0;
  flex: 1 1 0;
  min-height: 0;
  background: var(--color-editor);
  border-radius: 12px;
  overflow: hidden;
  box-shadow: var(--shadow-inset);
}

.editor-host {
  position: absolute;
  inset: 4px;
  border-radius: 10px;
  overflow: hidden;
}

div :deep(.cm-editor) {
  height: 100%;
  background: transparent;
  color: var(--color-text);
  font-size: inherit;
}
div :deep(.cm-editor.cm-focused) {
  outline: none;
}
div :deep(.cm-embedded-image) {
  padding-inline: 0.4em;
  border-radius: 0.35em;
  color: var(--color-text-secondary);
  background: var(--color-surface-pressed);
  font-family: inherit;
  white-space: nowrap;
}
div :deep(.cm-content) {
  font-size: inherit;
}
div :deep(.cm-scroller) {
  padding: 18px 10px 18px 6px;
  font-family: 'Cascadia Code', 'SFMono-Regular', Consolas, 'Microsoft YaHei UI', monospace;
  line-height: 1.8;
}
div :deep(.cm-gutters) {
  border-right: 1px solid var(--color-border-subtle);
  background: transparent;
}
div :deep(.cm-lineNumbers) {
  color: var(--color-text-secondary);
  font-size: 13px;
}
div :deep(.cm-foldGutter),
div :deep(.cm-foldGutter .cm-gutterElement),
div :deep(.cm-foldGutter .cm-gutterElement span) {
  color: var(--color-text-secondary);
}

div :deep(.cm-activeLine),
div :deep(.cm-activeLineGutter) {
  background: color-mix(in srgb, var(--color-accent) 6%, transparent);
}

.editor-canvas:focus-within {
  outline: 1px solid color-mix(in srgb, var(--color-accent) 45%, transparent);
  outline-offset: -1px;
}

.editor-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.editor-action-button {
  min-width: 0;
  min-height: 34px;
  padding: 0 11px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  color: var(--color-text-secondary);
  background: transparent;
  border: 1px solid transparent;
  font-size: 13px;
  line-height: 1;
  font-weight: 550;
  white-space: nowrap;
  transition:
    background-color 0.15s ease,
    color 0.15s ease,
    border-color 0.15s ease,
    box-shadow 0.15s ease;
}

.editor-action-button--active {
  color: var(--color-text);
  background: var(--color-surface-pressed);
  border-color: var(--color-border);
  box-shadow: var(--shadow-inset-soft);
}

.editor-action-button:hover {
  color: var(--color-text);
  background: var(--color-surface-hover);
}

.editor-action-button:active {
  box-shadow: var(--shadow-inset-soft);
}

@media (max-width: 767px) {
  .editor-scroll {
    padding: 0 10px 10px;
  }
  .editor-actions {
    gap: 4px;
  }
  .editor-action-button {
    padding: 0 12px;
    min-height: 44px;
  }
  .figure-rail button,
  .figure-rail select {
    min-height: 44px;
    height: 44px;
  }
  div :deep(.cm-scroller) {
    padding: 14px 4px;
  }
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
