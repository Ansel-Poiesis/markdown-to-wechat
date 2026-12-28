import { describe, expect, it } from 'vitest'
import { EditorState } from '@codemirror/state'
import { history, undo, isolateHistory } from '@codemirror/commands'
import { inspectImagePlacement, placeImage, type ImageAction } from './imagePlacement'
import { renderWechatMarkdown } from '@/services/wechatRenderer'

const a = '![五指](配图/手.png "插画 / 先生")'
const b = '![窗](https://example.org/b.png "")'
const c = '![猫](data:image/png;base64,AAAA "")'
function apply(doc: string, line: number, action: ImageAction) {
  const result = placeImage(doc, line, action)!
  const state = EditorState.create({ doc, extensions: [history()] })
  const edited = state.update({ ...result, annotations: isolateHistory.of('full') }).state
  expect(edited.doc.lineAt(edited.selection.main.head).text.trim().startsWith('![')).toBe(true)
  expect(undo({ state: edited, dispatch: (t) => expect(t.state.doc.toString()).toBe(doc) })).toBe(
    true,
  )
  return edited.doc.toString()
}
describe('人文图位', () => {
  it('keeps the exact paragraph, whitespace and caption when a triptych travels both ways', () => {
    const group = [a, b, c].join('\n')
    const text = '一段\n换行'
    const original = text + '\n \n' + group + '\n\n> 回答\n> 第二句\n'
    const moved = apply(original, 4, 'earlier')
    expect(moved).toBe(group + '\n \n' + text + '\n\n> 回答\n> 第二句\n')
    expect(apply(moved, 1, 'later')).toBe(original)
    expect(inspectImagePlacement(original.replaceAll('\n', '\r\n'))).toMatchObject([
      {
        startLine: 4,
        endLine: 6,
        alts: ['五指', '窗', '猫'],
        before: '一段 换行',
        after: '回答 第二句',
      },
    ])
  })
  it('joins and splits groups as seen by the renderer', () => {
    const singles = [a, b, c].join('\n\n')
    const group = apply(apply(singles, 1, 'join'), 1, 'join')
    expect(renderWechatMarkdown(group, { theme: 'renwen' }).html).toContain('width:50%')
    expect(apply(group, 1, 'split')).toBe(singles)
    expect(placeImage(group + '\n\n' + a, 1, 'join')).toBeUndefined()
  })
  it('does not fuse adjacent photos or surrounding text', () => {
    expect(apply([a, '第一句', b, '第二句'].join('\n'), 3, 'earlier')).toBe(
      [a, '', b, '第一句', '', '第二句'].join('\n'),
    )
  })
  it('skips fences, directives, inline and unsupported images, respecting section boundaries', () => {
    const doc = [
      '~~~md',
      a,
      '~~~',
      '::: lead',
      a,
      ':::',
      '说明 ' + a,
      '![坏](javascript:abc)',
      b,
      '## 转折',
    ].join('\n')
    expect(inspectImagePlacement(doc)).toMatchObject([
      { startLine: 9, canEarlier: false, canLater: false, canJoin: false },
    ])
    for (const action of ['earlier', 'later', 'join', 'split'] as const)
      expect(placeImage(doc, 9, action)).toBeUndefined()
  })

  it('recognizes single-quoted titles and angle-bracket URLs and reports exact line and src', () => {
    const doc = [
      '正文里有一张 ![行内图](https://example.org/inline.png) 不算独立图',
      '',
      "![图A](https://example.org/a.png '单引号标题')",
      '![图B](<https://example.org/b.png>)',
      '',
      '![图C](<https://example.org/dir/c.png> "双引号标题")',
    ].join('\n')

    const figures = inspectImagePlacement(doc)
    expect(figures).toHaveLength(2)
    expect(figures[0]).toMatchObject({
      startLine: 3,
      endLine: 4,
      line: 3,
      src: 'https://example.org/a.png',
      srcs: ['https://example.org/a.png', 'https://example.org/b.png'],
      alts: ['图A', '图B'],
      items: [
        { line: 3, alt: '图A', src: 'https://example.org/a.png' },
        { line: 4, alt: '图B', src: 'https://example.org/b.png' },
      ],
    })
    expect(figures[1]).toMatchObject({
      startLine: 6,
      endLine: 6,
      line: 6,
      src: 'https://example.org/dir/c.png',
      alts: ['图C'],
      items: [{ line: 6, alt: '图C', src: 'https://example.org/dir/c.png' }],
    })
  })
})
