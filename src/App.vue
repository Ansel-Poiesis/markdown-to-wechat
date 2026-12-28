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
import * as markdownRenderer from '@/utils/markdownRenderer'
import { validateWechatHtml } from '@/utils/wechatHtml'
import { usePreviewContent } from '@/composables/usePreviewContent'
import { useMarkdownAnalyzer } from '@/composables/useMarkdownAnalyzer'
import { useMarkdownWarnings } from '@/composables/useMarkdownWarnings'
import { useClipboard } from '@/composables/useClipboard'
import { useExport } from '@/composables/useExport'
import { useBreakpoint } from '@/composables/useBreakpoint'
import { useModalFocus } from '@/composables/useModalFocus'
import { welcomeMarkdown } from '@/config/templates'
import type {
  CodeTheme,
  FigureLocateTarget,
  MarkdownRenderWithMapResult,
  ThemeBase,
} from '@/types'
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

type RenderWithMapFn = (
  markdown: string,
  theme: ThemeBase,
  codeTheme: CodeTheme,
) => MarkdownRenderWithMapResult

const editorStore = useEditorStore()
const themeStore = useThemeStore()
const ui = useUiStore()
const draftStore = useDraftStore()
const settingsStore = useSettingsStore()
const agentControlOpen = ref(false)
const settingsDrawerOpen = ref(false)
const settingsDrawerRef = ref<HTMLElement>()
const { isMobile, isCompactDesktop } = useBreakpoint()
const { copyRenderedHtml } = useClipboard()
const exportApi = useExport()

useModalFocus(
  () => isCompactDesktop.value && settingsDrawerOpen.value,
  settingsDrawerRef,
  () => {
    settingsDrawerOpen.value = false
  },
)

watch(isCompactDesktop, (compact) => {
  if (!compact) settingsDrawerOpen.value = false
})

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
    if (!editorStore.switching) editorStore.setContent(v, { deferSave: true, delayMs: 400 })
  },
})

function recordDraftSave(saved: boolean) {
  draftSaveFailed.value = !saved || Boolean(editorStore.persistenceError)
  draftSaveRevision.value += 1
}

function isBackupAlignedWithActiveDraft(): boolean {
  const recovery = editorStore.recovery
  const baseUpdatedAt = draftStore.activeBaseUpdatedAt
  return Boolean(
    recovery &&
      baseUpdatedAt &&
      recovery.draftId === draftStore.activeDraftId &&
      recovery.content === editorStore.content &&
      recovery.baseUpdatedAt === baseUpdatedAt &&
      recovery.updatedAt === baseUpdatedAt &&
      !editorStore.persistenceError,
  )
}

function syncAlignedBackup() {
  const current = editorStore.content
  if (
    !draftStore.persistenceError &&
    draftStore.activeDraft?.content === current &&
    !isBackupAlignedWithActiveDraft()
  ) {
    editorStore.saveDraft()
  }
}

async function flushPendingPersistenceAsync() {
  const saved = await draftStore.flushPendingDraftUpdate()
  if (saved) {
    syncAlignedBackup()
  }
  editorStore.flushDraft()
}

function flushPendingPersistenceBeforeUnload() {
  const pendingArchive = draftStore.flushPendingDraftUpdate()
  editorStore.flushDraft()
  void pendingArchive.then((saved) => {
    if (saved) syncAlignedBackup()
  })
}

function handleVisibilityChange() {
  if (document.visibilityState === 'hidden') {
    void flushPendingPersistenceAsync()
  }
}

function warnBeforeUnsavedExit(event: BeforeUnloadEvent) {
  flushPendingPersistenceBeforeUnload()
  if (
    !pendingDraftWrites &&
    !draftStore.hasPendingDraftUpdate &&
    !draftStore.persistenceError &&
    !editorStore.persistenceError
  ) {
    return
  }
  event.preventDefault()
  event.returnValue = ''
}

const dismissedDegradedReason = ref<string | null>(null)
const isArchiveReadBlocked = computed(() => {
  const maybeFlag = (draftStore as { readBlocked?: boolean }).readBlocked
  if (typeof maybeFlag === 'boolean') return maybeFlag
  return Boolean(draftStore.persistenceError?.includes('本地草稿无法完整读取'))
})

const storageNotice = computed(() => {
  if (isArchiveReadBlocked.value) {
    return {
      tone: 'warn' as const,
      role: 'alert' as const,
      message: '本地草稿暂时无法完整读取，已保留原数据并暂停覆盖。修复存储权限或数据后可尝试重新读取。',
      canRetry: true,
      dismissible: false,
    }
  }
  const reason = draftStore.lockDegradedReason
  if (!reason) return null
  if (reason === 'locks-unavailable') {
    return {
      tone: 'warn' as const,
      role: 'alert' as const,
      message: '当前环境缺少跨窗口草稿锁，归档写入已暂停，请先复制或导出原稿备份。',
      canRetry: false,
      dismissible: false,
    }
  }
  if (dismissedDegradedReason.value === reason) return null
  return {
    tone: 'info' as const,
    role: 'status' as const,
    message:
      reason === 'file-protocol'
        ? '当前为离线单页模式，已切换单页顺序保存，请避免多标签页同时编辑同一草稿。'
        : '当前页面处于隔离源环境，已切换单页顺序保存，请避免多窗口同时编辑同一草稿。',
    canRetry: false,
    dismissible: true,
  }
})

function handleRetryArchiveRead() {
  const recovered = draftStore.retryArchiveRead()
  if (recovered) {
    recordDraftSave(!draftStore.persistenceError)
    ui.showToast('已恢复本地草稿读取', 'success')
  } else {
    ui.showToast('仍无法完整读取本地草稿，请检查或修复浏览器存储后再试。', 'error')
  }
}

function dismissStorageNotice() {
  dismissedDegradedReason.value = draftStore.lockDegradedReason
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
  document.addEventListener('visibilitychange', handleVisibilityChange)
  window.addEventListener('storage', draftStore.onStorage)
  window.addEventListener('beforeunload', warnBeforeUnsavedExit)
})

onUnmounted(() => {
  document.removeEventListener('keydown', handleGlobalKeydown)
  document.removeEventListener('visibilitychange', handleVisibilityChange)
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
const visibleLine = ref<number>()
const locateLineRequest = ref<{ line: number; seq: number }>()
let locateLineSeq = 0
const figureTarget = ref<FigureLocateTarget>()

function locateImage(target: FigureLocateTarget) {
  flushPreview()
  figureTarget.value = target
}

function handleLocateLine(line: number) {
  locateLineRequest.value = { line, seq: ++locateLineSeq }
}

watch(
  () => draftStore.activeDraftId,
  () => {
    figureTarget.value = undefined
  },
)

function renderPreviewDocument(
  markdownText: string,
  theme: ThemeBase,
  codeTheme: CodeTheme,
): MarkdownRenderWithMapResult {
  const withMap = (markdownRenderer as { renderMarkdownWithMap?: RenderWithMapFn })
    .renderMarkdownWithMap
  if (typeof withMap === 'function') {
    return withMap(markdownText, theme, codeTheme)
  }
  return {
    html: markdownRenderer.renderMarkdown(markdownText, theme, codeTheme),
    anchors: [],
  }
}

const { previewContent, flushPreview } = usePreviewContent(content, () => draftStore.activeDraftId)
const renderResult = computed(() => {
  try {
    const rendered = renderPreviewDocument(
      previewContent.value,
      themeStore.themeBase,
      themeStore.currentCodeTheme,
    )
    const { safeHtml, issues } = validateWechatHtml(rendered.html)
    return {
      html: safeHtml,
      anchors: safeHtml === null ? [] : rendered.anchors,
      issues,
      error: safeHtml === null ? 'HTML 安全检查未通过。请检查预检提示，修改原稿或排版设置。' : '',
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : '渲染未能完成，请缩短原稿后重试。'
    return { html: null, anchors: [], issues: [], error: `预览已暂停：${message} 原稿已保留。` }
  }
})
const renderedHtml = computed(() => renderResult.value.html)
const renderedAnchors = computed(() => renderResult.value.anchors)
const renderError = computed(() => renderResult.value.error)
const actionError = computed(() => (previewContent.value === content.value ? renderError.value : ''))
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
    const draftName = draftStore.activeDraft?.name
    if (draftName) {
      exportApi.exportHtml(html, draftName)
    } else {
      exportApi.exportHtml(html)
    }
    ui.showToast('已发起 HTML 下载')
  } catch {
    ui.showToast('HTML 导出失败，请重试或检查浏览器下载权限。', 'error')
  }
}

function handleExportMarkdown() {
  try {
    const draftName = draftStore.activeDraft?.name
    if (draftName) {
      exportApi.exportMarkdown(content.value, draftName)
    } else {
      exportApi.exportMarkdown(content.value)
    }
    ui.showToast('已发起 Markdown 原稿下载')
  } catch {
    ui.showToast('Markdown 导出失败，请重试或检查浏览器下载权限。', 'error')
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
  async (val) => {
    if (editorStore.switching) return
    pendingDraftWrites++
    try {
      const saved = await draftStore.scheduleUpdateActiveDraft(val)
      if (saved && editorStore.content === val && draftStore.activeDraft?.content === val) {
        syncAlignedBackup()
      } else if (!saved && editorStore.content === val) {
        editorStore.flushDraft()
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
    :stats="stats"
    :render-error="actionError"
    :agent-control-open="agentControlOpen"
    :show-settings-toggle="isCompactDesktop"
    :settings-open="settingsDrawerOpen"
    @copy-html="handleCopy()"
    @export-html="handleExport"
    @export-markdown="handleExportMarkdown"
    @feedback="ui.openModal('feedback')"
    @agent-control="agentControlOpen = true"
    @toggle-settings="settingsDrawerOpen = !settingsDrawerOpen"
  />

  <!-- Desktop & Compact Desktop layout -->
  <template v-if="!isMobile">
    <div class="workspace-shell">
      <div v-if="storageNotice" class="workspace-status-wrap">
        <div
          class="workspace-status-bar"
          :class="
            storageNotice.tone === 'warn'
              ? 'workspace-status-bar--warn'
              : 'workspace-status-bar--info'
          "
          :role="storageNotice.role"
        >
          <div class="workspace-status-bar__copy">
            <AppIcon
              :name="storageNotice.tone === 'warn' ? 'alertCircle' : 'info'"
              :size="15"
              class="workspace-status-bar__icon"
              aria-hidden="true"
            />
            <span>{{ storageNotice.message }}</span>
          </div>
          <div
            v-if="storageNotice.canRetry || storageNotice.dismissible"
            class="workspace-status-bar__actions"
          >
            <button
              v-if="storageNotice.canRetry"
              type="button"
              class="workspace-status-bar__btn"
              @click="handleRetryArchiveRead"
            >
              重试读取
            </button>
            <button
              v-if="storageNotice.dismissible"
              type="button"
              class="workspace-status-bar__btn"
              @click="dismissStorageNotice"
            >
              知道了
            </button>
          </div>
        </div>
      </div>

      <main
        :inert="editorStore.switching"
        class="desktop-workspace flex-1 mx-auto w-full px-4 min-h-0"
        :class="{ 'desktop-workspace--compact': isCompactDesktop }"
      >
        <EditorPane
          v-model="content"
          :save-revision="draftSaveRevision"
          :save-failed="draftSaveFailed"
          :locate-line="locateLineRequest"
          class="min-h-0 min-w-0"
          @load-sample="loadSample"
          @locate-image="locateImage"
          @scroll="(r: number) => (scrollRatio = r)"
          @visible-line="(line: number) => (visibleLine = line)"
        />
        <SettingsPanel v-if="!isCompactDesktop" class="min-h-0 min-w-0" />
        <PreviewPane
          :html="renderedHtml"
          :error="renderError"
          :anchors="renderedAnchors"
          :figure-target="figureTarget"
          :scroll-ratio="scrollRatio"
          :visible-line="visibleLine"
          class="min-h-0 min-w-0"
          @locate-line="handleLocateLine"
        />
      </main>
    </div>

    <!-- Slide-out Settings Drawer for compact desktop (768px–1179px) -->
    <Teleport to="body">
      <div
        v-if="isCompactDesktop && settingsDrawerOpen"
        class="settings-drawer-backdrop"
        @click.self="settingsDrawerOpen = false"
      >
        <div
          ref="settingsDrawerRef"
          class="settings-drawer-shell"
          role="dialog"
          aria-modal="true"
          aria-label="排版设置"
          tabindex="-1"
        >
          <SettingsPanel class="h-full w-full">
            <template #header-actions>
              <button
                type="button"
                class="neu-icon-button"
                aria-label="关闭排版设置"
                @click="settingsDrawerOpen = false"
              >
                <AppIcon name="x" :size="16" />
              </button>
            </template>
          </SettingsPanel>
        </div>
      </div>
    </Teleport>
  </template>

  <!-- Mobile layout (< 768px) -->
  <template v-else>
    <div class="workspace-shell workspace-shell--mobile">
      <div v-if="storageNotice" class="workspace-status-wrap workspace-status-wrap--mobile">
        <div
          class="workspace-status-bar"
          :class="
            storageNotice.tone === 'warn'
              ? 'workspace-status-bar--warn'
              : 'workspace-status-bar--info'
          "
          :role="storageNotice.role"
        >
          <div class="workspace-status-bar__copy">
            <AppIcon
              :name="storageNotice.tone === 'warn' ? 'alertCircle' : 'info'"
              :size="15"
              class="workspace-status-bar__icon"
              aria-hidden="true"
            />
            <span>{{ storageNotice.message }}</span>
          </div>
          <div
            v-if="storageNotice.canRetry || storageNotice.dismissible"
            class="workspace-status-bar__actions"
          >
            <button
              v-if="storageNotice.canRetry"
              type="button"
              class="workspace-status-bar__btn"
              @click="handleRetryArchiveRead"
            >
              重试读取
            </button>
            <button
              v-if="storageNotice.dismissible"
              type="button"
              class="workspace-status-bar__btn"
              @click="dismissStorageNotice"
            >
              知道了
            </button>
          </div>
        </div>
      </div>

      <main
        :inert="editorStore.switching"
        class="flex-1 flex flex-col min-h-0 w-full max-w-[100vw] overflow-hidden"
      >
        <div v-show="mobileTab === 'editor'" class="flex-1 min-h-0 w-full min-w-0">
          <EditorPane
            v-model="content"
            :save-revision="draftSaveRevision"
            :save-failed="draftSaveFailed"
            :locate-line="locateLineRequest"
            class="h-full min-h-0 w-full min-w-0"
            @load-sample="loadSample"
            @locate-image="locateImage"
          />
        </div>
        <PreviewPane
          v-show="mobileTab === 'preview'"
          :html="renderedHtml"
          :error="renderError"
          :anchors="renderedAnchors"
          :figure-target="mobileTab === 'preview' ? figureTarget : undefined"
          class="flex-1 min-h-0 w-full min-w-0"
        />
        <div
          v-show="mobileTab === 'inspector'"
          class="mobile-inspector-scroll flex-1 min-h-0 w-full min-w-0 overflow-y-auto p-3"
        >
          <SettingsPanel class="!w-full" />
        </div>
      </main>
    </div>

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
        <span class="text-[13px] font-medium leading-none">{{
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
        class="px-5 py-3 rounded-md border border-border bg-surface shadow-xl text-sm font-medium max-w-[360px] leading-relaxed"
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
.workspace-shell {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: calc(100dvh - 64px);
  min-height: 0;
}

.workspace-shell--mobile {
  max-width: 100vw;
  height: calc(100dvh - 64px - 58px - env(safe-area-inset-bottom, 0px));
  overflow: hidden;
}

.workspace-status-wrap {
  width: 100%;
  max-width: min(1760px, 100vw);
  margin: 0 auto;
  padding: 10px 16px 0;
  flex-shrink: 0;
}

.workspace-status-wrap--mobile {
  padding: 8px 10px 0;
}

.workspace-status-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  padding: 8px 12px;
  border-radius: 10px;
  border: 1px solid var(--color-border);
  color: var(--color-text);
  font-size: 13px;
  line-height: 1.5;
}

.workspace-status-bar--info {
  background: var(--color-info-bg);
  border-color: color-mix(in srgb, var(--color-info) 42%, transparent);
}

.workspace-status-bar--warn {
  background: var(--color-warning-bg);
  border-color: color-mix(in srgb, var(--color-warning) 48%, transparent);
}

.workspace-status-bar__copy {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1 1 240px;
}

.workspace-status-bar__icon {
  flex-shrink: 0;
}

.workspace-status-bar__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.workspace-status-bar__btn {
  min-height: 32px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: 13px;
  font-weight: 550;
  white-space: nowrap;
  transition:
    background-color 150ms ease,
    border-color 150ms ease;
}

.workspace-status-bar__btn:hover {
  background: var(--color-surface-hover);
}

@media (max-width: 767px) {
  .workspace-status-bar__btn {
    min-height: 44px;
    padding: 0 14px;
  }
}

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

.desktop-workspace--compact {
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 12px;
  padding: 12px;
}

.settings-drawer-backdrop {
  position: fixed;
  inset: 0;
  z-index: 120;
  display: flex;
  justify-content: flex-end;
  padding: 12px;
  background: var(--color-overlay);
  backdrop-filter: blur(4px);
}

.settings-drawer-shell {
  width: min(380px, calc(100vw - 24px));
  height: 100%;
  display: flex;
  min-height: 0;
}

.mobile-nav {
  position: fixed;
  inset: auto 0 0;
  z-index: 50;
  width: 100%;
  max-width: 100vw;
  height: calc(58px + env(safe-area-inset-bottom, 0px));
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
  gap: 3px;
  color: var(--color-text-secondary);
  transition:
    color 0.15s ease,
    background-color 0.15s ease;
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
