import { Compartment, EditorState } from '@codemirror/state'
import { history, undo } from '@codemirror/commands'
import { EditorView } from '@codemirror/view'
import { describe, expect, it } from 'vitest'
import { embeddedImageFold } from './embeddedImageFold'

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
})
