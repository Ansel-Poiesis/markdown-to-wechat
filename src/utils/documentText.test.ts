import { EditorState } from '@codemirror/state'
import { expect, it, vi } from 'vitest'
import { createDocumentTextReader } from './documentText'

it('reuses a revision on Vue echo and reads replacement and restored documents', () => {
  const read = createDocumentTextReader()
  const initial = EditorState.create({ doc: '原文' })
  const edited = initial.update({ changes: { from: 2, insert: '修改' } }).state
  const stringify = vi.spyOn(edited.doc, 'toString')
  expect(read(edited.doc)).toBe('原文修改')
  expect(read(edited.update({ selection: { anchor: 1 } }).state.doc)).toBe('原文修改')
  expect(stringify).toHaveBeenCalledTimes(1)
  const replaced = edited.update({ changes: { from: 0, to: edited.doc.length, insert: '其他稿件' } })
  expect(read(replaced.state.doc)).toBe('其他稿件')
  expect(read(initial.doc)).toBe('原文')
})
