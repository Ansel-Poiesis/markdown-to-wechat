import type { ThemeBase } from '@/types'
import { FONT_FAMILIES } from './typography'

export const song =
  "'Songti SC', 'Noto Serif SC', 'Source Han Serif SC', 'Noto Serif CJK SC', 'STSong', 'STZhongsong', serif"
export const hei =
  "'PingFang SC', 'Noto Sans SC', 'Source Han Sans SC', 'Microsoft YaHei', sans-serif"

export function isReadingPage(key?: string) {
  return key === 'shuye' || key === 'duizhao'
}

export function usesPhotoGroups(key?: string) {
  return key === 'renwen' || isReadingPage(key)
}

// Only the new styles opt in. Existing saved themes and custom stacks remain intact.
export function readingFont(theme: ThemeBase) {
  if (!isReadingPage(theme.designKey)) return theme.fontFamily
  if (theme.fontFamily === FONT_FAMILIES.serif.css) return song
  if (theme.fontFamily === FONT_FAMILIES.sans.css) return hei
  return theme.fontFamily
}

// Compact lines remain separate paragraphs. Only a deliberately isolated bold
// line becomes a display sentence. Ordinary inline emphasis stays at text size.
export function readingLine(theme: ThemeBase, text: string, compact: boolean, pause: boolean) {
  const book = theme.designKey === 'shuye'
  const size = theme.fontSize || 16
  const edge = theme.pageMargin ?? 14
  const gap = Math.round(size * (theme.paragraphSpacing ?? 1))
  const display = text.length > 4 && text.length <= 46 && /^\*\*[^*]+\*\*$/.test(text)
  const after = compact ? Math.round(gap * 0.21) : gap
  const before = pause ? Math.round(gap * 2) : 0
  return {
    margin: `${before}px ${edge}px ${after}px`,
    fontFamily: readingFont(theme),
    fontSize: `${size + (display ? 2 : 0)}px`,
    fontWeight: display ? '600' : '400',
    lineHeight: display ? '1.75' : String(theme.lineHeight ?? 2),
    letterSpacing: display ? (book ? '1.2px' : '0.8px') : theme.letterSpacing,
    ...(display ? { textIndent: '0' } : {}),
    textWrap: 'pretty',
  }
}

export function readingQuote(theme: ThemeBase) {
  const book = theme.designKey === 'shuye'
  const size = theme.fontSize || 16
  const edge = theme.pageMargin ?? 14
  return {
    fontFamily: book ? hei : song,
    fontSize: `${Math.max(14, size + (book ? -2 : 1))}px`,
    textWrap: 'pretty',
    color: theme.quoteAccent || theme.muted,
    margin: `${book ? 12 : 10}px ${edge}px ${book ? 22 : 26}px ${edge + (book ? 17 : 16)}px`,
    lineHeight: book ? '2' : '1.9',
    fontWeight: '400',
    letterSpacing: book ? '0.8px' : '1px',
  }
}

// Keep a short, complete Chinese ending together. Wrapping the last few characters,
// rather than balancing every line, leaves the rest of a prose paragraph free to flow.
const segmenter = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('zh-CN', { granularity: 'word' })
  : undefined

export function keepEnding(html: string): string {
  // Touch only a plain text suffix. Never split markup, a URL or an entity.
  const tail = /([\u3400-\u9fff]{3,14})([。！？：；，…—”’」』]{1,3})$/u.exec(html.slice(-20))
  if (!tail || !segmenter) return html
  const words = tail[1]!
  const stop = tail[2]!
  let kept = ''
  for (const word of Array.from(segmenter.segment(words)).reverse()) {
    if (word.segment.length + kept.length > 7) break
    kept = word.segment + kept
    if (kept.length >= 5) break
  }
  if (kept.length < 3) return html
  const n = html.length - stop.length - kept.length
  return html.slice(0, n) + '<span style="display:inline-block;max-width:100%;vertical-align:baseline;white-space:normal">' + kept + stop + '</span>'
}
