import { createPinia, setActivePinia } from 'pinia'
import {
  createRenderer,
  createSSRApp,
  nextTick,
  ssrContextKey,
  type ComponentInternalInstance,
  type ComponentPublicInstance,
} from 'vue'
import { renderToString } from 'vue/server-renderer'
import { afterEach, expect, it, vi } from 'vitest'
import App from './App.vue'
import AppHeader from '@/components/AppHeader.vue'
import PreflightModal from '@/components/modals/PreflightModal.vue'
import * as markdownRenderer from '@/utils/markdownRenderer'
import { renderAgentArticle } from '@/agent/render'
import { validateAgentRequest } from '@/agent/contract'
import { useDraftStore } from '@/stores/drafts'
import { useEditorStore } from '@/stores/editor'
import { ARCHIVE_KEY, TOMBSTONES_KEY } from '@/stores/draftArchive'

const outputs = vi.hoisted(() => ({
  copyRenderedHtml: vi.fn(async () => true),
  exportHtml: vi.fn(),
  exportMarkdown: vi.fn(),
}))
vi.mock('@/utils/markdownRenderer', { spy: true })
vi.mock('@/composables/useClipboard', () => ({ useClipboard: () => outputs }))
vi.mock('@/composables/useExport', () => ({ useExport: () => outputs }))
vi.mock('@/components/EditorPane.vue', () => ({
  __esModule: true,
  default: { render: () => null },
}))

function mockRendererOutput(fragment: string) {
  vi.mocked(markdownRenderer.renderMarkdown).mockReturnValue(fragment)
  const withMap = (
    markdownRenderer as {
      renderMarkdownWithMap?: (...args: unknown[]) => unknown
    }
  ).renderMarkdownWithMap
  if (withMap && vi.isMockFunction(withMap)) {
    withMap.mockReturnValue({ html: fragment, anchors: [] })
  }
}

async function renderWorkbench(fragment: string, viewport = { width: 1280, height: 900 }) {
  vi.useFakeTimers()
  const classList = { add: vi.fn(), remove: vi.fn(), toggle: vi.fn() }
  vi.stubGlobal('document', { documentElement: { classList, style: {} }, body: { classList } })
  vi.stubGlobal('window', {
    innerWidth: viewport.width,
    innerHeight: viewport.height,
    location: { href: 'about:blank' },
  })
  vi.stubGlobal('localStorage', { getItem: () => null })
  mockRendererOutput(fragment)
  const app = createSSRApp(App)
  app.use(createPinia())
  let emitHeader!: ComponentPublicInstance['$emit']
  let confirmCopy!: () => Promise<boolean>
  app.mixin({
    created() {
      if (this.$.type === AppHeader) emitHeader = this.$emit
      if (this.$.type === PreflightModal) {
        confirmCopy = (this.$props as InstanceType<typeof PreflightModal>['$props']).confirmCopy
      }
    },
  })
  const screen = await renderToString(app)
  return { screen, emitHeader, confirmCopy }
}

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it.each([
  '<p onclick=""><span leaf="">attribute-sentinel</span></p>',
  '<iframe title="node-sentinel"></iframe>',
  '<body onload=""><p><span leaf="">document-sentinel</span></p></body>',
])('withholds blocked output from the article, clipboard and export', async (fragment) => {
  const { screen, emitHeader, confirmCopy } = await renderWorkbench(fragment)
  expect(screen).toContain('HTML 安全检查未通过')
  expect(screen.match(/class="preview-page"/g) ?? []).toHaveLength(0)
  expect(screen).not.toContain('-sentinel')
  emitHeader('copyHtml')
  emitHeader('exportHtml')
  expect(await confirmCopy()).toBe(false)
  expect(outputs.copyRenderedHtml).toHaveBeenCalledTimes(0)
  expect(outputs.exportHtml).toHaveBeenCalledTimes(0)
})

it.each(['wechat', 'generic'] as const)(
  'withholds blocked markup from %s Agent artifacts',
  (profile) => {
    mockRendererOutput('<iframe title="artifact-sentinel"></iframe>')
    const request = validateAgentRequest(
      {
        schemaVersion: 1,
        taskId: 'article-check',
        markdown: '# 正文',
        profile,
        output: profile === 'wechat' ? 'wechat' : 'html',
      },
      'browser',
    )
    const result = renderAgentArticle(request)
    expect(result.status).toBe('compatibility_failed')
    expect(result.rendered.html).toBe('')
    expect(result.document).not.toContain('artifact-sentinel')
  },
)

it('keeps relative-image preflight confirmable and exports HTML and Markdown', async () => {
  const fragment = '<img src="./figure.png" alt="普通示例">'
  const { screen, emitHeader, confirmCopy } = await renderWorkbench(fragment)
  expect(screen).toContain(fragment)
  expect(screen).not.toContain('[object Object]')
  emitHeader('copyHtml')
  expect(outputs.copyRenderedHtml).toHaveBeenCalledTimes(0)
  expect(await confirmCopy()).toBe(true)
  expect(outputs.copyRenderedHtml).toHaveBeenCalledWith(fragment)
  emitHeader('exportHtml')
  expect(outputs.exportHtml).toHaveBeenCalledWith(fragment)
  emitHeader('exportMarkdown')
  expect(outputs.exportMarkdown).toHaveBeenCalledTimes(1)
})

it('uses compact dual-column layout on 1100px narrow desktop and mobile tabs below 768px', async () => {
  const fragment = '<p><span leaf="">正文内容</span></p>'
  const compact = await renderWorkbench(fragment, { width: 1100, height: 760 })
  expect(compact.screen).toContain('desktop-workspace--compact')
  expect(compact.screen).toContain('aria-label="排版设置"')
  expect(compact.screen).not.toContain('class="mobile-nav"')

  const mobile = await renderWorkbench(fragment, { width: 390, height: 844 })
  expect(mobile.screen).toContain('class="mobile-nav"')
  expect(mobile.screen).not.toContain('desktop-workspace')
})

function createMemoryStorage() {
  const data = new Map<string, string>()
  const setItem = vi.fn((key: string, value: string) => {
    data.set(key, String(value))
  })
  const getItem = vi.fn((key: string) => data.get(key) ?? null)
  const removeItem = vi.fn((key: string) => {
    data.delete(key)
  })
  return {
    data,
    storage: { getItem, setItem, removeItem },
    setItem,
  }
}

interface AppSetupBindings {
  content: string
  handleExport: () => void
  handleExportMarkdown: () => void
  handleRetryArchiveRead: () => void
  storageNotice: { message: string; canRetry: boolean } | null
}

async function mountRealWorkbench(options?: {
  protocol?: string
  initialLocalStorage?: Record<string, string>
}) {
  vi.useFakeTimers()
  const ls = createMemoryStorage()
  const ss = createMemoryStorage()
  if (options?.initialLocalStorage) {
    for (const [k, v] of Object.entries(options.initialLocalStorage)) {
      ls.data.set(k, v)
    }
  }
  const protocol = options?.protocol ?? 'https:'
  let lockTail: Promise<unknown> = Promise.resolve()
  const docListeners = new Map<string, Set<(...args: unknown[]) => void>>()
  const winListeners = new Map<string, Set<(...args: unknown[]) => void>>()
  const classList = { add: vi.fn(), remove: vi.fn(), toggle: vi.fn() }
  const docStub = {
    visibilityState: 'visible',
    documentElement: { classList, style: {} as Record<string, string> },
    body: { classList },
    addEventListener: (type: string, fn: (...args: unknown[]) => void) => {
      if (!docListeners.has(type)) docListeners.set(type, new Set())
      docListeners.get(type)!.add(fn)
    },
    removeEventListener: (type: string, fn: (...args: unknown[]) => void) => {
      docListeners.get(type)?.delete(fn)
    },
  }
  const winStub = {
    innerWidth: 1280,
    innerHeight: 900,
    location: { protocol, href: `${protocol}//example.test/` },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    addEventListener: (type: string, fn: (...args: unknown[]) => void) => {
      if (!winListeners.has(type)) winListeners.set(type, new Set())
      winListeners.get(type)!.add(fn)
    },
    removeEventListener: (type: string, fn: (...args: unknown[]) => void) => {
      winListeners.get(type)?.delete(fn)
    },
  }
  vi.stubGlobal('document', docStub)
  vi.stubGlobal('window', winStub)
  vi.stubGlobal('location', winStub.location)
  vi.stubGlobal('localStorage', ls.storage)
  vi.stubGlobal('sessionStorage', ss.storage)
  vi.stubGlobal('navigator', {
    platform: 'Win32',
    locks: {
      request: (_key: string, run: () => unknown) => {
        const next = lockTail.then(run)
        lockTail = next.catch(() => {})
        return next
      },
    },
  })
  mockRendererOutput('<p><span leaf="">ok</span></p>')

  const noopNode = {}
  const renderer = createRenderer({
    patchProp: () => {},
    insert: () => {},
    remove: () => {},
    createElement: () => ({}),
    createText: () => ({}),
    createComment: () => ({}),
    setText: () => {},
    setElementText: () => {},
    parentNode: () => null,
    nextSibling: () => null,
  })

  const MountedApp = { ...App, render: () => null }
  const app = renderer.createApp(MountedApp)
  app.provide(ssrContextKey, { modules: new Set() })
  const pinia = createPinia()
  app.use(pinia)
  setActivePinia(pinia)
  const vm = app.mount(noopNode) as ComponentPublicInstance
  await vi.advanceTimersByTimeAsync(0)
  await nextTick()
  await Promise.resolve()
  await nextTick()

  const bindings = (vm.$ as ComponentInternalInstance & { setupState?: AppSetupBindings })
    .setupState
  if (!bindings) throw new Error('App setupState not captured')

  return {
    app,
    pinia,
    ls,
    ss,
    bindings,
    docStub,
    fireVisibilityHidden: () => {
      docStub.visibilityState = 'hidden'
      for (const fn of docListeners.get('visibilitychange') ?? []) fn()
    },
    fireBeforeUnload: () => {
      const event = { preventDefault: vi.fn(), returnValue: '' }
      for (const fn of winListeners.get('beforeunload') ?? []) fn(event)
      return event
    },
    renderHtml: async () => {
      const ssrApp = createSSRApp(App)
      ssrApp.use(pinia)
      return renderToString(ssrApp)
    },
    unmount: () => app.unmount(),
  }
}

it('coalesces 20 rapid App.vue edits into 1 archive and 1 backup write with aligned baseUpdatedAt, preventing cross-tab conflict forks and zombie resurrection', async () => {
  const wb = await mountRealWorkbench()
  try {
    const draftStore = useDraftStore()
    const editorStore = useEditorStore()
    expect(draftStore.activeDraft).not.toBeNull()
    expect(editorStore.recovery?.baseUpdatedAt).toBe(editorStore.recovery?.updatedAt)

    wb.ls.setItem.mockClear()
    wb.ss.setItem.mockClear()

    for (let i = 1; i <= 20; i += 1) {
      wb.bindings.content = `# 实时编辑标题\n\n正文第 ${i} 次输入`
    }

    // Zero synchronous writes during the 20 rapid keystrokes.
    expect(wb.ls.setItem).not.toHaveBeenCalled()
    expect(wb.ss.setItem).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(500)
    await nextTick()

    const archiveWrites = wb.ls.setItem.mock.calls.filter(([key]) => key === ARCHIVE_KEY)
    const localBackupWrites = wb.ls.setItem.mock.calls.filter(
      ([key]) => key === 'wechat-md-workspace-backup',
    )
    const sessionBackupWrites = wb.ss.setItem.mock.calls.filter(
      ([key]) => key === 'wechat-md-workspace-backup',
    )
    expect(archiveWrites).toHaveLength(1)
    expect(localBackupWrites).toHaveLength(1)
    expect(sessionBackupWrites).toHaveLength(1)

    const savedArchive = JSON.parse(wb.ls.data.get(ARCHIVE_KEY) || '[]') as Array<{
      id: number
      name: string
      content: string
      updatedAt: string
    }>
    const savedBackup = JSON.parse(wb.ss.data.get('wechat-md-workspace-backup') || 'null') as {
      draftId: number
      content: string
      updatedAt: string
      baseUpdatedAt?: string
    }
    expect(savedArchive).toHaveLength(1)
    expect(savedArchive[0]?.content).toBe('# 实时编辑标题\n\n正文第 20 次输入')
    expect(savedBackup.baseUpdatedAt).toBe(savedBackup.updatedAt)
    expect(savedBackup.baseUpdatedAt).toBe(savedArchive[0]?.updatedAt)

    // Scenario A: Tab 2 edits the same draft -> Tab 1 reloads without creating a spurious conflict fork.
    const tab2UpdatedAt = new Date(Date.parse(savedArchive[0]!.updatedAt) + 5000).toISOString()
    wb.ls.data.set(
      ARCHIVE_KEY,
      JSON.stringify([
        {
          ...savedArchive[0],
          content: '# 实时编辑标题\n\nTab 2 最新定稿',
          updatedAt: tab2UpdatedAt,
        },
      ]),
    )
    const tab1ReloadPinia = createPinia()
    setActivePinia(tab1ReloadPinia)
    const reloadEditorA = useEditorStore(tab1ReloadPinia)
    const reloadDraftsA = useDraftStore(tab1ReloadPinia)
    const restoredAfterEdit = await reloadDraftsA.initializeWorkspace(
      reloadEditorA.content,
      '# 欢迎稿',
      reloadEditorA.recovery,
    )
    expect(restoredAfterEdit).toBe('# 实时编辑标题\n\nTab 2 最新定稿')
    expect(reloadDraftsA.drafts.some((d) => d.name.startsWith('冲突副本：'))).toBe(false)
    expect(reloadDraftsA.drafts).toHaveLength(1)

    // Scenario B: Tab 2 deletes the draft with a tombstone -> Tab 1 reloads without resurrecting a zombie draft.
    const deletedAt = new Date(Date.parse(savedArchive[0]!.updatedAt) + 10_000).toISOString()
    wb.ls.data.set(ARCHIVE_KEY, JSON.stringify([]))
    wb.ls.data.set(TOMBSTONES_KEY, JSON.stringify([{ id: savedArchive[0]!.id, deletedAt }]))
    const tab1DeletePinia = createPinia()
    setActivePinia(tab1DeletePinia)
    const reloadEditorB = useEditorStore(tab1DeletePinia)
    const reloadDraftsB = useDraftStore(tab1DeletePinia)
    const restoredAfterDelete = await reloadDraftsB.initializeWorkspace(
      reloadEditorB.content,
      '# 欢迎稿',
      reloadEditorB.recovery,
    )
    expect(restoredAfterDelete).toBe('')
    expect(reloadDraftsB.drafts.some((d) => d.name.startsWith('恢复：'))).toBe(false)
    expect(reloadDraftsB.drafts).toHaveLength(0)
  } finally {
    wb.unmount()
  }
})

it('flushes archive before aligning backup on visibilitychange and beforeunload', async () => {
  const wb = await mountRealWorkbench()
  try {
    wb.bindings.content = '# 切后台前输入'
    wb.fireVisibilityHidden()
    await vi.advanceTimersByTimeAsync(0)
    await nextTick()

    const afterHiddenArchive = JSON.parse(wb.ls.data.get(ARCHIVE_KEY) || '[]') as Array<{
      content: string
      updatedAt: string
    }>
    const afterHiddenBackup = JSON.parse(wb.ss.data.get('wechat-md-workspace-backup') || 'null') as {
      content: string
      updatedAt: string
      baseUpdatedAt?: string
    }
    expect(afterHiddenArchive[0]?.content).toBe('# 切后台前输入')
    expect(afterHiddenBackup.content).toBe('# 切后台前输入')
    expect(afterHiddenBackup.baseUpdatedAt).toBe(afterHiddenBackup.updatedAt)
    expect(afterHiddenBackup.baseUpdatedAt).toBe(afterHiddenArchive[0]?.updatedAt)

    wb.bindings.content = '# 关闭前输入'
    const unloadEvent = wb.fireBeforeUnload()
    expect(unloadEvent.preventDefault).toHaveBeenCalledTimes(1)
    // Immediate synchronous backup exists even before microtasks drain.
    expect(JSON.parse(wb.ss.data.get('wechat-md-workspace-backup') || 'null')?.content).toBe(
      '# 关闭前输入',
    )
    await vi.advanceTimersByTimeAsync(0)
    await nextTick()

    const afterUnloadArchive = JSON.parse(wb.ls.data.get(ARCHIVE_KEY) || '[]') as Array<{
      content: string
      updatedAt: string
    }>
    const afterUnloadBackup = JSON.parse(wb.ss.data.get('wechat-md-workspace-backup') || 'null') as {
      content: string
      updatedAt: string
      baseUpdatedAt?: string
    }
    expect(afterUnloadArchive[0]?.content).toBe('# 关闭前输入')
    expect(afterUnloadBackup.baseUpdatedAt).toBe(afterUnloadBackup.updatedAt)
    expect(afterUnloadBackup.baseUpdatedAt).toBe(afterUnloadArchive[0]?.updatedAt)
  } finally {
    wb.unmount()
  }
})

it('passes the active draft name on HTML and Markdown export and sanitizes extended Windows device names', async () => {
  const wb = await mountRealWorkbench()
  try {
    const draftStore = useDraftStore()
    await draftStore.createDraft('# 秋季特稿正文', '秋季特稿')
    wb.bindings.handleExport()
    wb.bindings.handleExportMarkdown()
    expect(outputs.exportHtml).toHaveBeenCalledWith('<p><span leaf="">ok</span></p>', '秋季特稿')
    expect(outputs.exportMarkdown).toHaveBeenCalledWith(expect.any(String), '秋季特稿')
  } finally {
    wb.unmount()
  }

  const realExport = await vi.importActual<typeof import('@/composables/useExport')>(
    '@/composables/useExport',
  )
  const reservedCases = [
    ['CONIN$', '.md'],
    ['CONOUT$', '.html'],
    ['COM0', '.md'],
    ['COM9', '.html'],
    ['LPT0', '.md'],
    ['LPT9', '.html'],
    ['COM¹', '.md'],
    ['COM²', '.md'],
    ['COM³', '.html'],
    ['LPT¹', '.md'],
    ['LPT²', '.html'],
    ['LPT³', '.md'],
    ['CON .md', '.md'],
    ['NUL .html', '.html'],
    ['CON .part.md', '.md'],
    ['AUX.backup.html', '.html'],
  ] as const

  for (const [raw, ext] of reservedCases) {
    const out = realExport.sanitizeExportFilename(raw, ext, 'wechat-article')
    expect(out.startsWith('wechat-article-'), `expected ${raw} -> ${out} to be prefixed`).toBe(true)
    expect(out.endsWith(ext)).toBe(true)
  }

  expect(realExport.sanitizeExportFilename('秋季特稿', '.md', 'wechat-article')).toBe('秋季特稿.md')
  expect(realExport.sanitizeExportFilename('console-log', '.html', 'wechat-article')).toBe(
    'console-log.html',
  )
})

it('displays gentle degraded-mode status notice and readBlocked retry control in App.vue', async () => {
  const offlineWb = await mountRealWorkbench({ protocol: 'file:' })
  try {
    const html = await offlineWb.renderHtml()
    expect(html).toContain('离线单页模式')
    expect(html).toContain('workspace-status-bar--info')
    expect(offlineWb.bindings.storageNotice?.message).not.toContain('·')
  } finally {
    offlineWb.unmount()
  }

  const brokenWb = await mountRealWorkbench({
    initialLocalStorage: { [ARCHIVE_KEY]: '{corrupted-json' },
  })
  try {
    const beforeHtml = await brokenWb.renderHtml()
    expect(beforeHtml).toContain('本地草稿暂时无法完整读取')
    expect(beforeHtml).toContain('重试读取')
    expect(brokenWb.bindings.storageNotice?.canRetry).toBe(true)
    expect(brokenWb.bindings.storageNotice?.message).not.toContain('·')

    // Repair archive storage and invoke retry handler bound to the retry button.
    brokenWb.ls.data.set(ARCHIVE_KEY, '[]')
    brokenWb.bindings.handleRetryArchiveRead()
    await nextTick()

    const draftStore = useDraftStore()
    expect(draftStore.persistenceError).toBeNull()
    expect(brokenWb.bindings.storageNotice).toBeNull()
    expect(await brokenWb.renderHtml()).not.toContain('本地草稿暂时无法完整读取')
  } finally {
    brokenWb.unmount()
  }
})

it('wires EditorPane.vue to formatDiffSummary without base64/list false positives or prose deletion misses', async () => {
  const realEditorModule = await vi.importActual<{ default: typeof App }>(
    '@/components/EditorPane.vue',
  )
  const RealEditorPane = { ...realEditorModule.default, render: () => null }
  const ls = createMemoryStorage()
  vi.stubGlobal('localStorage', ls.storage)
  vi.stubGlobal('window', {
    innerWidth: 1280,
    innerHeight: 900,
    location: { protocol: 'https:', href: 'https://example.test/' },
  })

  const noopNode = {}
  const renderer = createRenderer({
    patchProp: () => {},
    insert: () => {},
    remove: () => {},
    createElement: () => ({}),
    createText: () => ({}),
    createComment: () => ({}),
    setText: () => {},
    setElementText: () => {},
    parentNode: () => null,
    nextSibling: () => null,
  })

  const base64Sample =
    '正文只有一句，配图如下。\n\n![图](data:image/png;base64,iVBORw0KGgoAAAANSUhEUg1234567890ABCD9876543210==)'
  const pinia = createPinia()
  setActivePinia(pinia)
  const app = renderer.createApp(RealEditorPane, {
    modelValue: base64Sample,
    saveRevision: 0,
    saveFailed: false,
  })
  app.provide(ssrContextKey, { modules: new Set() })
  app.use(pinia)
  const vm = app.mount(noopNode) as ComponentPublicInstance
  const setupState = (
    vm.$ as ComponentInternalInstance & {
      setupState?: {
        confirmOpen: boolean
        articleCheckSummary: string
        aiDiffWarning: string
        formatDiffSummary: unknown
      }
    }
  ).setupState
  expect(setupState).toBeDefined()
  try {
    // Closed modal performs zero scan; opened modal ignores digits inside base64 image payloads.
    expect(setupState!.articleCheckSummary).toBe('')
    setupState!.confirmOpen = true
    await nextTick()
    expect(setupState!.articleCheckSummary).toBe('')
    expect(setupState!.formatDiffSummary).toBeNull()
    expect(setupState!.aiDiffWarning).toBe('')
  } finally {
    app.unmount()
  }

  // Verify the shared computeFormatDiffSummary logic catches 172-word prose deletion and ignores ordered lists.
  const { computeFormatDiffSummary } = await import('@/composables/useAiFormatting')
  const proseOriginal = '春天到来的时候，山谷里的溪水慢慢解冻。'.repeat(12)
  const proseTruncated = '春天到来的时候，山谷里的溪水慢慢解冻。'.repeat(2)
  const deletionDiff = computeFormatDiffSummary(proseOriginal, proseTruncated)
  expect(deletionDiff.hasSuspiciousChanges).toBe(true)
  expect(deletionDiff.wordDelta).toBeLessThan(-100)

  const listOriginal = '- 第一项说明\n- 第二项说明\n- 第三项说明'
  const listFormatted = '1. 第一项说明\n2. 第二项说明\n3. 第三项说明'
  const listDiff = computeFormatDiffSummary(listOriginal, listFormatted)
  expect(listDiff.hasSuspiciousChanges).toBe(false)
  expect(listDiff.addedNumbers).toEqual([])
})
