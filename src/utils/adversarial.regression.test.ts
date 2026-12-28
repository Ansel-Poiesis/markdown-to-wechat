import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { getSSRHandler, setSSRHandler } from '@vueuse/core'
import { EditorState } from '@codemirror/state'
import { history } from '@codemirror/commands'
import { renderWechatMarkdown } from '@/services/wechatRenderer'
import { renderMarkdown } from '@/utils/markdownRenderer'
import { validateWechatHtml } from '@/utils/wechatHtml'
import { inspectImagePlacement, placeImage } from '@/utils/imagePlacement'
import { createFigureHistoryTracker } from '@/utils/figureHistory'
import { filterDrafts, getDraftPreview, stripEmbeddedDataUrls } from '@/utils/draftSearch'
import { STYLE_PRESETS, useSettingsStore } from '@/stores/settings'
import { useThemeStore } from '@/stores/theme'
import { useEditorStore } from '@/stores/editor'
import type { Draft } from '@/types'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('adversarial security, state-machine, parity and performance regressions', () => {
  it('blocks HTML comments in validateWechatHtml with htmlSafety', () => {
    const res = validateWechatHtml('<!-- <script>alert(1)</script> --><p><span leaf="">正文</span></p>')
    expect(res.valid).toBe(false)
    expect(res.safeHtml).toBeNull()
    expect(res.issues.some((i) => i.type === 'htmlSafety')).toBe(true)
  })

  it.each([
    { md: '![邮件图](mailto:user@example.com)\n\n正文。', theme: 'qiuhe' as const, profile: 'wechat' as const },
    { md: '![邮件图](mailto:user@example.com)\n\n正文。', theme: 'renwen' as const, profile: 'wechat' as const },
    { md: '文内 ![邮件图](mailto:user@example.com) 正文。', theme: 'qiuhe' as const, profile: 'wechat' as const },
    { md: '![网络路径](\\\\evil.invalid\\share\\cover.png)\n\n正文。', theme: 'qiuhe' as const, profile: 'wechat' as const },
    { md: '![控制符](images/a\u0007b.png)\n\n正文。', theme: 'qiuhe' as const, profile: 'wechat' as const },
    { md: '[data链接](data:image/png;base64,AAAA)\n\n正文。', theme: 'qiuhe' as const, profile: 'generic' as const },
  ])('degrades unsafe or mismatched URLs to plain text without htmlSafety DoS: %o', ({ md, theme, profile }) => {
    const res = renderWechatMarkdown(md, { theme, profile })
    expect(res.valid).toBe(true)
    expect(res.html).toContain('正文')
    expect(res.html).not.toContain('src="mailto:')
    expect(res.html).not.toContain('src="\\\\')
    expect(res.html).not.toContain('href="data:')
  })

  it('preserves Windows CRLF endings in placeImage across split, join and move', () => {
    const img1 = '![一](https://example.org/1.png "图一")'
    const img2 = '![二](https://example.org/2.png "图二")'
    const crlfDoc = ['第一段', img1, img2, '第二段'].join('\r\n')

    const split = placeImage(crlfDoc, 2, 'split')!
    const afterSplit =
      crlfDoc.slice(0, split.changes.from) + split.changes.insert + crlfDoc.slice(split.changes.to)
    expect(afterSplit).toBe(['第一段', img1, '', img2, '第二段'].join('\r\n'))
    expect(/(?<!\r)\n/.test(afterSplit)).toBe(false)

    const moved = placeImage(crlfDoc, 2, 'earlier')!
    const afterMoved =
      crlfDoc.slice(0, moved.changes.from) + moved.changes.insert + crlfDoc.slice(moved.changes.to)
    expect(/(?<!\r)\n/.test(afterMoved)).toBe(false)
    expect(afterMoved).toContain(img1 + '\r\n' + img2)
    expect(inspectImagePlacement('![坏](mailto:a@b.com)\r\n![坏2](\\\\evil\\a.png)')).toEqual([])
  })

  it('supports consecutive multi-step figure undo and resets depth on manual typing', () => {
    const img = '![图](https://example.org/a.png "")'
    const doc = [img, '', '第一段', '', '第二段', '', '第三段'].join('\n')
    const tracker = createFigureHistoryTracker()
    let state = EditorState.create({ doc, extensions: [history()] })

    for (let i = 0; i < 3; i += 1) {
      const pos = inspectImagePlacement(state.doc.toString())[0]!
      const change = placeImage(state.doc.toString(), pos.startLine, 'later')!
      const tr = state.update(tracker.tagFigureChange(change))
      state = tr.state
      tracker.onTransactions([tr], tr.docChanged)
    }
    expect(tracker.depth()).toBe(3)
    expect(tracker.canUndo()).toBe(true)

    let undid = 0
    while (tracker.canUndo()) {
      const ok = tracker.undoFigure({
        state,
        dispatch: (tr) => {
          state = tr.state
          tracker.onTransactions([tr], tr.docChanged)
        },
      })
      expect(ok).toBe(true)
      undid += 1
    }
    expect(undid).toBe(3)
    expect(state.doc.toString()).toBe(doc)
    expect(tracker.depth()).toBe(0)

    // One figure op followed by manual typing must clear figure undo depth
    const pos = inspectImagePlacement(state.doc.toString())[0]!
    const figTr = state.update(
      tracker.tagFigureChange(placeImage(state.doc.toString(), pos.startLine, 'later')!),
    )
    state = figTr.state
    tracker.onTransactions([figTr], figTr.docChanged)
    expect(tracker.canUndo()).toBe(true)

    const manualTr = state.update({ changes: { from: 0, to: 0, insert: '手动' } })
    state = manualTr.state
    tracker.onTransactions([manualTr], manualTr.docChanged)
    expect(tracker.canUndo()).toBe(false)
  })

  it('keeps Web theme switching across all 12 presets byte-identical to CLI after visiting shuye', () => {
    const originalHandler = getSSRHandler('getDefaultStorage', () => undefined)
    const data = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => data.set(k, v),
      removeItem: (k: string) => data.delete(k),
    })
    setSSRHandler('getDefaultStorage', () => localStorage)
    const pinia = createPinia()
    setActivePinia(pinia)
    try {
      const sample = '# 标题\n\n第一段\n第二行\n\n**短句强调**\n\n> 引文\n\n![图](https://example.org/a.png "")'
      const settings = useSettingsStore()
      const themeStore = useThemeStore()
      settings.applyStylePreset('shuye')
      for (const preset of STYLE_PRESETS) {
        settings.applyStylePreset(preset.key)
        const webHtml = validateWechatHtml(
          renderMarkdown(sample, themeStore.themeBase, themeStore.currentCodeTheme),
        ).safeHtml
        const cliHtml = renderWechatMarkdown(sample, { theme: preset.key }).html
        expect(webHtml).toBe(cliHtml)
      }
    } finally {
      disposePinia(pinia)
      setSSRHandler('getDefaultStorage', originalHandler)
    }
  })

  it('filters 200 Base64-heavy drafts without Base64 false positives or preview leaks', () => {
    const b64 = `![封面图](data:image/png;base64,${'iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB'.repeat(200)})`
    const draft: Draft = {
      id: 1,
      name: '示例草稿',
      content: `${b64}\n\n# 真实正文标题\n\n这里记录重要内容。`,
      createdAt: '2026-12-26T00:00:00.000Z',
      updatedAt: '2026-12-26T00:00:00.000Z',
    }
    expect(stripEmbeddedDataUrls(draft.content)).not.toContain('iVBORw0KGgo')
    expect(filterDrafts([draft], 'iVBORw0KGgo')).toHaveLength(0)
    expect(filterDrafts([draft], '封面图')).toHaveLength(1)
    expect(filterDrafts([draft], '重要内容')).toHaveLength(1)
    const preview = getDraftPreview(draft)
    expect(preview).not.toContain('data:image/png')
    expect(preview).toContain('真实正文标题')
  })

  it('falls back to valid localStorage v1 backup when sessionStorage recovery is corrupted', () => {
    const lsData = new Map<string, string>()
    const ssData = new Map<string, string>()
    const validBackup = JSON.stringify({
      version: 1,
      draftId: null,
      content: '# 完好的本地恢复正文',
      updatedAt: '2026-12-26T10:00:00.000Z',
    })
    ssData.set('wechat-md-workspace-backup', '{corrupt-session')
    lsData.set('wechat-md-workspace-backup', validBackup)
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => lsData.get(k) ?? null,
      setItem: (k: string, v: string) => lsData.set(k, v),
      removeItem: (k: string) => lsData.delete(k),
    })
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => ssData.get(k) ?? null,
      setItem: (k: string, v: string) => ssData.set(k, v),
      removeItem: (k: string) => ssData.delete(k),
    })
    const pinia = createPinia()
    setActivePinia(pinia)
    try {
      const editor = useEditorStore()
      expect(editor.content).toBe('# 完好的本地恢复正文')
      expect(editor.persistenceError).toBeNull()
    } finally {
      disposePinia(pinia)
    }
  })
})
