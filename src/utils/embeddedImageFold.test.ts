import { Compartment, EditorState, type Transaction } from '@codemirror/state'
import { history, undo } from '@codemirror/commands'
import { EditorView } from '@codemirror/view'
import { describe, expect, it } from 'vitest'
import { embeddedImageFold } from './embeddedImageFold'
import {
  enterInList,
  indentListItem,
  insertLink,
  outdentListItem,
  toggleHeading,
} from '@/composables/useMarkdownCommands'

const data = 'data:image/jpeg;base64,' + 'A'.repeat(300_000)
const photo = ' ![窗台](' + data + ' "图 / 先生")'
const ranges = (state: EditorState) => {
  const seen: string[] = []
  state.field(embeddedImageFold).between(0, state.doc.length, (from, to) => {
    seen.push(state.sliceDoc(from, to))
  })
  return seen
}

describe('内嵌图片占位', () => {
  it('leaves captions and code intact, registering only long standalone URIs as atomic', () => {
    const doc = [
      '引言',
      '',
      photo,
      photo,
      '样例' + photo,
      '~~~md',
      photo,
      '~~~',
      '::: lead',
      photo,
      ':::',
      '![短图](data:image/png;base64,AAAA)',
    ].join('\n')
    const state = EditorState.create({ doc, extensions: [embeddedImageFold] })
    expect(ranges(state)).toEqual([data, data])
    expect(state.sliceDoc()).toBe(doc)
    expect(state.facet(EditorView.atomicRanges)[0]!({ state } as EditorView)).toBe(
      state.field(embeddedImageFold),
    )
    const moved = state.update({ selection: { anchor: 2 } }).state
    expect(moved.field(embeddedImageFold)).toBe(state.field(embeddedImageFold))
  })
  it('responds to theme changes, undo, and draft replacement without changing Markdown', () => {
    const mode = new Compartment()
    let state = EditorState.create({ doc: photo, extensions: [mode.of([]), history()] })
    state = state.update({ effects: mode.reconfigure(embeddedImageFold) }).state
    expect(ranges(state)).toEqual([data])
    state = state.update({ changes: { from: 0, insert: '~~~md\n' } }).state
    expect(ranges(state)).toEqual([])
    undo({
      state,
      dispatch: (tr) => {
        state = tr.state
      },
    })
    expect(ranges(state)).toEqual([data])
    expect(state.sliceDoc()).toBe(photo)
    state = state.update({ changes: { from: 0, to: state.doc.length, insert: '另一篇' } }).state
    expect(ranges(state)).toEqual([])
    state = state.update({ effects: mode.reconfigure([]) }).state
    expect(state.field(embeddedImageFold, false)).toBeUndefined()
  })

  it('updates decorations incrementally and stays identical to a full rescan across edits', () => {
    const photo2 = `![第二张](data:image/png;base64,${'B'.repeat(120)} '单引号说明')`
    const initial = ['开篇段落', '', photo, '', '```md', photo2, '```', '', photo2, '尾部'].join(
      '\n',
    )
    let state = EditorState.create({ doc: initial, extensions: [embeddedImageFold] })
    const assertMatchesFull = (current: EditorState) => {
      const fresh = EditorState.create({
        doc: current.sliceDoc(),
        extensions: [embeddedImageFold],
      })
      expect(ranges(current)).toEqual(ranges(fresh))
    }

    assertMatchesFull(state)
    // Edit prose above first image
    state = state.update({ changes: { from: 4, insert: '补充文字' } }).state
    assertMatchesFull(state)
    // Edit caption on embedded image line
    const captionPos = state.sliceDoc().indexOf('窗台')
    state = state.update({ changes: { from: captionPos, to: captionPos + 2, insert: '晨光' } })
      .state
    assertMatchesFull(state)
    // Turn standalone photo into inline text (must unfold)
    const secondLineStart = state.doc.line(9).from
    state = state.update({ changes: { from: secondLineStart, insert: '行内前缀 ' } }).state
    assertMatchesFull(state)
    // Insert a standalone embedded image inside an unclosed fence at EOF (must NOT fold)
    state = state.update({
      changes: { from: state.doc.length, insert: '\n```txt\n普通行' },
    }).state
    state = state.update({
      changes: { from: state.doc.length, insert: `\n${photo2}` },
    }).state
    assertMatchesFull(state)
    expect(ranges(state)).toEqual([data])
  })

  it('keeps single-keystroke updates fast on large documents with many embedded images', () => {
    const bigPhoto = `![大图](data:image/jpeg;base64,${'C'.repeat(120_000)})`
    const lines: string[] = ['# 标题', '正文段落']
    for (let i = 0; i < 15; i += 1) {
      lines.push(bigPhoto)
      for (let j = 0; j < 100; j += 1) lines.push(`第 ${i}-${j} 行普通正文内容`)
    }
    let state = EditorState.create({ doc: lines.join('\n'), extensions: [embeddedImageFold] })
    expect(ranges(state)).toHaveLength(15)

    const start = performance.now()
    for (let i = 0; i < 40; i += 1) {
      state = state.update({ changes: { from: 8, insert: '字' } }).state
    }
    const elapsed = performance.now() - start
    expect(ranges(state)).toHaveLength(15)
    expect(elapsed).toBeLessThan(250)
  })
})

describe('markdown editor commands', () => {
  function runCommand(
    doc: string,
    selection: { anchor: number; head?: number },
    command: (view: EditorView) => boolean,
  ) {
    let state = EditorState.create({
      doc,
      selection: { anchor: selection.anchor, head: selection.head ?? selection.anchor },
    })
    const handled = command({
      get state() {
        return state
      },
      dispatch(spec: Parameters<EditorState['update']>[0] | Transaction) {
        state = 'state' in spec && spec.state ? spec.state : state.update(spec).state
      },
    } as unknown as EditorView)
    return { handled, state, doc: state.doc.toString() }
  }

  it('auto-increments ordered lists on Enter and removes empty list items', () => {
    const next = runCommand('  1. 第一步', { anchor: 8 }, enterInList)
    expect(next.handled).toBe(true)
    expect(next.doc).toBe('  1. 第一步\n  2. ')

    const paren = runCommand('9) 第九项', { anchor: 6 }, enterInList)
    expect(paren.doc).toBe('9) 第九项\n10) ')

    const cleared = runCommand('2. ', { anchor: 3 }, enterInList)
    expect(cleared.doc).toBe('')
  })

  it('indents and outdents list lines with Tab / Shift-Tab without hijacking prose', () => {
    const indented = runCommand('- 项目一\n- 项目二', { anchor: 2, head: 9 }, indentListItem)
    expect(indented.handled).toBe(true)
    expect(indented.doc).toBe('  - 项目一\n  - 项目二')

    const outdented = runCommand(indented.doc, { anchor: 4, head: 13 }, outdentListItem)
    expect(outdented.handled).toBe(true)
    expect(outdented.doc).toBe('- 项目一\n- 项目二')

    const prose = runCommand('普通正文', { anchor: 2 }, indentListItem)
    expect(prose.handled).toBe(false)
  })

  it('inserts Markdown links with Mod-k for selected text, URLs, and empty cursor', () => {
    const withText = runCommand('参考官网', { anchor: 2, head: 4 }, insertLink)
    expect(withText.doc).toBe('参考[官网](https://)')
    expect(withText.state.sliceDoc(withText.state.selection.main.from, withText.state.selection.main.to)).toBe(
      'https://',
    )

    const withUrl = runCommand('https://example.com', { anchor: 0, head: 19 }, insertLink)
    expect(withUrl.doc).toBe('[链接文字](https://example.com)')
    expect(withUrl.state.sliceDoc(withUrl.state.selection.main.from, withUrl.state.selection.main.to)).toBe(
      '链接文字',
    )

    const empty = runCommand('', { anchor: 0 }, insertLink)
    expect(empty.doc).toBe('[链接文字](https://)')
  })

  it('toggles and switches heading levels H1-H4 with Mod-1..Mod-4', () => {
    const h2 = runCommand('小节标题', { anchor: 4 }, (v) => toggleHeading(v, 2))
    expect(h2.doc).toBe('## 小节标题')

    const h3 = runCommand(h2.doc, { anchor: 5 }, (v) => toggleHeading(v, 3))
    expect(h3.doc).toBe('### 小节标题')

    const off = runCommand(h3.doc, { anchor: 6 }, (v) => toggleHeading(v, 3))
    expect(off.doc).toBe('小节标题')
  })
})
