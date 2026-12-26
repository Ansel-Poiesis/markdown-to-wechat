import { createPinia } from 'pinia'
import { createSSRApp, type ComponentPublicInstance } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { afterEach, expect, it, vi } from 'vitest'
import App from './App.vue'
import AppHeader from '@/components/AppHeader.vue'
import PreflightModal from '@/components/modals/PreflightModal.vue'
import { renderMarkdown } from '@/utils/markdownRenderer'
import { renderAgentArticle } from '@/agent/render'
import { validateAgentRequest } from '@/agent/contract'

const outputs = vi.hoisted(() => ({
  copyRenderedHtml: vi.fn(async () => true),
  exportHtml: vi.fn(),
}))
vi.mock('@/utils/markdownRenderer', { spy: true })
vi.mock('@/composables/useClipboard', () => ({ useClipboard: () => outputs }))
vi.mock('@/composables/useExport', () => ({ useExport: () => outputs }))
vi.mock('@/components/EditorPane.vue', () => ({
  __esModule: true,
  default: { render: () => null },
}))

async function renderWorkbench(fragment: string) {
  vi.useFakeTimers()
  const classList = { add: vi.fn(), remove: vi.fn(), toggle: vi.fn() }
  vi.stubGlobal('document', { documentElement: { classList, style: {} }, body: { classList } })
  vi.stubGlobal('window', { innerWidth: 1280, innerHeight: 900, location: { href: 'about:blank' } })
  vi.stubGlobal('localStorage', { getItem: () => null })
  vi.mocked(renderMarkdown).mockReturnValue(fragment)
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
    vi.mocked(renderMarkdown).mockReturnValue('<iframe title="artifact-sentinel"></iframe>')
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

it('keeps relative-image preflight confirmable and exports the checked fragment', async () => {
  const fragment = '<img src="./figure.png" alt="普通示例">'
  const { screen, emitHeader, confirmCopy } = await renderWorkbench(fragment)
  expect(screen).toContain(fragment)
  emitHeader('copyHtml')
  expect(outputs.copyRenderedHtml).toHaveBeenCalledTimes(0)
  expect(await confirmCopy()).toBe(true)
  expect(outputs.copyRenderedHtml).toHaveBeenCalledWith(fragment)
  emitHeader('exportHtml')
  expect(outputs.exportHtml).toHaveBeenCalledWith(fragment)
})
