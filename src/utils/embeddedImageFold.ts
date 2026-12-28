import {
  RangeSetBuilder,
  StateField,
  type Range,
  type Text,
  type Transaction,
} from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import { closingCodeFence, openingCodeFence, type CodeFence } from './articleStructure'

class ImageToken extends WidgetType {
  toDOM(view: EditorView) {
    const token = view.dom.ownerDocument.createElement('span')
    token.className = 'cm-embedded-image'
    token.textContent = '内嵌图'
    return token
  }
  // Let CodeMirror handle clicks and drag selection across the token.
  ignoreEvent() {
    return false
  }
}

interface ExcludedRange {
  from: number
  to: number
  unclosed: boolean
}

const token = Decoration.replace({ widget: new ImageToken() })
const embedded =
  /^(\s*!\[[^\]]*\]\()(data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=]+)(?:\s+(?:"[^"]*"|'[^']*'))?\)\s*$/i
const DIRECTIVE_OPEN_RE = /^\s*:::\s*(lead|note|signature)(?:\s+.+)?\s*$/
const CLOSING_FENCE_CANDIDATE_RE = /^ {0,3}(?:`{3,}|~{3,})\s*$/
const INCREMENTAL_LINE_BUDGET = 200

const excludedRangesByDoc = new WeakMap<Text, ExcludedRange[]>()

function isPotentialBlockDelimiter(raw: string): boolean {
  let i = 0
  while (i < raw.length && (raw.charCodeAt(i) === 32 || raw.charCodeAt(i) === 9)) i += 1
  if (i >= raw.length) return false
  const ch = raw.charCodeAt(i)
  if (ch !== 96 && ch !== 126 && ch !== 58) return false
  return (
    Boolean(openingCodeFence(raw)) ||
    CLOSING_FENCE_CANDIDATE_RE.test(raw) ||
    raw.startsWith(':::', i)
  )
}

function matchEmbeddedImageRange(raw: string, lineFrom: number): { from: number; to: number } | null {
  if (raw.length <= 80) return null
  const match = embedded.exec(raw)
  if (!match || match[2]!.length <= 80) return null
  const from = lineFrom + match[1]!.length
  return { from, to: from + match[2]!.length }
}

function isExcludedPosition(excluded: readonly ExcludedRange[], pos: number): boolean {
  let lo = 0
  let hi = excluded.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1
    const range = excluded[mid]!
    if (pos < range.from) {
      hi = mid - 1
    } else if (pos > range.to) {
      lo = mid + 1
    } else {
      return true
    }
  }
  return false
}

// Supply replacements directly to the height map, before viewport layout.
// Iterate the existing document by line, without copying it or decoding images.
function foldImages(doc: Text): DecorationSet {
  const ranges = new RangeSetBuilder<Decoration>()
  const excluded: ExcludedRange[] = []
  let fence: CodeFence | undefined
  let directive = false
  let excludedStart = -1
  let offset = 0
  for (const raw of doc.iterLines()) {
    const lineEnd = offset + raw.length
    if (fence) {
      if (closingCodeFence(raw, fence)) {
        excluded.push({ from: excludedStart, to: lineEnd, unclosed: false })
        fence = undefined
        excludedStart = -1
      }
    } else if (directive) {
      if (raw.trim() === ':::') {
        excluded.push({ from: excludedStart, to: lineEnd, unclosed: false })
        directive = false
        excludedStart = -1
      }
    } else {
      fence = openingCodeFence(raw)
      directive = !fence && DIRECTIVE_OPEN_RE.test(raw)
      if (fence || directive) {
        excludedStart = offset
      } else {
        const hit = matchEmbeddedImageRange(raw, offset)
        if (hit) ranges.add(hit.from, hit.to, token)
      }
    }
    offset = lineEnd + 1
  }
  if (excludedStart >= 0) {
    excluded.push({ from: excludedStart, to: doc.length, unclosed: true })
  }
  excludedRangesByDoc.set(doc, excluded)
  return ranges.finish()
}

function updateFoldImages(ranges: DecorationSet, tr: Transaction): DecorationSet {
  if (!tr.docChanged) return ranges
  const prevExcluded = excludedRangesByDoc.get(tr.startState.doc)
  if (!prevExcluded) return foldImages(tr.newDoc)

  const oldDoc = tr.startState.doc
  const newDoc = tr.newDoc
  const spans: Array<[number, number]> = []
  let touchedLines = 0
  let needsFullRescan = false

  tr.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    if (needsFullRescan) return
    const oldStart = oldDoc.lineAt(fromA).number
    const oldEnd = oldDoc.lineAt(toA).number
    const newStart = newDoc.lineAt(fromB).number
    const newEnd = newDoc.lineAt(toB).number
    touchedLines += oldEnd - oldStart + 1 + (newEnd - newStart + 1)
    if (touchedLines > INCREMENTAL_LINE_BUDGET) {
      needsFullRescan = true
      return
    }
    for (let ln = oldStart; ln <= oldEnd; ln += 1) {
      if (isPotentialBlockDelimiter(oldDoc.line(ln).text)) {
        needsFullRescan = true
        return
      }
    }
    for (let ln = newStart; ln <= newEnd; ln += 1) {
      if (isPotentialBlockDelimiter(newDoc.line(ln).text)) {
        needsFullRescan = true
        return
      }
    }
    const last = spans.at(-1)
    if (last && newStart <= last[1] + 1) {
      last[1] = Math.max(last[1], newEnd)
    } else {
      spans.push([newStart, newEnd])
    }
  })

  if (needsFullRescan) return foldImages(newDoc)

  const mappedExcluded = prevExcluded.map((range) => ({
    from: tr.changes.mapPos(range.from, 1),
    to: range.unclosed ? newDoc.length : tr.changes.mapPos(range.to, -1),
    unclosed: range.unclosed,
  }))
  excludedRangesByDoc.set(newDoc, mappedExcluded)

  let next = ranges.map(tr.changes)
  for (const [startLine, endLine] of spans) {
    const spanFrom = newDoc.line(startLine).from
    const spanTo = newDoc.line(endLine).to
    const add: Range<Decoration>[] = []
    for (let ln = startLine; ln <= endLine; ln += 1) {
      const line = newDoc.line(ln)
      if (!isExcludedPosition(mappedExcluded, line.from)) {
        const hit = matchEmbeddedImageRange(line.text, line.from)
        if (hit) add.push(token.range(hit.from, hit.to))
      }
    }
    next = next.update({
      filter: () => false,
      filterFrom: spanFrom,
      filterTo: spanTo,
      add,
    })
  }
  return next
}

export const embeddedImageFold = StateField.define<DecorationSet>({
  create: (state) => foldImages(state.doc),
  update: (ranges, tr) => updateFoldImages(ranges, tr),
  provide: (field) => [
    EditorView.decorations.from(field),
    EditorView.atomicRanges.of((view) => view.state.field(field)),
  ],
})
