<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, watch } from 'vue'
import { usesPhotoGroups } from '@/config/reading'
import { useEditorStore } from '@/stores/editor'
import { useThemeStore } from '@/stores/theme'
import { useUiStore } from '@/stores/ui'
import { useDraftStore } from '@/stores/drafts'
import { useSettingsStore } from '@/stores/settings'
import { renderAgentArticle } from '@/agent/render'
import type { AgentRenderRequest } from '@/agent/contract'
import { renderMarkdown } from '@/utils/markdownRenderer'
import { validateWechatHtml } from '@/utils/wechatHtml'
import { usePreviewContent } from '@/composables/usePreviewContent'
import { useMarkdownAnalyzer } from '@/composables/useMarkdownAnalyzer'
import { useMarkdownWarnings } from '@/composables/useMarkdownWarnings'
import { useClipboard } from '@/composables/useClipboard'
import { useExport } from '@/composables/useExport'
import { useBreakpoint } from '@/composables/useBreakpoint'
import { welcomeMarkdown } from '@/config/templates'
import packageInfo from '../package.json'
import AppHeader from '@/components/AppHeader.vue'
import PreviewPane from '@/components/PreviewPane.vue'
import SettingsPanel from '@/components/SettingsPanel.vue'
import AppIcon from '@/components/ui/AppIcon.vue'
import AsyncPaneState from '@/components/AsyncPaneState.vue'

const EditorPane = defineAsyncComponent({
  loader: () => import('@/components/EditorPane.vue'),
  loadingComponent: AsyncPaneState,
  errorComponent: AsyncPaneState,
  delay: 120,
  timeout: 20_000,
  onError: (_error, retry, fail, attempts) => {
    if (attempts <= 2) {
      window.setTimeout(retry, attempts * 500)
    } else {
      fail()
    }
  },
})
const PreflightModal = defineAsyncComponent(() => import('@/components/modals/PreflightModal.vue'))
const FeedbackModal = defineAsyncComponent(() => import('@/components/modals/FeedbackModal.vue'))
const AgentControlPanel = defineAsyncComponent(() => import('@/components/AgentControlPanel.vue'))

const editorStore = useEditorStore()
const themeStore = useThemeStore()
const ui = useUiStore()
const draftStore = useDraftStore()
const settingsStore = useSettingsStore()
const agentControlOpen = ref(false)
const { isMobile } = useBreakpoint()
const { copyRenderedHtml } = useClipboard()
const { exportHtml } = useExport()

watch(
  () => ui.colorMode,
  (mode) => {
    document.documentElement.classList.toggle('dark', mode === 'dark')
    document.documentElement.style.colorScheme = mode
  },
  { immediate: true },
)

// Mobile tab state: 'editor' | 'preview' | 'inspector'
const mobileTab = ref<'editor' | 'preview' | 'inspector'>('editor')
const draftSaveRevision = ref(0)
const draftSaveFailed = ref(false)
let pendingDraftWrites = 0

const content = computed({
  get: () => editorStore.content,
  set: (v) => {
    if (!editorStore.switching) editorStore.setContent(v)
  },
})

function recordDraftSave(saved: boolean) {
  draftSaveFailed.value = !saved || Boolean(editorStore.persistenceError)
  draftSaveRevision.value += 1
}

function warnBeforeUnsavedExit(event: BeforeUnloadEvent) {
  if (!pendingDraftWrites && !draftStore.persistenceError && !editorStore.persistenceError) return
  event.preventDefault()
  event.returnValue = ''
}

function handleGlobalKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (ui.activeModals.feedback) {
      ui.closeModal('feedback')
      return
    }
    if (ui.activeModals.preflight) {
      ui.closeModal('preflight')
    }
    return
  }
  if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'c') {
    event.preventDefault()
    void handleCopy()
  }
}

onMounted(() => {
  void editorStore.withDraftSwitch(async () => {
    const initialContent = await draftStore.initializeWorkspace(
      editorStore.content,
      welcomeMarkdown,
      editorStore.recovery,
    )
    if (initialContent !== editorStore.content || !draftStore.persistenceError) {
      editorStore.setContent(initialContent)
    }
    recordDraftSave(!draftStore.persistenceError)
  })
  document.addEventListener('keydown', handleGlobalKeydown)
  window.addEventListener('storage', draftStore.onStorage)
  window.addEventListener('beforeunload', warnBeforeUnsavedExit)
})

onUnmounted(() => {
  document.removeEventListener('keydown', handleGlobalKeydown)
  window.removeEventListener('storage', draftStore.onStorage)
  window.removeEventListener('beforeunload', warnBeforeUnsavedExit)
})

watch(
  () => draftStore.persistenceError || editorStore.persistenceError,
  (error, previousError) => {
    draftSaveFailed.value = Boolean(error)
    if (error && error !== previousError) ui.showToast(error, 'error')
  },
  { immediate: true },
)

watch(
  () => draftStore.conflictNotice,
  (message) => {
    if (message) ui.showToast(message, 'warning')
  },
)

const { stats } = useMarkdownAnalyzer(content)
const { warnings: markdownWarnings } = useMarkdownWarnings(content)
const scrollRatio = ref<number>()
const figureTarget = ref<{ index: number; alt: string; altOccurrence?: number }>()
function locateImage(index: number, alt: string, altOccurrence?: number) {
  flushPreview()
  figureTarget.value = { index, alt, altOccurrence }
}
watch(() => draftStore.activeDraftId, () => { figureTarget.value = undefined })

const { previewContent, flushPreview } = usePreviewContent(content, () => draftStore.activeDraftId)
const renderResult = computed(() => {
  try {
    const html = renderMarkdown(previewContent.value, themeStore.themeBase, themeStore.currentCodeTheme)
    const { safeHtml, issues } = validateWechatHtml(html)
    return {
      html: safeHtml,
      issues,
      error: safeHtml === null ? 'HTML 安全检查未通过。请检查预检提示，修改原稿或排版设置。' : '',
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : '渲染未能完成，请缩短原稿后重试。'
    return { html: null, issues: [], error: `预览已暂停：${message} 原稿已保留。` }
  }
})
const renderedHtml = computed(() => renderResult.value.html)
const renderError = computed(() => renderResult.value.error)
const actionError = computed(() => previewContent.value === content.value ? renderError.value : '')
const warnings = computed(() => [
  ...markdownWarnings.value,
  ...renderResult.value.issues,
  ...(renderError.value && !renderResult.value.issues.length
    ? [{ level: 'danger' as const, text: renderError.value }]
    : []),
])
const preflightCounts = computed(() => ({
  danger: warnings.value.filter((warning) => warning.level === 'danger').length,
  warn: warnings.value.filter((warning) => warning.level === 'warn').length,
  info: warnings.value.filter((warning) => warning.level === 'info').length,
}))
const feedbackDiagnostics = computed(() => ({
  appVersion: packageInfo.version,
  runtime: window.electronAPI ? 'Electron' : 'Web',
  platform: window.electronAPI?.platform || navigator.platform || 'unknown',
  viewport: `${window.innerWidth}x${window.innerHeight}`,
  theme: themeStore.themeBase.designKey || 'qiuhe',
  articleStats: `${stats.value.wordCount} 字，${stats.value.headings} 个标题，${stats.value.images} 张图片`,
  warnings: `${preflightCounts.value.danger} 严重，${preflightCounts.value.warn} 提醒，${preflightCounts.value.info} 信息`,
  pageUrl: window.location.href,
}))

function loadSample() {
  content.value = welcomeMarkdown
  ui.showToast('已加载欢迎文本')
}

async function handleCopy(confirmed = false) {
  flushPreview()
  const html = renderedHtml.value
  if (html === null) {
    ui.showToast(renderError.value, 'error')
    return false
  }
  if (!confirmed && warnings.value.some((warning) => warning.level === 'danger')) {
    ui.openModal('preflight')
    return false
  }
  return copyRenderedHtml(html)
}

function handleExport() {
  flushPreview()
  const html = renderedHtml.value
  if (html === null) {
    ui.showToast(renderError.value, 'error')
    return
  }
  try {
    exportHtml(html)
    ui.showToast('已发起 HTML 下载')
  } catch {
    ui.showToast('HTML 导出失败，请重试或检查浏览器下载权限。', 'error')
  }
}

function openAgentDraft(request: AgentRenderRequest) {
  return editorStore.withDraftSwitch(() => loadAgentDraft(request))
}

async function loadAgentDraft(request: AgentRenderRequest) {
  try {
    const prepared = renderAgentArticle(request)
    if (!(await editorStore.saveBeforeSwitch())) {
      throw new Error('当前原稿尚未保存成功，请先备份原稿，再打开 Agent 稿件。')
    }
    if (!(await draftStore.createDraft(prepared.request.markdown!, prepared.request.title))) {
      throw new Error(draftStore.persistenceError || '无法创建草稿，请先备份原稿。')
    }
    editorStore.setContent(prepared.request.markdown!)
    settingsStore.applyStylePreset(prepared.request.theme)
    const options = prepared.rendered.options
    settingsStore.fontFamilyKey = options.fontFamily
    settingsStore.fontSize = options.fontSize
    settingsStore.lineHeight = options.lineHeight
    settingsStore.pageMargin = options.pageMargin
    settingsStore.accentColor = options.accent
    if (usesPhotoGroups(prepared.request.theme)) settingsStore.boldColor = options.accent
    settingsStore.textColor = options.textColor
    settingsStore.canvasColor = options.canvas
    settingsStore.componentTocMode = options.toc
    settingsStore.componentEndMarkMode = options.endMark
    settingsStore.componentEndMarkText = options.endMarkText
    themeStore.currentCodeThemeKey = options.codeTheme
    recordDraftSave(!draftStore.persistenceError)
    agentControlOpen.value = false
    mobileTab.value = 'preview'
    ui.showToast(
      draftSaveFailed.value
        ? '已在内存中打开新稿，保存失败，请另行备份。'
        : '已作为新草稿打开，原稿已保留。',
      draftSaveFailed.value ? 'error' : 'success',
    )
  } catch (error) {
    ui.showToast(error instanceof Error ? error.message : 'Agent 稿件未能打开。', 'error')
  }
}

watch(
  () => content.value,
  async (v) => {
    if (editorStore.switching) return
    pendingDraftWrites++
    try {
      const saved = await draftStore.updateActiveDraft(v)
      if (saved && editorStore.content === v && draftStore.activeDraft?.content === v) {
        editorStore.saveDraft()
      }
      recordDraftSave(saved)
    } finally {
      pendingDraftWrites--
    }
  },
  { flush: 'sync' },
)
</script>

<template>
  <AppHeader
    @copy-html="handleCopy()"
    :stats="stats"
    :render-error="actionError"
    :agent-control-open="agentControlOpen"
    @export-html="handleExport"
    @feedback="ui.openModal('feedback')"
    @agent-control="agentControlOpen = true"
  />

  <!-- Desktop layout: Editor | Settings | Preview -->
  <template v-if="!isMobile">
    <main
      :inert="editorStore.switching"
      class="desktop-workspace mx-auto w-full px-4 min-h-0"
      style="height: calc(100dvh - 64px)"
    >
      <EditorPane
        v-model="content"
        :save-revision="draftSaveRevision"
        :save-failed="draftSaveFailed"
        class="min-h-0 min-w-0"
        @load-sample="loadSample"
        @locate-image="locateImage"
        @scroll="(r: number) => (scrollRatio = r)"
      />
      <SettingsPanel :stats="stats" :warnings="warnings" class="min-h-0 min-w-0" />
      <PreviewPane
        :html="renderedHtml"
        :error="renderError"
        :figure-target="figureTarget"
        :scroll-ratio="scrollRatio"
        class="min-h-0 min-w-0"
      />
    </main>
  </template>

  <!-- Mobile layout -->
  <template v-else>
    <main
      :inert="editorStore.switching"
      class="flex flex-col min-h-0 w-full max-w-[100vw] overflow-hidden"
      style="height: calc(100dvh - 64px - 56px - env(safe-area-inset-bottom, 0px))"
    >
      <div v-show="mobileTab === 'editor'" class="flex-1 min-h-0 w-full min-w-0">
        <EditorPane
          v-model="content"
          :save-revision="draftSaveRevision"
          :save-failed="draftSaveFailed"
          class="h-full min-h-0 w-full min-w-0"
          @load-sample="loadSample"
          @locate-image="locateImage"
        />
      </div>
      <PreviewPane
        v-show="mobileTab === 'preview'"
        :html="renderedHtml"
        :error="renderError"
        :figure-target="mobileTab === 'preview' ? figureTarget : undefined"
        :scroll-ratio="1"
        class="flex-1 min-h-0 w-full min-w-0"
      />
      <div
        v-show="mobileTab === 'inspector'"
        class="flex-1 min-h-0 w-full min-w-0 overflow-y-auto p-3"
      >
        <SettingsPanel :stats="stats" :warnings="warnings" class="!w-full" />
      </div>
    </main>

    <!-- Mobile tab bar -->
    <nav class="mobile-nav" aria-label="工作区切换">
      <button
        v-for="tab in ['editor', 'preview', 'inspector'] as const"
        :key="tab"
        type="button"
        class="mobile-nav__button"
        :class="mobileTab === tab ? 'mobile-nav__button--active' : ''"
        :aria-current="mobileTab === tab ? 'page' : undefined"
        @click="mobileTab = tab"
      >
        <AppIcon
          :name="tab === 'editor' ? 'pencil' : tab === 'preview' ? 'eye' : 'settings'"
          :size="18"
        />
        <span class="text-[11px] font-medium leading-none">{{
          tab === 'editor' ? '编辑' : tab === 'preview' ? '预览' : '设置'
        }}</span>
      </button>
    </nav>
  </template>

  <Teleport to="body">
    <TransitionGroup
      name="toast"
      tag="div"
      class="fixed bottom-5 right-5 z-[1000] flex flex-col gap-2"
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      <div
        v-for="toast in ui.toasts"
        :key="toast.id"
        class="px-5 py-3 rounded-md bg-surface shadow-xl text-sm font-medium max-w-[360px] leading-relaxed"
        :class="{
          'text-success': toast.type === 'success',
          'text-danger': toast.type === 'error',
          'text-accent': toast.type === 'info',
          'text-warning': toast.type === 'warning',
        }"
      >
        {{ toast.message }}
      </div>
    </TransitionGroup>
  </Teleport>

  <PreflightModal
    :warnings="warnings"
    :counts="preflightCounts"
    :confirm-copy="() => handleCopy(true)"
    :render-error="actionError"
  />
  <FeedbackModal
    :open="Boolean(ui.activeModals.feedback)"
    :diagnostics="feedbackDiagnostics"
    @close="ui.closeModal('feedback')"
  />
  <AgentControlPanel
    v-if="agentControlOpen"
    :open="agentControlOpen"
    :markdown="content"
    :initial-theme="themeStore.themeBase.designKey || 'qiuhe'"
    @close="agentControlOpen = false"
    @apply="openAgentDraft"
  />
</template>

<style scoped>
.desktop-workspace {
  max-width: min(1760px, 100vw);
  display: grid;
  grid-template-columns: minmax(500px, 1fr) minmax(340px, 0.62fr) 679px;
  align-items: stretch;
  gap: 18px;
  padding-top: 18px;
  padding-bottom: 18px;
}

@media (max-width: 1599px) {
  .desktop-workspace {
    grid-template-columns: minmax(0, 1.15fr) minmax(270px, 0.85fr) minmax(370px, 1fr);
  }
}

@media (max-width: 1279px) {
  .desktop-workspace {
    gap: 12px;
    padding-top: 12px;
    padding-bottom: 12px;
  }
}

@media (max-width: 1060px) {
  .desktop-workspace {
    grid-template-columns: minmax(280px, 1.05fr) minmax(272px, 0.95fr) minmax(340px, 0.9fr);
  }
}

.mobile-nav {
  position: fixed;
  inset: auto 0 0;
  z-index: 50;
  width: 100%;
  max-width: 100vw;
  height: calc(56px + env(safe-area-inset-bottom, 0px));
  display: flex;
  align-items: stretch;
  overflow: hidden;
  padding: 6px 8px calc(6px + env(safe-area-inset-bottom, 0px));
  gap: 8px;
  background: var(--color-surface);
  box-shadow: 0 -3px 12px var(--neo-dark);
}

.mobile-nav__button {
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 44px;
  border-radius: 10px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  color: var(--color-text-tertiary);
  transition:
    color 0.16s ease,
    background 0.16s ease;
}

.mobile-nav__button::before {
  content: '';
  position: absolute;
  top: 0;
  left: 50%;
  width: 30px;
  height: 2px;
  background: transparent;
  transform: translateX(-50%);
}

.mobile-nav__button--active {
  color: var(--color-accent);
  background: var(--color-surface);
  box-shadow: var(--shadow-inset-soft);
}

.mobile-nav__button--active::before {
  background: var(--color-accent);
  border-radius: 2px;
}

.mobile-nav__button:focus {
  outline: none;
}

.mobile-nav__button:focus-visible {
  box-shadow: inset 0 0 0 2px var(--color-focus-ring);
}
</style>
