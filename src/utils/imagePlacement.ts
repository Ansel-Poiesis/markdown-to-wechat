import { openingCodeFence, closingCodeFence, type CodeFence } from './articleStructure'
import { safeImageUrl } from './markdownRenderer'

type Kind = 'text' | 'quote' | 'image' | 'boundary'
type Block = { kind: Kind; start: number; end: number; alts: string[] }

export interface ImagePosition {
  startLine: number
  endLine: number
  alts: string[]
  before: string
  after: string
  canEarlier: boolean
  canLater: boolean
  canJoin: boolean
}

export type ImageAction = 'earlier' | 'later' | 'join' | 'split'

// Use the renderer's top-level image syntax. Never treat the contents of
// a code example or a callout as independent paragraphs.
function blocksOf(lines: string[]) {
  const blocks: Block[] = []
  let fence: CodeFence | undefined
  let directive = false
  for (const [i, raw] of lines.entries()) {
    const line = raw.trim()
    let kind: Kind = 'boundary'
    let alt = ''
    if (fence) {
      if (closingCodeFence(raw, fence)) fence = undefined
    } else if (directive) {
      if (line === ':::') directive = false
    } else if (!line) {
      continue
    } else {
      fence = openingCodeFence(raw)
      directive = /^:::\s*(lead|note|signature)(?:\s+.+)?$/.test(line)
      const photo = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/.exec(line)
      if (photo && safeImageUrl(photo[2]!)) {
        kind = 'image'
        alt = photo[1]!
      } else if (
        !fence &&
        !directive &&
        !line.includes('![') &&
        !line.includes('|') &&
        !/^(?:#|:::|\[\^|<|[-*+]\s|\d+[.)]\s|-{3,}$|\*{3,}$)/.test(line)
      ) {
        kind = line.startsWith('>') ? 'quote' : 'text'
      }
    }
    const last = blocks.at(-1)
    if (last && last.end === i - 1 && last.kind === kind) {
      last.end = i
      if (kind === 'image') last.alts.push(alt)
    } else {
      blocks.push({ kind, start: i, end: i, alts: kind === 'image' ? [alt] : [] })
    }
  }
  return blocks
}

const movable = (block?: Block) => block?.kind === 'text' || block?.kind === 'quote'
const joinable = (image: Block, next?: Block) =>
  next?.kind === 'image' && image.alts.length + next.alts.length <= 3

export function inspectImagePlacement(markdown: string): ImagePosition[] {
  if (!markdown.includes('![')) return []
  const lines = markdown.split(/\r?\n/)
  const blocks = blocksOf(lines)
  const context = (block?: Block) =>
    block && movable(block)
      ? lines
          .slice(block.start, block.end + 1)
          .map((line) => line.trim().replace(/^>+\s*/, ''))
          .join(' ')
      : ''
  return blocks.flatMap((block, i) => {
    if (block.kind !== 'image') return []
    const prev = blocks[i - 1],
      next = blocks[i + 1]
    return [
      {
        startLine: block.start + 1,
        endLine: block.end + 1,
        alts: block.alts,
        before: context(prev),
        after: context(next),
        canEarlier: movable(prev),
        canLater: movable(next),
        canJoin: joinable(block, next),
      },
    ]
  })
}

// Preserve the source line ending (LF in CodeMirror, CRLF in Windows files)
// and replace only the affected range so surrounding text and history stay intact.
export function placeImage(source: string, startLine: number, action: ImageAction) {
  const eol = source.includes('\r\n') ? '\r\n' : '\n'
  const lines: string[] = []
  const starts: number[] = []
  const ends: number[] = []
  let pos = 0
  while (pos <= source.length) {
    const nextLf = source.indexOf('\n', pos)
    if (nextLf === -1) {
      starts.push(pos)
      ends.push(source.length)
      lines.push(source.slice(pos))
      break
    }
    const hasCr = nextLf > pos && source.charCodeAt(nextLf - 1) === 13
    const lineEnd = hasCr ? nextLf - 1 : nextLf
    starts.push(pos)
    ends.push(lineEnd)
    lines.push(source.slice(pos, lineEnd))
    pos = nextLf + 1
  }
  const blocks = blocksOf(lines)
  const i = blocks.findIndex((b) => b.kind === 'image' && b.start + 1 === startLine)
  const photo = blocks[i]
  if (!photo) return
  const prev = blocks[i - 1],
    next = blocks[i + 1]
  const replace = (a: Block, b: Block, insert: string, offset = 0) => {
    const from = starts[a.start]!
    return {
      changes: { from, to: ends[b.end]!, insert },
      selection: { anchor: from + offset },
    }
  }
  const text = (b: Block) => lines.slice(b.start, b.end + 1).join(eol)
  if (action === 'split') {
    if (photo.alts.length < 2) return
    return replace(photo, photo, lines.slice(photo.start, photo.end + 1).join(eol + eol))
  }
  if (action === 'join') {
    if (!next || !joinable(photo, next)) return
    return replace(photo, next, text(photo) + eol + text(next))
  }
  const up = action === 'earlier'
  const paragraph = up ? prev : next
  if (!paragraph || !movable(paragraph)) return
  const a = up ? paragraph : photo
  const b = up ? photo : paragraph
  const left = blocks[i - (up ? 2 : 1)]
  const right = blocks[i + (up ? 1 : 2)]
  // A narrow gap can otherwise turn independent photos into a group or
  // fuse two paragraphs when the separating photo is moved away.
  const prefix = left?.end === a.start - 1 ? eol : ''
  const suffix = right?.start === b.end + 1 ? eol : ''
  const gap = source.slice(ends[a.end]!, starts[b.start]!)
  const first = prefix + text(b) + gap
  return replace(a, b, first + text(a) + suffix, up ? prefix.length : first.length)
}
