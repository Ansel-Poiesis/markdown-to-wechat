import type { Draft } from '@/types'

interface DraftIndexEntry {
  name: string
  content: string
  nameLower: string
  bodyLower: string
  preview: string
}

const indexCache = new WeakMap<Draft, DraftIndexEntry>()
const DATA_IMAGE_PREFIX = 'data:image/'

function findDataImageEnd(content: string, start: number): number {
  const headerEnd = Math.min(content.length, start + 32)
  const header = content.slice(start, headerEnd).toLowerCase()
  const base64Marker = header.indexOf(';base64,')
  if (base64Marker < 0) return -1
  let end = start + base64Marker + 8
  while (end < content.length) {
    const ch = content.charCodeAt(end)
    // Stop at Markdown/URL delimiters: ), ", ', >, or whitespace outside base64 payload.
    if (ch === 41 || ch === 34 || ch === 39 || ch === 62 || ch <= 32) break
    end += 1
  }
  return end
}

/**
 * Strip embedded raster data URLs linearly without regex backtracking so Base64
 * image bytes never bloat search allocations, trigger false positives, or leak into previews.
 */
export function stripEmbeddedDataUrls(content: string, maxOutputChars = Infinity): string {
  if (!content) return ''
  let out = ''
  let cursor = 0
  let lowerSearch: string | null = null

  while (cursor < content.length && out.length < maxOutputChars) {
    let idx = content.indexOf(DATA_IMAGE_PREFIX, cursor)
    if (idx === -1 && /[A-Z]/.test(content.slice(cursor, cursor + 16))) {
      lowerSearch ??= content.toLowerCase()
      idx = lowerSearch.indexOf(DATA_IMAGE_PREFIX, cursor)
    }
    if (idx === -1) {
      const remaining = maxOutputChars - out.length
      out += content.slice(cursor, cursor + remaining)
      break
    }
    const end = findDataImageEnd(content, idx)
    if (end === -1) {
      const next = idx + DATA_IMAGE_PREFIX.length
      out += content.slice(cursor, Math.min(next, cursor + (maxOutputChars - out.length)))
      cursor = next
      continue
    }
    if (idx > cursor) {
      const slice = content.slice(cursor, Math.min(idx, cursor + (maxOutputChars - out.length)))
      out += slice
    }
    cursor = end
  }
  return out
}

function buildPreview(content: string): string {
  const snippet = stripEmbeddedDataUrls(content, 512)
  const text = snippet
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#*`~[\]()]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > 60 ? `${text.slice(0, 60)}...` : text || '（空白草稿）'
}

function getEntry(draft: Draft): DraftIndexEntry {
  const cached = indexCache.get(draft)
  if (cached && cached.name === draft.name && cached.content === draft.content) {
    return cached
  }
  const searchableBody = stripEmbeddedDataUrls(draft.content)
  const entry: DraftIndexEntry = {
    name: draft.name,
    content: draft.content,
    nameLower: draft.name.toLowerCase(),
    bodyLower: searchableBody.toLowerCase(),
    preview: buildPreview(draft.content),
  }
  indexCache.set(draft, entry)
  return entry
}

export function filterDrafts(drafts: readonly Draft[], rawQuery: string): Draft[] {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return [...drafts]
  const matched: Draft[] = []
  for (const draft of drafts) {
    const entry = getEntry(draft)
    if (entry.nameLower.includes(query) || entry.bodyLower.includes(query)) {
      matched.push(draft)
    }
  }
  return matched
}

export function getDraftPreview(draft: Draft): string {
  return getEntry(draft).preview
}
