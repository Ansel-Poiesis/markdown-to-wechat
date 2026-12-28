import { isReadingPage, keepEnding, readingFont, readingLine, usesPhotoGroups } from '@/config/reading'
import { codeThemes } from '@/config/themes'
import type {
  BlockAnchorKind,
  BlockLineAnchor,
  CodeTheme,
  MarkdownRenderWithMapResult,
  ThemeBase,
} from '@/types'
import { analyzeArticle, closingCodeFence, openingCodeFence } from '@/utils/articleStructure'
import {
  createThemeRenderContext,
  renderCallout,
  renderCover,
  renderDivider,
  renderEndMark,
  renderImage,
  renderPhotoGroup,
  renderList,
  renderQuote,
  renderSectionHeading,
  renderTable,
  renderToc,
  type ListRenderItem,
} from '@/utils/themeComponents'
import { leafifyHtml } from '@/utils/wechatHtml'

export interface RenderMarkdownOptions {
  linkMode?: 'footnote' | 'inline'
  leafify?: boolean
}

export const MARKDOWN_RENDER_LIMITS = {
  inputChars: 2 * 1024 * 1024,
  htmlChars: 4 * 1024 * 1024,
  inlineTokens: 10000,
  structuredTokens: 20000,
  lines: 50000,
} as const

export class MarkdownRenderLimitError extends Error {
  readonly code = 'MARKDOWN_RENDER_LIMIT'
  constructor(detail: string) {
    super(`文章超出安全渲染预算（${detail}），请拆分文章或减少格式标记后重试。原稿未被修改。`)
    this.name = 'MarkdownRenderLimitError'
  }
}

// HTML5 disallowed C0 (except TAB/LF/FF), DEL, C1, and all 66 Unicode noncharacters
// (BMP U+FDD0..U+FDEF, U+FFFE..U+FFFF and supplementary U+1FFFE..U+10FFFF).
const DISALLOWED_HTML_CHARS =
  // oxlint-disable-next-line no-control-regex -- Intentional HTML5 control/noncharacter strip.
  /[\u0001-\u0008\u000b\u000e-\u001f\u007f-\u009f\p{Noncharacter_Code_Point}]/gu

const VALID_UNDERLINE_MODES = new Set(['solid', 'dashed', 'wavy', 'double', 'marker'])
const VALID_BOLD_MODES = new Set(['default', 'color', 'marker', 'underline'])

function toWellFormedString(value: string): string {
  const fn = (value as { toWellFormed?: () => string }).toWellFormed
  if (typeof fn === 'function') return fn.call(value)
  return value.replace(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
    '\uFFFD',
  )
}

export function sanitizeHtmlText(value: string): string {
  if (!value) return ''
  return toWellFormedString(value)
    .replaceAll('\u0000', '\uFFFD')
    .replace(DISALLOWED_HTML_CHARS, '')
}

export function escapeHtml(value: string): string {
  return sanitizeHtmlText(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function styleText(style: Record<string, string | number | undefined>): string {
  return Object.entries(style)
    .filter(([, value]) => value !== undefined && value !== '')
    .map(([key, value]) => `${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}:${value}`)
    .join(';')
}

function alphaColor(color: string | undefined, alpha = '33'): string {
  const hex = color || '#b14f2a'
  if (/^#[0-9a-fA-F]{6}$/.test(hex)) {
    const r = parseInt(hex.slice(1, 3), 16)
    const g = parseInt(hex.slice(3, 5), 16)
    const b = parseInt(hex.slice(5, 7), 16)
    const opacity = Math.round((parseInt(alpha, 16) / 255) * 100) / 100
    return `rgba(${r}, ${g}, ${b}, ${opacity})`
  }
  return hex
}

function inline(
  tag: string,
  content: string,
  style: Record<string, string | number | undefined> = {},
  attrs: Record<string, string | number | undefined> = {},
): string {
  const attrText = Object.entries(attrs)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => ` ${key}="${escapeHtml(String(value))}"`)
    .join('')
  const styleAttr = Object.keys(style).length ? ` style="${escapeHtml(styleText(style))}"` : ''
  return `<${tag}${styleAttr}${attrText}>${content}</${tag}>`
}

function selfClosing(
  tag: string,
  style: Record<string, string | number | undefined> = {},
  attrs: Record<string, string | number | undefined> = {},
): string {
  const attrText = Object.entries(attrs)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => ` ${key}="${escapeHtml(String(value))}"`)
    .join('')
  const styleAttr = Object.keys(style).length ? ` style="${escapeHtml(styleText(style))}"` : ''
  return `<${tag}${styleAttr}${attrText}>`
}

export function loadImageSettings(): { width: string; radius: number; caption: boolean } {
  return { width: '100%', radius: 6, caption: true }
}

function imageHtml(
  alt: string,
  src: string,
  settings = loadImageSettings(),
  mutedColor = '#595959',
): string {
  const image = selfClosing(
    'img',
    {
      display: 'block',
      width: settings.width,
      maxWidth: '100%',
      height: 'auto',
      margin: '18px auto 8px',
      borderRadius: `${settings.radius}px`,
    },
    { src, alt },
  )
  if (!settings.caption || !alt) return image
  return inline(
    'figure',
    image +
      inline('figcaption', escapeHtml(alt), {
        margin: '0 0 18px',
        color: mutedColor,
        fontSize: '13px',
        lineHeight: '1.6',
        textAlign: 'center',
      }),
    { margin: '0 0 18px' },
  )
}

export function highlightCode(
  code: string,
  lang: string | undefined,
  codeTheme: CodeTheme,
  consumeToken?: () => void,
): string {
  code = sanitizeHtmlText(code)
  const color = codeTheme.keyword || '#7c3aed'
  const stringColor = codeTheme.string || '#0f766e'
  const commentColor = codeTheme.comment || '#59636e'
  const numberColor = codeTheme.number || '#b45309'
  const keywordSets: Record<string, string> = {
    js: 'await break case catch class const continue default delete do else export extends finally for function if import in instanceof let new return switch throw try typeof var void while yield async',
    ts: 'await break case catch class const continue default delete do else export extends finally for function if import in instanceof let new return switch throw try typeof var void while yield async interface type enum implements private public readonly',
    css: 'display position color background margin padding border grid flex width height font transform transition animation opacity z-index overflow float clear box-shadow border-radius align justify content items',
    html: 'section article div span p h1 h2 h3 img a table tr td th ul ol li header footer main nav aside figure figcaption strong em code pre blockquote',
    python:
      'and as assert break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield',
    bash: 'if then else elif fi for while do done case esac in function return exit export source alias sudo chmod chown cp mv rm mkdir cd ls cat grep sed awk echo printf touch wget curl git docker',
    json: 'true false null',
    yaml: 'true false yes no on off null',
    sql: 'select from where and or not insert into values update delete create table drop index join left right inner outer union all group by order having limit offset distinct count sum avg max min as on set alter add column primary key foreign references',
    go: 'break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var',
    rust: 'as async await break const continue crate else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while',
  }
  const aliases: Record<string, string> = {
    javascript: 'js',
    typescript: 'ts',
    py: 'python',
    sh: 'bash',
    shell: 'bash',
    yml: 'yaml',
    rs: 'rust',
    golang: 'go',
    xml: 'html',
  }
  const language = (lang || 'js').toLowerCase()
  const normalized = aliases[language] || language
  if (!keywordSets[normalized]) return escapeHtml(code)
  const keywords = new Set(keywordSets[normalized].split(' '))
  const tokenPattern = /\d+(?:\.\d+)?|[A-Za-z_$][\w$-]*/y
  const result: string[] = []
  let cursor = 0
  let plainStart = 0
  while (cursor < code.length) {
    let end = cursor
    let tokenColor = ''
    let keyword = false
    const blockEnd =
      code.startsWith('<!--', cursor) && normalized === 'html'
        ? '-->'
        : code.startsWith('/*', cursor) && !['python', 'bash', 'yaml', 'json'].includes(normalized)
          ? '*/'
          : ''
    const lineComment =
      (code.startsWith('//', cursor) && ['js', 'ts', 'go', 'rust'].includes(normalized)) ||
      (code[cursor] === '#' && ['python', 'bash', 'yaml'].includes(normalized)) ||
      (code.startsWith('--', cursor) && normalized === 'sql')
    if (blockEnd) {
      const closing = code.indexOf(blockEnd, cursor + (blockEnd === '-->' ? 4 : 2))
      end = closing < 0 ? code.length : closing + blockEnd.length
      tokenColor = commentColor
    } else if (lineComment) {
      const newline = code.indexOf('\n', cursor)
      end = newline < 0 ? code.length : newline
      tokenColor = commentColor
    } else if (/^["'`]$/.test(code[cursor]!)) {
      const quote = code[cursor]
      end = cursor + 1
      while (end < code.length) {
        if (code[end] === '\\') {
          end = Math.min(end + 2, code.length)
          continue
        }
        if (code[end] === quote) {
          end += 1
          break
        }
        if (quote !== '`' && code[end] === '\n') break
        end += 1
      }
      tokenColor = stringColor
    } else {
      tokenPattern.lastIndex = cursor
      const match = tokenPattern.exec(code)
      if (match) {
        end = cursor + match[0].length
        keyword = keywords.has(normalized === 'sql' ? match[0].toLowerCase() : match[0])
        tokenColor = /^\d/.test(match[0]) ? numberColor : keyword ? color : ''
      }
    }
    if (end === cursor) {
      cursor += 1
      continue
    }
    if (tokenColor) consumeToken?.()
    result.push(escapeHtml(code.slice(plainStart, cursor)))
    const token = code.slice(cursor, end)
    result.push(
      tokenColor
        ? token
            .split('\n')
            .map((line) =>
              inline('span', escapeHtml(line), {
                color: tokenColor,
                fontWeight: keyword ? '700' : undefined,
              }),
            )
            .join('\n')
        : escapeHtml(token),
    )
    cursor = end
    plainStart = end
  }
  return result.join('') + escapeHtml(code.slice(plainStart))
}

function hasUnsafeUrlChars(url: string): boolean {
  if (!url || url.trim() !== url || /[\\<>]/.test(url) || url.startsWith('//')) return true
  for (let i = 0; i < url.length; i += 1) {
    const code = url.charCodeAt(i)
    if (code < 32 || (code >= 127 && code <= 159)) return true
  }
  return false
}

export function safeUrl(url: string, kind: 'link' | 'image' = 'link'): string {
  if (!url) return ''
  if (/^data:/i.test(url)) {
    if (kind !== 'image') return ''
    return /^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/= \t\n\r]+$/i.test(url) ? url : ''
  }
  if (hasUnsafeUrlChars(url)) return ''
  const allowed = kind === 'image' ? ['http:', 'https:'] : ['http:', 'https:', 'mailto:']
  try {
    const parsed = new URL(url, 'https://localhost/')
    if (allowed.includes(parsed.protocol)) return url
    return ''
  } catch {
    return ''
  }
}

export function safeImageUrl(url: string): string {
  return safeUrl(url, 'image')
}

interface LinkRegistry {
  external: Array<{ label: string; href: string }>
  externalIndex: Map<string, number>
  footnoteIndex: Map<string, number>
  inlineTokens: number
  structuredTokens: number
}

function consumeRenderToken(links: LinkRegistry, inlineToken = false, count = 1): void {
  links.structuredTokens += count
  if (links.structuredTokens > MARKDOWN_RENDER_LIMITS.structuredTokens) {
    throw new MarkdownRenderLimitError('结构节点超过 20,000 个')
  }
  if (inlineToken) links.inlineTokens += count
  if (links.inlineTokens > MARKDOWN_RENDER_LIMITS.inlineTokens) {
    throw new MarkdownRenderLimitError('行内格式超过 10,000 个')
  }
}

// Match delimiters once. Repeated failed links/backticks must not rescan the tail.
function inlineDelimiters(text: string): Map<number, number> {
  const pairs = new Map<number, number>()
  const previousTick = new Map<number, number>()
  for (const tick of text.matchAll(/`+/g)) {
    const previous = previousTick.get(tick[0].length)
    if (previous !== undefined) pairs.set(previous, tick.index)
    previousTick.set(tick[0].length, tick.index)
  }
  const brackets: number[] = []
  const parentheses: number[] = []
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (char === '\\') {
      i += 1
      continue
    }
    if (char === '`' && pairs.has(i)) {
      const end = pairs.get(i)!
      let length = 1
      while (text[i + length] === '`') length += 1
      i = end + length - 1
      continue
    }
    if (char === '[') brackets.push(i)
    if (char === ']' && brackets.length) pairs.set(brackets.pop()!, i)
    if (char === '(') parentheses.push(i)
    if (char === ')' && parentheses.length) pairs.set(parentheses.pop()!, i)
  }
  return pairs
}

function unescapeMarkdown(value: string): string {
  return value.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, '$1')
}

function scanBareUrlEnd(text: string, start: number): number {
  let end = start
  while (end < text.length) {
    const ch = text[end]!
    if (
      ch <= ' ' ||
      ch === '<' ||
      ch === '>' ||
      ch === '"' ||
      ch === "'" ||
      ch === '\u0000' ||
      (ch >= '\u3000' && ch <= '\u303f') ||
      (ch >= '\u4e00' && ch <= '\u9fff') ||
      (ch >= '\uff00' && ch <= '\uffef')
    ) {
      break
    }
    end += 1
  }
  while (end > start) {
    const last = text[end - 1]!
    if ('.,;:!?*~='.includes(last)) {
      end -= 1
      continue
    }
    if (last === ')') {
      const slice = text.slice(start, end)
      const opens = (slice.match(/\(/g) || []).length
      const closes = (slice.match(/\)/g) || []).length
      if (closes > opens) {
        end -= 1
        continue
      }
    }
    if (last === ']') {
      const slice = text.slice(start, end)
      const opens = (slice.match(/\[/g) || []).length
      const closes = (slice.match(/\]/g) || []).length
      if (closes > opens) {
        end -= 1
        continue
      }
    }
    break
  }
  return end
}

type EmphasisKind = '~~' | '__' | '==' | '**' | '*'

interface EmphasisFrame {
  kind: EmphasisKind
  raw: string
  children: string[]
}

const ASCII_IDENTIFIER_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]*$/

function formatEmphasis(
  kind: EmphasisKind,
  inner: string,
  links: LinkRegistry,
  theme?: ThemeBase,
): string {
  consumeRenderToken(links, true)
  if (kind === '~~') return `<del>${inner}</del>`
  if (kind === '==') {
    return inline('mark', inner, {
      background: '#fff3b0',
      color: '#333',
      padding: '1px 4px',
      borderRadius: '3px',
    })
  }
  if (kind === '__') {
    const underlineColor = theme?.underlineColor || theme?.accent
    const rawUnderlineMode = theme?.underlineMode || 'solid'
    const underlineMode = VALID_UNDERLINE_MODES.has(rawUnderlineMode) ? rawUnderlineMode : 'solid'
    if (underlineMode === 'marker') {
      return inline('span', inner, {
        background: `linear-gradient(transparent 58%, ${alphaColor(underlineColor, '4d')} 0)`,
        padding: '0 2px',
      })
    }
    return inline('span', inner, {
      textDecoration: 'underline',
      textDecorationStyle: underlineMode,
      textDecorationColor: underlineColor,
      textUnderlineOffset: '4px',
      textDecorationThickness: '1.5px',
    })
  }
  if (kind === '**') {
    const boldColor = theme?.boldColor || theme?.accent
    const rawBoldMode = theme?.boldMode || 'default'
    const boldMode = VALID_BOLD_MODES.has(rawBoldMode) ? rawBoldMode : 'default'
    if (boldMode === 'color') {
      return inline('strong', inner, { color: boldColor })
    }
    if (boldMode === 'marker') {
      return inline('strong', inner, {
        background: `linear-gradient(transparent 56%, ${alphaColor(boldColor, '40')} 0)`,
        padding: '0 2px',
        fontWeight: '700',
      })
    }
    if (boldMode === 'underline') {
      return inline('strong', inner, {
        color: boldColor,
        borderBottom: `2px solid ${alphaColor(boldColor, '66')}`,
        fontWeight: '700',
      })
    }
    return theme?.boldColor
      ? inline('strong', inner, { color: theme.boldColor })
      : inline('strong', inner)
  }
  return `<em>${inner}</em>`
}

function parseInlineEmphasis(value: string, links: LinkRegistry, theme?: ThemeBase): string {
  if (!/[*_~=]/.test(value)) return value
  const root: string[] = []
  const stack: EmphasisFrame[] = []
  const kindIndices: Record<EmphasisKind, number[]> = {
    '~~': [],
    __: [],
    '==': [],
    '**': [],
    '*': [],
  }

  const target = () => (stack.length ? stack[stack.length - 1]!.children : root)
  const appendText = (chunk: string) => {
    if (chunk) target().push(chunk)
  }
  const topIndex = (kind: EmphasisKind): number => {
    const list = kindIndices[kind]
    return list.length ? list[list.length - 1]! : -1
  }
  const pushFrame = (kind: EmphasisKind) => {
    kindIndices[kind].push(stack.length)
    stack.push({ kind, raw: kind, children: [] })
  }
  const popFrame = (): EmphasisFrame => {
    const frame = stack.pop()!
    kindIndices[frame.kind].pop()
    return frame
  }
  const closeAt = (matchIndex: number, kind: EmphasisKind) => {
    // Unwind any unclosed inner frames as literal text so crossing delimiters
    // (e.g. ~~a __b~~ c__) never produce overlapping HTML tags.
    while (stack.length - 1 > matchIndex) {
      const unclosed = popFrame()
      appendText(unclosed.raw + unclosed.children.join(''))
    }
    const frame = popFrame()
    const inner = frame.children.join('')
    if (!inner.trim() || (kind === '__' && ASCII_IDENTIFIER_PATTERN.test(inner))) {
      appendText(frame.raw + inner + kind)
      return
    }
    appendText(formatEmphasis(kind, inner, links, theme))
  }

  let cursor = 0
  let plainStart = 0
  const flushPlain = (end: number) => {
    if (end > plainStart) appendText(value.slice(plainStart, end))
  }

  while (cursor < value.length) {
    const ch = value[cursor]!
    if (ch === '\u0000') {
      const sentinelEnd = value.indexOf('\u0000', cursor + 1)
      if (sentinelEnd > cursor) {
        cursor = sentinelEnd + 1
        continue
      }
    }

    if (
      (ch === '~' && value[cursor + 1] === '~') ||
      (ch === '=' && value[cursor + 1] === '=')
    ) {
      const kind: EmphasisKind = ch === '~' ? '~~' : '=='
      flushPlain(cursor)
      const matchIndex = topIndex(kind)
      if (matchIndex >= 0) closeAt(matchIndex, kind)
      else pushFrame(kind)
      cursor += 2
      plainStart = cursor
      continue
    }

    if (ch === '_' && value[cursor + 1] === '_') {
      const prev = cursor > 0 ? value[cursor - 1]! : ''
      const next = cursor + 2 < value.length ? value[cursor + 2]! : ''
      const canOpen = !prev || !/[\w/.:-]/.test(prev)
      const canClose = !next || !/[\w/(.=-]/.test(next)
      const matchIndex = topIndex('__')
      if (matchIndex >= 0 && canClose) {
        flushPlain(cursor)
        closeAt(matchIndex, '__')
        cursor += 2
        plainStart = cursor
        continue
      }
      if (canOpen) {
        flushPlain(cursor)
        pushFrame('__')
        cursor += 2
        plainStart = cursor
        continue
      }
      cursor += 2
      continue
    }

    if (ch === '*') {
      let run = 1
      while (value[cursor + run] === '*') run += 1
      if (run >= 3) {
        const starIdx = topIndex('*')
        const boldIdx = topIndex('**')
        const prev = cursor > 0 ? value[cursor - 1]! : ''
        const canCloseStar = starIdx >= 0 && Boolean(prev && !/\s/.test(prev))
        if (canCloseStar && starIdx > boldIdx) {
          flushPlain(cursor)
          closeAt(starIdx, '*')
          cursor += 1
          plainStart = cursor
          continue
        }
        flushPlain(cursor)
        if (boldIdx >= 0) closeAt(boldIdx, '**')
        else pushFrame('**')
        cursor += 2
        plainStart = cursor
        continue
      }
      if (run === 2) {
        flushPlain(cursor)
        const matchIndex = topIndex('**')
        if (matchIndex >= 0) closeAt(matchIndex, '**')
        else pushFrame('**')
        cursor += 2
        plainStart = cursor
        continue
      }
      const prev = cursor > 0 ? value[cursor - 1]! : ''
      const next = cursor + 1 < value.length ? value[cursor + 1]! : ''
      const canOpen = Boolean(next && !/\s/.test(next))
      const canClose = Boolean(prev && !/\s/.test(prev))
      const matchIndex = topIndex('*')
      if (matchIndex >= 0 && canClose) {
        flushPlain(cursor)
        closeAt(matchIndex, '*')
        cursor += 1
        plainStart = cursor
        continue
      }
      if (canOpen) {
        flushPlain(cursor)
        pushFrame('*')
        cursor += 1
        plainStart = cursor
        continue
      }
      cursor += 1
      continue
    }

    cursor += 1
  }

  flushPlain(value.length)
  while (stack.length) {
    const unclosed = popFrame()
    appendText(unclosed.raw + unclosed.children.join(''))
  }
  return root.join('')
}

function parseInline(
  text: string,
  links: LinkRegistry,
  theme?: ThemeBase,
  linkMode: 'footnote' | 'inline' = 'footnote',
  depth = 0,
): string {
  if (depth >= 16) return escapeHtml(text)
  // Normalize lone surrogates, NUL -> U+FFFD, and strip disallowed controls/noncharacters
  // before reserving our \u0000 sentinel.
  text = sanitizeHtmlText(text)
  const pairs = inlineDelimiters(text)
  const tokens: string[] = []
  const marker = '\u0000MD'
  const stash = (html: string) => {
    consumeRenderToken(links, true)
    return `${marker}${tokens.push(html) - 1}\u0000`
  }
  const stashLiteral = (html: string) => `${marker}${tokens.push(html) - 1}\u0000`
  const parts: string[] = []
  let cursor = 0
  let plainStart = 0
  const consume = (end: number, html: string, chargeToken = true) => {
    parts.push(
      escapeHtml(text.slice(plainStart, cursor)),
      chargeToken ? stash(html) : stashLiteral(html),
    )
    cursor = end
    plainStart = end
  }
  const supColor = theme?.muted || '#595959'
  while (cursor < text.length) {
    const char = text[cursor]
    if (char === '\\' && /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/.test(text[cursor + 1] || '')) {
      consume(cursor + 2, escapeHtml(text[cursor + 1]!))
      continue
    }
    if (char === '`') {
      let length = 1
      while (text[cursor + length] === '`') length += 1
      const end = pairs.get(cursor)
      if (end !== undefined) {
        let code = text.slice(cursor + length, end).replace(/\n/g, ' ')
        if (code.startsWith(' ') && code.endsWith(' ') && /[^ ]/.test(code))
          code = code.slice(1, -1)
        consume(
          end + length,
          inline('code', escapeHtml(code), {
            padding: '2px 5px',
            borderRadius: '4px',
            background: theme?.bgSoft || '#f0f2f4',
            color: theme?.boldColor || theme?.accent || '#332b24',
            fontFamily: 'Menlo, Monaco, Consolas, monospace',
            fontSize: '0.92em',
          }),
        )
      } else cursor += length
      continue
    }
    if (
      char === 'h' &&
      (cursor === 0 || !/[A-Za-z0-9]/.test(text[cursor - 1]!)) &&
      (text.startsWith('https://', cursor) || text.startsWith('http://', cursor))
    ) {
      let urlEnd = scanBareUrlEnd(text, cursor)
      if (
        cursor >= 2 &&
        text.slice(cursor - 2, cursor) === '__' &&
        text.slice(cursor, urlEnd).endsWith('__')
      ) {
        urlEnd -= 2
      }
      const minLen = text.startsWith('https://', cursor) ? 9 : 8
      if (urlEnd >= cursor + minLen) {
        consume(urlEnd, escapeHtml(text.slice(cursor, urlEnd)), false)
        continue
      }
    }
    const image = char === '!' && text[cursor + 1] === '['
    const start = image ? cursor + 1 : cursor
    if (image || char === '[') {
      const labelEnd = pairs.get(start)
      if (labelEnd !== undefined) {
        const rawLabel = text.slice(start + 1, labelEnd)
        const targetEnd = text[labelEnd + 1] === '(' ? pairs.get(labelEnd + 1) : undefined
        if (targetEnd !== undefined) {
          const target = text.slice(labelEnd + 2, targetEnd).trim()
          const match = /^(?:<([^<>\n]*)>|(\S+?))(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?$/.exec(
            target,
          )
          const href = match
            ? safeUrl(unescapeMarkdown(match[1] ?? match[2] ?? ''), image ? 'image' : 'link')
            : ''
          if (!href) consume(targetEnd + 1, escapeHtml(text.slice(cursor, targetEnd + 1)))
          else if (image)
            consume(
              targetEnd + 1,
              imageHtml(
                unescapeMarkdown(rawLabel),
                href,
                {
                  ...loadImageSettings(),
                  caption: false,
                },
                supColor,
              ),
            )
          else {
            const label = parseInline(rawLabel, links, theme, linkMode, depth + 1)
            if (linkMode === 'inline')
              consume(
                targetEnd + 1,
                label.includes('<a ')
                  ? '[' + label + escapeHtml(text.slice(labelEnd, targetEnd + 1))
                  : `<a href="${escapeHtml(href)}">${label}</a>`,
              )
            else {
              let index = links.externalIndex.get(href)
              if (index === undefined) {
                index = links.external.length + 1
                links.externalIndex.set(href, index)
                links.external.push({ label: unescapeMarkdown(rawLabel), href })
              }
              consume(
                targetEnd + 1,
                `${label}${inline('sup', `[${index}]`, { color: supColor, fontSize: '12px' })}`,
              )
            }
          }
          continue
        }
        if (!image && rawLabel.startsWith('^')) {
          const index = links.footnoteIndex.get(rawLabel.slice(1))
          if (index !== undefined) {
            consume(
              labelEnd + 1,
              inline('sup', `[${index}]`, { color: supColor, fontSize: '12px' }),
            )
            continue
          }
        }
      }
    }
    cursor += 1
  }
  parts.push(escapeHtml(text.slice(plainStart)))
  const value = parseInlineEmphasis(parts.join(''), links, theme)

  return value.replace(
    new RegExp(`${marker}(\\d+)\u0000`, 'g'),
    (_, index) => tokens[Number(index)] || '',
  )
}

function isTableStart(lines: string[], index: number): boolean {
  const line = lines[index] ?? ''
  const separatorLine = lines[index + 1] ?? ''
  return (
    index + 1 < lines.length &&
    /\|/.test(line) &&
    (/\|/.test(separatorLine) || /^:?-{3,}:?$/.test(separatorLine.trim())) &&
    splitTableRow(line).length === splitTableRow(separatorLine).length &&
    splitTableRow(separatorLine).every((cell) => /^:?-{1,}:?$/.test(cell))
  )
}

function splitTableRow(line: string): string[] {
  const value = line.trim().replace(/^\|/, '')
  const pairs = inlineDelimiters(value)
  const cells: string[] = []
  let start = 0
  for (let i = 0; i < value.length; i += 1) {
    if (value[i] === '\\') {
      i += 1
      continue
    }
    if (value[i] === '`' && pairs.has(i)) {
      let length = 1
      while (value[i + length] === '`') length += 1
      i = pairs.get(i)! + length - 1
      continue
    }
    if (value[i] === '|') {
      cells.push(value.slice(start, i).trim())
      start = i + 1
    }
  }
  if (start < value.length || !cells.length) cells.push(value.slice(start).trim())
  return cells
}

function parseTableAlignments(separatorLine: string): string[] {
  return splitTableRow(separatorLine).map((cell) => {
    const c = cell.trim()
    if (c.startsWith(':') && c.endsWith(':')) return 'center'
    if (c.endsWith(':')) return 'right'
    return 'left'
  })
}

function paragraphStyle(theme: ThemeBase): Record<string, string | number> {
  const spacing = theme.paragraphSpacing ?? 1
  const marginBottom = Math.round(16 * spacing)
  const indent = typeof theme.textIndent === 'number' ? theme.textIndent : theme.textIndent ? 2 : 0
  const edge = theme.pageMargin ?? 14
  const style: Record<string, string | number> = {
    margin: usesPhotoGroups(theme.designKey) ? `0 ${edge}px ${marginBottom}px` : `0 0 ${marginBottom}px`,
    color: theme.color,
    fontSize: `${theme.fontSize || 16}px`,
    lineHeight: themeLineHeight(theme, 1.85),
  }
  if (indent > 0) {
    style.textIndent = `${indent}em`
  }
  if (theme.textJustify) {
    style.textAlign = 'justify'
  }
  if (theme.letterSpacing) {
    style.letterSpacing = theme.letterSpacing
  }
  return style
}

function themeLineHeight(theme: ThemeBase, fallback = 1.85): string {
  return String(theme.lineHeight || fallback)
}

interface ListNodeItem {
  text: string
  childrenHtml: string
  marker?: string
  mutedMarker?: boolean
}

interface ListNode {
  type: string
  indent: number
  start: number
  startLine: number
  endLine: number
  items: ListNodeItem[]
}

export function renderMarkdownWithMap(
  markdown: string,
  theme: ThemeBase,
  codeTheme: CodeTheme = codeThemes.paper!,
  options: RenderMarkdownOptions = {},
): MarkdownRenderWithMapResult {
  if (markdown.length > MARKDOWN_RENDER_LIMITS.inputChars) {
    throw new MarkdownRenderLimitError('原稿超过 2 Mi 个字符')
  }
  const linkMode = options.linkMode ?? 'footnote'
  const leafify = options.leafify ?? true
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  if (lines.length > MARKDOWN_RENDER_LIMITS.lines)
    throw new MarkdownRenderLimitError('原稿超过 50,000 行')
  const article = analyzeArticle(markdown)
  const renderContext = createThemeRenderContext(theme, article)
  const links: LinkRegistry = {
    external: [],
    externalIndex: new Map(),
    footnoteIndex: new Map(),
    inlineTokens: 0,
    structuredTokens: 0,
  }
  const footnotes: Array<{ id: string; content: string }> = []
  let firstFootnoteLine = 0
  let lastFootnoteLine = 0
  let html = ''
  const anchors: BlockLineAnchor[] = []
  let blockIndex = 0
  const pushBlock = (
    fragment: string,
    startLine: number,
    endLine: number,
    kind: BlockAnchorKind,
  ) => {
    if (!fragment) return
    html += fragment
    anchors.push({ blockIndex, startLine, endLine, kind })
    blockIndex += 1
  }

  const paragraph: Array<{ text: string; line: number }> = []
  const humanist = usesPhotoGroups(theme.designKey)
  const reading = isReadingPage(theme.designKey)
  const edge = theme.pageMargin ?? 14
  let pause = false
  let nextQuote = false
  const photoLine =
    /^!\[([^\]]*)\]\(\s*(?:<([^<>\r\n]+)>|([^)\s]+))(?:\s+(?:"([^"]*)"|'([^']*)'))?\s*\)$/
  const photos: Array<{ image: string; caption: string; line: number }> = []
  const flushPhotos = () => {
    if (!photos.length) return
    // Only explicit two- and three-line runs form groups. A long sequence
    // of standalone figures must not be split into arbitrary triptychs.
    if (photos.length <= 3) {
      pushBlock(
        renderPhotoGroup(photos, renderContext),
        photos[0]!.line,
        photos[photos.length - 1]!.line,
        'image',
      )
    } else {
      for (const photo of photos) {
        pushBlock(renderPhotoGroup([photo], renderContext), photo.line, photo.line, 'image')
      }
    }
    photos.length = 0
  }
  let fence: ReturnType<typeof openingCodeFence>
  let codeLang = ''
  let codeStartLine = 1
  const codeBuffer: string[] = []
  const listStack: ListNode[] = []
  let sectionIndex = 0
  let coverRendered = false

  // Pre-scan: collect footnote definitions
  const footnoteDefPattern = /^\[\^([^\]]+)\]:\s+(.+)$/
  const footnoteDefLines = new Set<number>()
  let scanFence: ReturnType<typeof openingCodeFence>
  let scanDirective = false
  for (let i = 0; i < lines.length; i++) {
    const sourceLine = lines[i] ?? ''
    if (scanFence) {
      if (closingCodeFence(sourceLine, scanFence)) scanFence = undefined
      continue
    }
    if (scanDirective) {
      if (sourceLine.trim() === ':::') scanDirective = false
      continue
    }
    scanFence = openingCodeFence(sourceLine)
    if (scanFence) continue
    if (/^:::\s*(lead|note|signature)(?:\s+.+)?$/.test(sourceLine.trim())) {
      scanDirective = true
      continue
    }
    const m = sourceLine.trim().match(footnoteDefPattern)
    const id = m?.[1]
    const content = m?.[2]
    if (id && content) {
      consumeRenderToken(links)
      footnoteDefLines.add(i)
      const lineNum = i + 1
      if (!firstFootnoteLine) firstFootnoteLine = lineNum
      lastFootnoteLine = lineNum
      if (!links.footnoteIndex.has(id)) {
        footnotes.push({ id, content })
        links.footnoteIndex.set(id, footnotes.length)
      }
    }
  }

  const flushParagraph = () => {
    if (!paragraph.length) return
    if (reading) {
      // One return keeps lines together, an empty line ends the group.
      // A second empty line marks a change of scene.
      paragraph.forEach((entry, n) => {
        consumeRenderToken(links)
        const role = readingLine(
          theme,
          entry.text,
          n + 1 < paragraph.length || nextQuote,
          n === 0 && pause,
        )
        pushBlock(
          inline('p', keepEnding(parseInline(entry.text, links, theme, linkMode)), {
            ...paragraphStyle(theme),
            ...role,
          }),
          entry.line,
          entry.line,
          'paragraph',
        )
      })
    } else {
      consumeRenderToken(links)
      pushBlock(
        inline(
          'p',
          parseInline(
            paragraph.map((entry) => entry.text).join(' '),
            links,
            theme,
            linkMode,
          ),
          paragraphStyle(theme),
        ),
        paragraph[0]!.line,
        paragraph[paragraph.length - 1]!.line,
        'paragraph',
      )
    }
    paragraph.length = 0
  }

  function getListIndent(line: string): number {
    const m = line.match(/^(\s*)/)
    return m?.[1]?.length ?? 0
  }

  function renderListNode(list: ListNode, nested = false): string {
    const items: ListRenderItem[] = list.items.map((item) => {
      const content = item.text + (item.childrenHtml || '')
      return item.marker
        ? { html: content, marker: item.marker, mutedMarker: item.mutedMarker }
        : content
    })
    return renderList(items, list.type === 'ol', renderContext, list.start, nested)
  }

  function appendChildList(stack: ListNode[], list: ListNode, listHtml: string): boolean {
    const parent = stack[stack.length - 1]
    const lastItem = parent?.items[parent.items.length - 1]
    if (!parent || !lastItem) return false
    parent.endLine = Math.max(parent.endLine, list.endLine)
    lastItem.childrenHtml = (lastItem.childrenHtml || '') + listHtml
    return true
  }

  function flushListsAbove(indent: number) {
    while (listStack.length && (listStack[listStack.length - 1]?.indent ?? -1) > indent) {
      const list = listStack.pop()!
      const isNested = listStack.length > 0
      const listHtml = renderListNode(list, isNested)
      if (isNested && appendChildList(listStack, list, listHtml)) continue
      pushBlock(listHtml, list.startLine, list.endLine, 'list')
    }
  }

  function flushAllLists() {
    flushListsAbove(-1)
  }

  function parseListLine(raw: string): {
    type: 'ul' | 'ol'
    indent: number
    start: number
    item: ListNodeItem
  } | null {
    const task = /^(\s*)[-*+]\s+\[([ xX])]\s+(.+)$/.exec(raw)
    const unordered = !task ? /^(\s*)[-*+]\s+(.+)$/.exec(raw) : null
    const ordered = !task && !unordered ? /^(\s*)\d{1,9}[.)]\s+(.+)$/.exec(raw) : null
    if (!task && !unordered && !ordered) return null
    consumeRenderToken(links)
    const indent = getListIndent(raw)
    const type: 'ul' | 'ol' = ordered ? 'ol' : 'ul'
    const start = ordered ? Number.parseInt(raw.trim(), 10) : 1
    if (task) {
      const checked = /x/i.test(task[2] ?? '')
      return {
        type,
        indent,
        start,
        item: {
          text: parseInline(task[3] ?? '', links, theme, linkMode),
          childrenHtml: '',
          marker: checked ? '☑' : '☐',
          mutedMarker: !checked,
        },
      }
    }
    const rawContent = unordered?.[2] ?? ordered?.[2] ?? ''
    return {
      type,
      indent,
      start,
      item: {
        text: parseInline(rawContent, links, theme, linkMode),
        childrenHtml: '',
      },
    }
  }

  const flushCode = (endLine: number) => {
    const codeText = codeBuffer.join('\n')
    const langLabel = codeLang
      ? inline('span', escapeHtml(codeLang), {
          display: 'block',
          marginBottom: '8px',
          color: codeTheme.comment,
          fontSize: '12px',
          fontFamily: 'Menlo, Monaco, Consolas, monospace',
        })
      : ''

    // Mac-style traffic lights
    const macDots =
      theme.macCodeBlock !== false
        ? inline('span', '', {
            display: 'block',
            marginBottom: '10px',
          }) +
          '<span style="display:inline-block;width:12px;height:12px;border-radius:50%;background:#ff5f57;margin-right:7px;"></span>' +
          '<span style="display:inline-block;width:12px;height:12px;border-radius:50%;background:#febc2e;margin-right:7px;"></span>' +
          '<span style="display:inline-block;width:12px;height:12px;border-radius:50%;background:#28c840;"></span>'
        : ''

    const codeLines = highlightCode(codeText, codeLang, codeTheme, () =>
      consumeRenderToken(links, true),
    ).split('\n')
    const codeBlock = codeLines
      .map((sourceLine, index) => {
        consumeRenderToken(links)
        // WeChat strips white-space:pre. Preserve every visible space in text
        // segments, including inside strings/comments, without changing tag attributes.
        const normalized = sourceLine
          .split(/(<[^>]*>)/g)
          .map((part) =>
            part.startsWith('<')
              ? part
              : part.replace(/ /g, '&#160;').replace(/\t/g, '&#160;'.repeat(4)),
          )
          .join('')
        const number = theme.codeLineNumbers
          ? inline('span', String(index + 1), {
              display: 'inline-block',
              width: '2.2em',
              marginRight: '10px',
              color: codeTheme.comment,
              textAlign: 'right',
            })
          : ''
        return inline('p', number + (normalized || '<br>'), {
          margin: '0',
          minHeight: '1.7em',
          fontFamily: "Menlo, Monaco, Consolas, 'Courier New', monospace",
          fontSize: '13px',
          lineHeight: '1.7',
          whiteSpace: 'nowrap',
        })
      })
      .join('')

    pushBlock(
      inline('section', macDots + langLabel + codeBlock, {
        margin: humanist ? `0 ${edge}px 20px` : '0 0 20px',
        padding: '14px 15px',
        borderRadius: '6px',
        border: `1px solid ${codeTheme.border}`,
        background: codeTheme.background,
        color: codeTheme.color,
        overflowX: 'auto',
      }),
      codeStartLine,
      endLine,
      'code',
    )
    codeBuffer.length = 0
    codeLang = ''
  }

  for (let i = 0; i < lines.length; i += 1) {
    if (html.length > MARKDOWN_RENDER_LIMITS.htmlChars)
      throw new MarkdownRenderLimitError('生成 HTML 超过 4 Mi 个字符')
    const raw = lines[i] ?? ''
    const line = raw.trim()
    const lineNum = i + 1

    if (humanist && !fence) {
      const photo = photoLine.exec(line)
      const rawSrc = photo ? (photo[2] ?? photo[3] ?? '').trim() : ''
      const src = rawSrc ? safeImageUrl(rawSrc) : ''
      if (photo && src) {
        flushParagraph()
        flushAllLists()
        consumeRenderToken(links)
        const alt = photo[1] ?? ''
        const title = photo[4] ?? photo[5]
        photos.push({
          image: selfClosing(
            'img',
            { display: 'block', width: '100%', maxWidth: '100%', height: 'auto', margin: '0 auto' },
            { src, alt },
          ),
          caption: escapeHtml(title ?? alt),
          line: lineNum,
        })
        continue
      }
      flushPhotos()
    }

    // Skip footnote definitions (already pre-scanned)
    if (footnoteDefLines.has(i)) continue

    if (fence) {
      if (closingCodeFence(raw, fence)) {
        flushCode(lineNum)
        fence = undefined
      } else {
        codeBuffer.push(raw)
      }
      continue
    }
    fence = openingCodeFence(raw)
    if (fence) {
      flushParagraph()
      flushAllLists()
      codeLang = fence.language
      codeStartLine = lineNum
      continue
    }

    if (!line) {
      nextQuote = reading && (lines[i + 1] ?? '').trimStart().startsWith('>')
      flushParagraph()
      nextQuote = false
      flushAllLists()
      continue
    }

    const directive = /^:::\s*(lead|note|signature)(?:\s+(.+))?$/.exec(line)
    if (directive) {
      flushParagraph()
      flushAllLists()
      const kind = directive[1] || 'note'
      const title = directive[2] || ''
      const body: string[] = []
      const startLine = lineNum
      let directiveIndex = i + 1
      while (directiveIndex < lines.length && (lines[directiveIndex] ?? '').trim() !== ':::') {
        body.push(lines[directiveIndex] ?? '')
        directiveIndex += 1
      }
      const endLine = directiveIndex < lines.length ? directiveIndex + 1 : lines.length
      i = directiveIndex
      const content = body
        .join('\n')
        .split(/\n\s*\n/)
        .filter((part) => part.trim())
        .map((part) => {
          consumeRenderToken(links)
          return inline(
            'p',
            parseInline(part.replace(/\n/g, ' '), links, theme, linkMode),
            humanist
              ? {
                  ...paragraphStyle(theme),
                  margin: '0 0 10px',
                  color: theme.muted,
                  fontSize: `${Math.max(14, (theme.fontSize || 16) - 1)}px`,
                  letterSpacing: kind === 'lead' ? '1.5px' : theme.letterSpacing,
                }
              : paragraphStyle(theme),
          )
        })
        .join('')
      pushBlock(
        renderCallout(kind, parseInline(title, links, theme, linkMode), content, renderContext),
        startLine,
        endLine,
        'callout',
      )
      continue
    }

    const imageOnly = photoLine.exec(line)
    if (imageOnly) {
      flushParagraph()
      flushAllLists()
      const alt = imageOnly[1] ?? ''
      const rawSrc = (imageOnly[2] ?? imageOnly[3] ?? '').trim()
      const safeSrc = rawSrc ? safeImageUrl(rawSrc) : ''
      if (safeSrc) {
        const title = imageOnly[4] ?? imageOnly[5]
        const image = selfClosing(
          'img',
          { display: 'block', maxWidth: '100%', height: 'auto', margin: '0 auto' },
          { src: safeSrc, alt },
        )
        pushBlock(
          renderImage(image, escapeHtml(title ?? alt), renderContext),
          lineNum,
          lineNum,
          'image',
        )
      } else {
        pushBlock(
          inline('p', escapeHtml(line), paragraphStyle(theme)),
          lineNum,
          lineNum,
          'paragraph',
        )
      }
      continue
    }

    if (isTableStart(lines, i)) {
      flushParagraph()
      flushAllLists()
      const startLine = lineNum
      const headers = splitTableRow(lines[i] ?? '')
      consumeRenderToken(links, false, headers.length)
      const alignments = parseTableAlignments(lines[i + 1] ?? '')
      i += 2
      const rows: string[][] = []
      while (i < lines.length) {
        const rowLine = lines[i] ?? ''
        if (!/\|/.test(rowLine) || !rowLine.trim()) break
        // Charge padded cells before allocating them: a wide header plus many
        // short rows can otherwise allocate H * R cells from a tiny input.
        consumeRenderToken(links, false, headers.length)
        const row = splitTableRow(rowLine)
        rows.push(headers.map((_header, index) => row[index] || ''))
        i += 1
      }
      i -= 1
      const endLine = i + 1
      const wideTable = headers.length >= 4
      const ths = headers
        .map((cell, ci) => {
          return inline('th', parseInline(cell, links, theme, linkMode), {
            padding: '9px 8px',
            border: `1px solid ${theme.border}`,
            background:
              renderContext.design.table === 'ledger'
                ? theme.color
                : renderContext.design.table === 'grid'
                  ? theme.accent
                  : theme.bgSoft,
            color:
              renderContext.design.table === 'ledger' || renderContext.design.table === 'grid'
                ? theme.canvas || '#ffffff'
                : theme.color,
            fontWeight: '700',
            fontSize: '14px',
            lineHeight: '1.5',
            textAlign: alignments[ci] || 'left',
            wordBreak: wideTable ? undefined : 'break-word',
            overflowWrap: wideTable ? undefined : 'break-word',
            whiteSpace: wideTable ? 'nowrap' : undefined,
            minWidth: wideTable ? '88px' : undefined,
          })
        })
        .join('')
      const trs = rows
        .map((row, rowIndex) =>
          inline(
            'tr',
            row
              .map((cell, ci) => {
                return inline('td', parseInline(cell, links, theme, linkMode), {
                  padding: '9px 8px',
                  border: `1px solid ${theme.border}`,
                  color: theme.color,
                  background:
                    renderContext.design.table === 'striped' && rowIndex % 2 === 1
                      ? theme.bgSoft
                      : theme.canvas,
                  fontSize: '14px',
                  lineHeight: '1.55',
                  textAlign: alignments[ci] || 'left',
                  wordBreak: 'break-word',
                  overflowWrap: 'break-word',
                  minWidth: wideTable ? '88px' : undefined,
                })
              })
              .join(''),
          ),
        )
        .join('')
      const tableHtml = inline('table', inline('thead', inline('tr', ths)) + inline('tbody', trs), {
        width: '100%',
        borderCollapse: 'collapse',
        tableLayout: wideTable ? 'auto' : 'fixed',
      })
      pushBlock(renderTable(tableHtml, renderContext), startLine, endLine, 'table')
      continue
    }

    const heading = /^(#{1,6})\s+(.+)$/.exec(line)
    if (heading) {
      consumeRenderToken(links)
      flushParagraph()
      flushAllLists()
      const level = Math.min((heading[1] ?? '').length, 4)
      const content = parseInline(heading[2] ?? '', links, theme, linkMode)
      if (level === 1) {
        pushBlock(renderCover(content, renderContext), lineNum, lineNum, 'cover')
        const tocHtml = renderToc(renderContext)
        if (tocHtml) pushBlock(tocHtml, lineNum, lineNum, 'toc')
        coverRendered = true
      } else {
        if (level === 2) sectionIndex += 1
        pushBlock(
          renderSectionHeading(content, level, sectionIndex, renderContext),
          lineNum,
          lineNum,
          'heading',
        )
      }
      continue
    }

    if (/^>\s?/.test(line)) {
      nextQuote = reading
      flushParagraph()
      nextQuote = false
      flushAllLists()
      const startLine = lineNum
      // Collect consecutive blockquote lines, support nesting
      const quoteLines: string[] = [line.replace(/^>\s?/, '')]
      let qi = i + 1
      while (qi < lines.length) {
        const quoteLine = (lines[qi] ?? '').trim()
        if (quoteLine === '>') {
          quoteLines.push('')
          qi += 1
          continue
        }
        if (!/^>\s?/.test(quoteLine)) break
        quoteLines.push(quoteLine.replace(/^>\s?/, ''))
        qi += 1
      }
      i = qi - 1
      const endLine = i + 1

      const nestedQuote = (contentLines: string[], depth: number): string => {
        const content: string[] = []
        const quoteLists: ListNode[] = []
        const flushQuoteListsAbove = (indent: number) => {
          while (quoteLists.length && (quoteLists[quoteLists.length - 1]?.indent ?? -1) > indent) {
            const list = quoteLists.pop()!
            const listHtml = renderListNode(list, true)
            if (quoteLists.length && appendChildList(quoteLists, list, listHtml)) continue
            content.push(listHtml)
          }
        }
        const flushAllQuoteLists = () => flushQuoteListsAbove(-1)

        for (let index = 0; index < contentLines.length; index += 1) {
          const quoteLine = contentLines[index] || ''
          if (/^>\s?/.test(quoteLine) && depth < 32) {
            flushAllQuoteLists()
            const nested: string[] = []
            while (index < contentLines.length && /^>\s?/.test(contentLines[index] || '')) {
              nested.push(contentLines[index]!.replace(/^>\s?/, ''))
              index += 1
            }
            index -= 1
            content.push(nestedQuote(nested, depth + 1))
          } else {
            const parsedList = parseListLine(quoteLine)
            if (parsedList) {
              const { type, indent, start, item } = parsedList
              flushQuoteListsAbove(indent)
              const top = quoteLists[quoteLists.length - 1]
              if (!top) {
                quoteLists.push({
                  type,
                  indent,
                  start,
                  startLine,
                  endLine,
                  items: [item],
                })
              } else if (top.indent === indent) {
                if (top.type === type) {
                  top.items.push(item)
                } else {
                  const list = quoteLists.pop()!
                  const listHtml = renderListNode(list, true)
                  if (!quoteLists.length || !appendChildList(quoteLists, list, listHtml)) {
                    content.push(listHtml)
                  }
                  quoteLists.push({
                    type,
                    indent,
                    start,
                    startLine,
                    endLine,
                    items: [item],
                  })
                }
              } else if (top.indent < indent) {
                quoteLists.push({
                  type,
                  indent,
                  start,
                  startLine,
                  endLine,
                  items: [item],
                })
              } else {
                flushAllQuoteLists()
                quoteLists.push({
                  type,
                  indent,
                  start,
                  startLine,
                  endLine,
                  items: [item],
                })
              }
            } else if (quoteLine.trim()) {
              flushAllQuoteLists()
              consumeRenderToken(links)
              content.push(
                inline(
                  'p',
                  reading
                    ? keepEnding(parseInline(quoteLine, links, theme, linkMode))
                    : parseInline(quoteLine, links, theme, linkMode),
                  {
                    margin: reading && index === contentLines.length - 1 ? '0' : '0 0 8px',
                  },
                ),
              )
            } else {
              flushAllQuoteLists()
            }
          }
        }
        flushAllQuoteLists()
        return renderQuote(content.join(''), renderContext)
      }
      pushBlock(nestedQuote(quoteLines, 1), startLine, endLine, 'blockquote')
      continue
    }

    if (/^(-{3,}|\*{3,})$/.test(line)) {
      flushParagraph()
      flushAllLists()
      pushBlock(renderDivider(renderContext), lineNum, lineNum, 'hr')
      continue
    }

    const parsedList = parseListLine(raw)
    if (parsedList) {
      flushParagraph()
      const { type: currentType, indent, start, item } = parsedList
      flushListsAbove(indent)

      if (!listStack.length) {
        listStack.push({
          type: currentType,
          indent,
          start,
          startLine: lineNum,
          endLine: lineNum,
          items: [item],
        })
      } else {
        const top = listStack[listStack.length - 1]
        if (!top) {
          listStack.push({
            type: currentType,
            indent,
            start,
            startLine: lineNum,
            endLine: lineNum,
            items: [item],
          })
        } else if (top.indent === indent) {
          if (top.type === currentType) {
            top.endLine = lineNum
            top.items.push(item)
          } else {
            const list = listStack.pop()!
            const isNested = listStack.length > 0
            const listHtml = renderListNode(list, isNested)
            if (!isNested || !appendChildList(listStack, list, listHtml)) {
              pushBlock(listHtml, list.startLine, list.endLine, 'list')
            }
            listStack.push({
              type: currentType,
              indent,
              start,
              startLine: lineNum,
              endLine: lineNum,
              items: [item],
            })
          }
        } else if (top.indent < indent) {
          listStack.push({
            type: currentType,
            indent,
            start,
            startLine: lineNum,
            endLine: lineNum,
            items: [item],
          })
        } else {
          flushAllLists()
          listStack.push({
            type: currentType,
            indent,
            start,
            startLine: lineNum,
            endLine: lineNum,
            items: [item],
          })
        }
      }
      continue
    }

    flushAllLists()
    if (reading && !paragraph.length) {
      pause = i >= 3 && !lines[i - 1]?.trim() && !lines[i - 2]?.trim()
    }
    paragraph.push({ text: line, line: lineNum })
  }

  flushPhotos()
  if (fence) flushCode(lines.length)
  flushParagraph()
  flushAllLists()

  // Parse notes before producing the link appendix: notes can add external references too.
  const renderedFootnotes = footnotes.map((fn) => parseInline(fn.content, links, theme, linkMode))
  if (linkMode === 'footnote' && links.external.length) {
    const linkItems = links.external
      .map((item, index) =>
        inline('p', `[${index + 1}] ${escapeHtml(item.label)}：${escapeHtml(item.href)}`, {
          margin: '0 0 7px',
          color: theme.muted,
          fontSize: '13px',
          lineHeight: '1.6',
          wordBreak: 'break-all',
        }),
      )
      .join('')
    if (linkItems) {
      pushBlock(
        inline(
          'section',
          inline('p', '参考链接', {
            margin: '0 0 9px',
            color: theme.color,
            fontSize: '14px',
            fontWeight: '700',
          }) + linkItems,
          {
            margin: humanist ? `28px ${edge}px 0` : '28px 0 0',
            padding: '12px 0 0',
            borderTop: `1px solid ${theme.border}`,
          },
        ),
        lines.length,
        lines.length,
        'footnotes',
      )
    }
  }

  // Render footnotes section
  if (footnotes.length) {
    const footnoteItems = footnotes
      .map((_fn, index) =>
        inline(
          'p',
          `${inline('span', `[${index + 1}]`, { color: theme.muted, fontSize: '12px', marginRight: '4px' })} ${renderedFootnotes[index]}`,
          {
            margin: '0 0 6px',
            color: theme.muted,
            fontSize: '13px',
            lineHeight: '1.6',
          },
        ),
      )
      .join('')
    const prevAnchor = anchors[anchors.length - 1]
    const minLine = prevAnchor ? prevAnchor.endLine : 1
    const fnStartLine = Math.max(minLine, firstFootnoteLine || lines.length)
    const fnEndLine = Math.max(fnStartLine, lastFootnoteLine || lines.length)
    pushBlock(
      inline(
        'section',
        inline('p', '注释', {
          margin: '0 0 9px',
          color: theme.color,
          fontSize: '14px',
          fontWeight: '700',
        }) + footnoteItems,
        {
          margin: humanist ? `20px ${edge}px 0` : '20px 0 0',
          padding: '12px 0 0',
          borderTop: `1px solid ${theme.border}`,
        },
      ),
      fnStartLine,
      fnEndLine,
      'footnotes',
    )
  }

  const pageMargin = Number(theme.pageMargin ?? 0)
  const hasPagePadding = Number.isFinite(pageMargin) && pageMargin > 0
  if (coverRendered || html.trim()) {
    const endMarkHtml = renderEndMark(renderContext)
    if (endMarkHtml) pushBlock(endMarkHtml, lines.length, lines.length, 'endMark')
  }

  const body = inline(
    'section',
    html || inline('p', '开始输入 Markdown，右侧会实时预览。', paragraphStyle(theme)),
    {
      color: theme.color,
      fontFamily: readingFont(theme),
      background: theme.canvas,
      padding: humanist
        ? '18px 0'
        : hasPagePadding
          ? `18px ${pageMargin}px`
          : theme.canvas
            ? '18px'
            : undefined,
      borderRadius: !humanist && theme.canvas ? '8px' : undefined,
      overflowWrap: humanist ? 'break-word' : undefined,
      wordBreak: humanist ? 'break-word' : undefined,
      letterSpacing: humanist ? theme.letterSpacing : undefined,
      fontSize: `${theme.fontSize || 16}px`,
      lineHeight: themeLineHeight(theme, 1.8),
    },
  )
  if (body.length > MARKDOWN_RENDER_LIMITS.htmlChars)
    throw new MarkdownRenderLimitError('生成 HTML 超过 4 Mi 个字符')
  return {
    html: leafify ? leafifyHtml(body) : body,
    anchors,
  }
}

export function renderMarkdown(
  markdown: string,
  theme: ThemeBase,
  codeTheme: CodeTheme = codeThemes.paper!,
  options: RenderMarkdownOptions = {},
): string {
  return renderMarkdownWithMap(markdown, theme, codeTheme, options).html
}
