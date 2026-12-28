import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { extractPlainTextFromHtml, useClipboard } from '@/composables/useClipboard'
import { sanitizeExportFilename, useExport } from '@/composables/useExport'

const { showToast } = vi.hoisted(() => ({ showToast: vi.fn() }))
vi.mock('@/stores/ui', () => ({ useUiStore: () => ({ showToast }) }))

function stubClipboardDom() {
  const savedRange = { saved: true }
  const selection = {
    rangeCount: 1,
    getRangeAt: vi.fn(() => ({ cloneRange: () => savedRange })),
    removeAllRanges: vi.fn(),
    addRange: vi.fn(),
  }
  const focus = vi.fn()
  const hosts: { remove: ReturnType<typeof vi.fn> }[] = []
  const command = vi.fn(() => true)
  vi.stubGlobal('window', { getSelection: () => selection })
  vi.stubGlobal('navigator', {})
  vi.stubGlobal('document', {
    createElement: () => {
      const node = {
        innerHTML: '',
        innerText: '',
        textContent: '正文',
        style: {},
        setAttribute: vi.fn(),
        remove: vi.fn(),
      }
      hosts.push(node)
      return node
    },
    activeElement: { focus },
    body: { appendChild: vi.fn() },
    createRange: () => ({ selectNodeContents: vi.fn() }),
    execCommand: command,
  })
  return { command, hosts, selection, savedRange, focus }
}

describe('rich HTML clipboard reliability', () => {
  beforeEach(() => showToast.mockClear())
  afterEach(() => vi.unstubAllGlobals())

  it('does not report success when execCommand returns false', async () => {
    const dom = stubClipboardDom()
    dom.command.mockReturnValue(false)
    expect(await useClipboard().copyRenderedHtml('<p>正文</p>')).toBe(false)
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining('复制失败'), 'error')
    expect(dom.hosts).toHaveLength(1)
    expect(dom.hosts[0]?.remove).toHaveBeenCalled()
    expect(dom.selection.addRange).toHaveBeenLastCalledWith(dom.savedRange)
    expect(dom.focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  it('cleans up the temporary editable host and restores selection after a thrown command', async () => {
    const dom = stubClipboardDom()
    dom.command.mockImplementation(() => {
      throw new Error('Permission denied')
    })
    expect(await useClipboard().copyRenderedHtml('<p>正文</p>')).toBe(false)
    expect(dom.hosts).toHaveLength(1)
    expect(dom.hosts[0]?.remove).toHaveBeenCalled()
    expect(dom.selection.addRange).toHaveBeenLastCalledWith(dom.savedRange)
  })

  it('falls back to rich HTML selection if the async clipboard API rejects', async () => {
    const dom = stubClipboardDom()
    const write = vi.fn().mockRejectedValue(new Error('Permission denied'))
    class MockClipboardItem {
      constructor(public data: Record<string, Blob>) {}
    }
    vi.stubGlobal('ClipboardItem', MockClipboardItem)
    Object.assign(window, { ClipboardItem: MockClipboardItem })
    vi.stubGlobal('navigator', { clipboard: { write } })
    expect(await useClipboard().copyRenderedHtml('<p>正文</p>')).toBe(true)
    expect(write).toHaveBeenCalledOnce()
    expect(dom.command).toHaveBeenCalledWith('copy')
    expect(showToast).toHaveBeenCalledWith('已复制，可粘贴到公众号编辑器')
  })

  it('writes both MIME types with the async API without touching offscreen DOM or selection', async () => {
    const dom = stubClipboardDom()
    const write = vi.fn().mockResolvedValue(undefined)
    class MockClipboardItem {
      constructor(public data: Record<string, Blob>) {}
    }
    vi.stubGlobal('ClipboardItem', MockClipboardItem)
    Object.assign(window, { ClipboardItem: MockClipboardItem })
    vi.stubGlobal('navigator', { clipboard: { write } })
    expect(
      await useClipboard().copyRenderedHtml(
        '<section><h1>标题</h1><p>第一段<img src="https://example.invalid/a.png"></p><p>第二段</p></section>',
      ),
    ).toBe(true)
    const item = write.mock.calls[0]?.[0][0] as MockClipboardItem
    expect(await item.data['text/html']?.text()).toContain('第一段')
    expect(await item.data['text/plain']?.text()).toBe('标题\n第一段\n第二段')
    expect(dom.hosts).toHaveLength(0)
    expect(dom.command).not.toHaveBeenCalled()
    expect(dom.selection.removeAllRanges).not.toHaveBeenCalled()
  })

  it('uses inert DOMParser when available and preserves line breaks without creating live DOM nodes', () => {
    const parseFromString = vi.fn(() => ({
      body: {
        nodeType: 1,
        tagName: 'BODY',
        firstChild: {
          nodeType: 1,
          tagName: 'P',
          firstChild: { nodeType: 3, nodeValue: '解析自 DOMParser', nextSibling: null },
          nextSibling: {
            nodeType: 1,
            tagName: 'P',
            firstChild: { nodeType: 3, nodeValue: '第二行', nextSibling: null },
            nextSibling: null,
          },
        },
        nextSibling: null,
      },
    }))
    vi.stubGlobal(
      'DOMParser',
      class {
        parseFromString = parseFromString
      },
    )
    expect(extractPlainTextFromHtml('<p>解析自 DOMParser</p><p>第二行</p>')).toBe(
      '解析自 DOMParser\n第二行',
    )
    expect(parseFromString).toHaveBeenCalledOnce()
  })

  it('does not silently substitute plain text when rich HTML copying is unavailable', async () => {
    stubClipboardDom()
    Object.assign(document, { execCommand: undefined })
    const writeText = vi.fn()
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    expect(await useClipboard().copyRenderedHtml('<p>正文</p>')).toBe(false)
    expect(writeText).not.toHaveBeenCalled()
  })
})

describe('useExport markdown and filename sanitization', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('sanitizes illegal characters, control characters, and Windows reserved filenames', () => {
    expect(sanitizeExportFilename('  我的<文章>:测试\u0007?.md  ', '.md', 'wechat-article')).toBe(
      '我的 文章 测试.md',
    )
    expect(sanitizeExportFilename('CON', '.md', 'wechat-article')).toBe('wechat-article-CON.md')
    expect(sanitizeExportFilename('...   ', '.md', 'wechat-article')).toMatch(
      /^wechat-article-\d{4}-\d{2}-\d{2}-\d{4}\.md$/,
    )
  })

  it('exports Markdown blobs with sanitized .md names and revokes Object URLs promptly', () => {
    vi.useFakeTimers()
    const createdBlobs: Blob[] = []
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      createdBlobs.push(blob as Blob)
      return 'blob:md-export'
    })
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const link = { href: '', download: '', click: vi.fn(), remove: vi.fn() }
    vi.stubGlobal('document', {
      createElement: () => link,
      body: { appendChild: vi.fn() },
    })

    useExport().exportMarkdown('# 标题\n\n正文内容', '标题/草稿:v1\u0000')
    expect(createObjectURL).toHaveBeenCalledOnce()
    expect(link.download).toBe('标题 草稿 v1.md')
    expect(link.click).toHaveBeenCalledOnce()
    expect(link.remove).toHaveBeenCalledOnce()
    expect(createdBlobs[0]?.type).toContain('text/markdown')

    vi.advanceTimersByTime(1000)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:md-export')
  })
})
