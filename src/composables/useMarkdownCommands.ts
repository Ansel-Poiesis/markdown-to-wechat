/**
 * CodeMirror 6 keymap for smart markdown editing:
 * - List continuation (-, *, +, 1. auto-increment, task lists) on Enter
 * - Blockquote continuation (>) on Enter
 * - Tab / Shift-Tab list indentation
 * - Mod-k link insertion
 * - Mod-1..Mod-4 heading toggles
 */
import { keymap } from '@codemirror/view'
import type { EditorView } from '@codemirror/view'
import { Prec, type ChangeSpec } from '@codemirror/state'

// Match list prefix: optional indentation + marker (-, *, +, 1., 1)) + trailing spaces
const LIST_RE = /^(\s*)(?:([-*+])|(\d+)([.)]))(\s+)/
// Match task list prefix specifically
const TASK_RE = /^(\s*)([-*+])\s+\[([ xX])]\s*/
const HEADING_RE = /^(\s{0,3})(#{1,6})\s+/
const URL_ONLY_RE = /^https?:\/\/\S+$/i

function isTaskItem(text: string): boolean {
  return TASK_RE.test(text)
}

/**
 * Continue list on Enter:
 * - Non-empty item → new line with same marker (ordered list increments, task: unchecked)
 * - Empty item (only marker) → remove marker
 */
export function enterInList(view: EditorView): boolean {
  const { state } = view
  const { from, to } = state.selection.main
  const line = state.doc.lineAt(from)
  const text = line.text

  // Only handle single-line selection inside a list item after the prefix
  if (to > line.to) return false
  const match = text.match(LIST_RE)
  if (!match) return false

  const prefixEnd = line.from + match[0].length
  if (from < prefixEnd) return false

  const contentAfterPrefix = text.slice(match[0].length)

  if (contentAfterPrefix.trim() === '') {
    // Empty list item → delete the whole prefix on this line
    view.dispatch({
      changes: { from: line.from, to: line.to },
      selection: { anchor: line.from },
    })
  } else {
    let newPrefix = match[0]
    if (isTaskItem(text)) {
      const taskMatch = text.match(TASK_RE)
      if (taskMatch) {
        newPrefix = `${taskMatch[1]}${taskMatch[2]} [ ] `
      }
    } else if (match[3] && match[4]) {
      const nextIndex = Number.parseInt(match[3], 10) + 1
      newPrefix = `${match[1]}${nextIndex}${match[4]}${match[5]}`
    }
    view.dispatch({
      changes: { from, to, insert: `\n${newPrefix}` },
      selection: { anchor: from + 1 + newPrefix.length },
    })
  }
  return true
}

/**
 * Continue blockquote on Enter:
 * - Non-empty quote → new line with same prefix
 * - Empty quote (only ">") → remove prefix
 */
export function enterInBlockquote(view: EditorView): boolean {
  const { state } = view
  const { from, to } = state.selection.main
  const line = state.doc.lineAt(from)
  const text = line.text

  if (to > line.to) return false
  // Match: optional whitespace + one or more ">" + optional trailing space
  const match = text.match(/^(\s*(?:>\s*)+)/)
  if (!match) return false

  const prefixEnd = line.from + match[0].length
  if (from < prefixEnd) return false

  const contentAfterPrefix = text.slice(match[0].length)

  if (contentAfterPrefix.trim() === '') {
    view.dispatch({
      changes: { from: line.from, to: line.to },
      selection: { anchor: line.from },
    })
  } else {
    const prefix = match[0]
    view.dispatch({
      changes: { from, to, insert: `\n${prefix}` },
      selection: { anchor: from + 1 + prefix.length },
    })
  }
  return true
}

/**
 * Combined Enter handler: try list first, then blockquote
 */
function enterHandler(view: EditorView): boolean {
  return enterInList(view) || enterInBlockquote(view)
}

function getSelectedListLines(view: EditorView) {
  const { state } = view
  const { from, to } = state.selection.main
  const startLine = state.doc.lineAt(from).number
  const endLine = state.doc.lineAt(to).number
  const lines = []
  let hasList = false
  for (let ln = startLine; ln <= endLine; ln += 1) {
    const line = state.doc.line(ln)
    if (LIST_RE.test(line.text)) {
      hasList = true
      lines.push(line)
    } else if (line.text.trim() !== '') {
      // Do not hijack Tab when non-list prose is selected.
      return null
    }
  }
  return hasList ? lines : null
}

export function indentListItem(view: EditorView): boolean {
  const lines = getSelectedListLines(view)
  if (!lines) return false
  const changes: ChangeSpec[] = lines.map((line) => ({
    from: line.from,
    to: line.from,
    insert: '  ',
  }))
  const { anchor, head } = view.state.selection.main
  const deltaBefore = (pos: number) =>
    lines.reduce((acc, line) => (line.from <= pos ? acc + 2 : acc), 0)
  view.dispatch({
    changes,
    selection: {
      anchor: anchor + deltaBefore(anchor),
      head: head + deltaBefore(head),
    },
  })
  return true
}

export function outdentListItem(view: EditorView): boolean {
  const lines = getSelectedListLines(view)
  if (!lines) return false
  const removals: Array<{ from: number; count: number }> = []
  for (const line of lines) {
    if (line.text.startsWith('  ')) {
      removals.push({ from: line.from, count: 2 })
    } else if (line.text.startsWith('\t') || line.text.startsWith(' ')) {
      removals.push({ from: line.from, count: 1 })
    }
  }
  if (!removals.length) return true
  const changes: ChangeSpec[] = removals.map((item) => ({
    from: item.from,
    to: item.from + item.count,
  }))
  const adjustPos = (pos: number) => {
    let delta = 0
    for (const item of removals) {
      if (pos >= item.from + item.count) {
        delta += item.count
      } else if (pos > item.from) {
        delta += pos - item.from
      }
    }
    return pos - delta
  }
  const { anchor, head } = view.state.selection.main
  view.dispatch({
    changes,
    selection: {
      anchor: adjustPos(anchor),
      head: adjustPos(head),
    },
  })
  return true
}

export function insertLink(view: EditorView): boolean {
  const { state } = view
  const { from, to } = state.selection.main
  const selected = state.sliceDoc(from, to)
  const trimmed = selected.trim()

  if (trimmed && URL_ONLY_RE.test(trimmed)) {
    const placeholder = '链接文字'
    const insert = `[${placeholder}](${trimmed})`
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: from + 1, head: from + 1 + placeholder.length },
    })
    return true
  }

  if (selected) {
    const urlPlaceholder = 'https://'
    const insert = `[${selected}](${urlPlaceholder})`
    const urlStart = from + selected.length + 3
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: urlStart, head: urlStart + urlPlaceholder.length },
    })
    return true
  }

  const labelPlaceholder = '链接文字'
  const insert = `[${labelPlaceholder}](https://)`
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + 1, head: from + 1 + labelPlaceholder.length },
  })
  return true
}

export function toggleHeading(view: EditorView, level: 1 | 2 | 3 | 4): boolean {
  const { state } = view
  const { head } = state.selection.main
  const line = state.doc.lineAt(head)
  const match = line.text.match(HEADING_RE)
  const prefix = `${'#'.repeat(level)} `

  if (match) {
    const indentLen = match[1]!.length
    const prefixFrom = line.from + indentLen
    const prefixTo = line.from + match[0].length
    const removeOnly = match[2]!.length === level
    const insert = removeOnly ? '' : prefix
    const delta = insert.length - (prefixTo - prefixFrom)
    const nextHead = head <= prefixFrom ? head : Math.max(prefixFrom + insert.length, head + delta)
    view.dispatch({
      changes: { from: prefixFrom, to: prefixTo, insert },
      selection: { anchor: nextHead },
    })
    return true
  }

  view.dispatch({
    changes: { from: line.from, to: line.from, insert: prefix },
    selection: { anchor: head + prefix.length },
  })
  return true
}

/**
 * High-priority keymap for markdown editing.
 * Uses Prec.high so it runs before standardKeymap's Enter handling.
 */
export function markdownCommandsKeymap() {
  return Prec.high(
    keymap.of([
      { key: 'Enter', run: enterHandler },
      { key: 'Tab', run: indentListItem },
      { key: 'Shift-Tab', run: outdentListItem },
      { key: 'Mod-k', run: insertLink },
      { key: 'Mod-1', run: (v) => toggleHeading(v, 1) },
      { key: 'Mod-2', run: (v) => toggleHeading(v, 2) },
      { key: 'Mod-3', run: (v) => toggleHeading(v, 3) },
      { key: 'Mod-4', run: (v) => toggleHeading(v, 4) },
    ]),
  )
}
