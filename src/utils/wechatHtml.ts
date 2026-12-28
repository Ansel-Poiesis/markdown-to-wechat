import type { WarningItem } from '@/types'
import { parseFragment, serialize, type DefaultTreeAdapterTypes, type ParserError } from 'parse5'

const COMPATIBILITY_STYLES: Array<{ pattern: RegExp; message: string }> = [
  { pattern: /float\s*:/i, message: '最终 HTML 使用了公众号不支持的 float。' },
  { pattern: /display\s*:\s*grid/i, message: '最终 HTML 使用了 display:grid。' },
  {
    pattern: /white-space\s*:\s*pre/i,
    message: '代码块使用 white-space:pre，微信中可能出现异常空白。',
  },
]

const ALLOWED_TAGS = new Set([
  'section',
  'p',
  'span',
  'strong',
  'em',
  'del',
  'mark',
  'code',
  'sup',
  'blockquote',
  'figure',
  'figcaption',
  'img',
  'br',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
])
const ALLOWED_ATTRIBUTES = new Set(['style', 'leaf', 'src', 'alt', 'colspan', 'rowspan'])
const SAFE_IMAGE_DATA_URL = /^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i
const SAFE_CSS_FUNCTIONS = new Set([
  'rgb',
  'rgba',
  'hsl',
  'hsla',
  'linear-gradient',
  'repeating-linear-gradient',
  'radial-gradient',
  'calc',
  'min',
  'max',
  'clamp',
])

export interface WechatHtmlValidation {
  valid: boolean
  issues: WarningItem[]
  leafCount: number
  /** Only this checked fragment may be mounted or exported. */
  safeHtml: string | null
}

function tokenizeGeneratedHtml(html: string): string[] {
  // A greater-than sign inside a quoted attribute is not the end of a tag.
  const tokens: string[] = []
  let start = 0
  for (let index = 0; index < html.length; index += 1) {
    if (html[index] !== '<') continue
    if (index > start) tokens.push(html.slice(start, index))
    start = index
    let quote = ''
    for (index += 1; index < html.length; index += 1) {
      const character = html[index]
      if (quote) {
        if (character === quote) quote = ''
      } else if (character === '"' || character === "'") {
        quote = character
      } else if (character === '>') {
        break
      }
    }
    tokens.push(html.slice(start, index + 1))
    start = index + 1
  }
  if (start < html.length) tokens.push(html.slice(start))
  return tokens
}

export function leafifyHtml(html: string): string {
  const tokens = tokenizeGeneratedHtml(html)
  const stack: Array<{ tag: string; leaf: boolean }> = []
  let leafDepth = 0

  return tokens
    .map((token) => {
      if (!token) return ''
      if (!token.startsWith('<')) {
        if (!token.trim() || leafDepth > 0) return token
        return `<span leaf="">${token}</span>`
      }
      if (token.startsWith('</')) {
        const tagName = token.match(/^<\/\s*([a-z0-9]+)/i)?.[1]?.toLowerCase()
        for (let index = stack.length - 1; index >= 0; index -= 1) {
          const entry = stack[index]
          if (entry?.tag !== tagName) continue
          const removed = stack.splice(index)
          leafDepth -= removed.filter((item) => item.leaf).length
          break
        }
        return token
      }
      if (/^<!|^<\?|\/>$/.test(token)) return token
      const tagName = token.match(/^<\s*([a-z0-9]+)/i)?.[1]?.toLowerCase()
      if (!tagName || ['img', 'br', 'hr', 'meta', 'link', 'input'].includes(tagName)) return token
      const isLeaf = tagName === 'span' && /\sleaf(?:\s*=|[\s>])/.test(token)
      stack.push({ tag: tagName, leaf: isLeaf })
      if (isLeaf) leafDepth += 1
      return token
    })
    .join('')
}

export function validateWechatHtml(
  html: string,
  profile: 'wechat' | 'generic' = 'wechat',
): WechatHtmlValidation {
  const issues: WarningItem[] = []
  let parseError: ParserError['code'] | undefined
  let fragment: DefaultTreeAdapterTypes.DocumentFragment
  try {
    fragment = parseFragment(html, {
      onParseError: (error) => {
        parseError ??= error.code
      },
    })
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
    return {
      valid: false,
      issues: [
        {
          level: 'danger',
          type: 'htmlSafety',
          text: '最终 HTML 含有非法字符或嵌套过深，无法安全解析。',
        },
      ],
      leafCount: 0,
      safeHtml: null,
    }
  }
  if (parseError) {
    issues.push({
      level: 'danger',
      text: `最终 HTML 结构异常（${parseError}），请勿复制。`,
      type: 'htmlSafety',
    })
  }
  // Fragment parsing may ignore these document-level tokens before tree inspection.
  const documentTag = /<\/?(?:html|head|body|frameset|frame)(?=[\s/>])/i
  if (
    documentTag.test(html) &&
    tokenizeGeneratedHtml(html).some((token) => token.search(documentTag) === 0)
  ) {
    issues.push({ level: 'danger', type: 'htmlSafety', text: '文章片段中含有文档级标签。' })
  }
  const structure = inspectTree(fragment, profile)
  issues.push(...structure.issues)
  const leafCount = structure.leafCount
  if (profile === 'wechat' && structure.unwrappedCjkCount > 0 && leafCount === 0) {
    issues.push({
      level: 'danger',
      text: '最终 HTML 没有 span leaf 包裹，粘贴后样式可能大面积丢失。',
      type: 'htmlCompatibility',
    })
  }
  const unwrappedCount = structure.unwrappedCjkCount
  if (profile === 'wechat' && unwrappedCount > 0) {
    issues.push({
      level: 'danger',
      text: `最终 HTML 有 ${unwrappedCount} 处中文文字未使用 span leaf 包裹。`,
      type: 'htmlCompatibility',
    })
  }
  let safeHtml: string | null = null
  if (!issues.some((issue) => issue.type === 'htmlSafety')) {
    // Emit the inspected tree. A fragment parser can discard document-level
    // tokens that a standalone download would otherwise interpret differently.
    try {
      safeHtml = serialize(fragment)
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
      issues.push({
        level: 'danger',
        type: 'htmlSafety',
        text: '最终 HTML 嵌套过深，无法安全输出。',
      })
    }
  }
  return { valid: !issues.some((issue) => issue.level === 'danger'), issues, leafCount, safeHtml }
}

function inspectTree(
  fragment: DefaultTreeAdapterTypes.DocumentFragment,
  profile: 'wechat' | 'generic',
): {
  issues: WarningItem[]
  leafCount: number
  unwrappedCjkCount: number
} {
  const issues: WarningItem[] = []
  const invalidTags = new Set<string>()
  const invalidAttributes = new Set<string>()
  const invalidAttributeValues = new Set<string>()
  const compatibilityMessages = new Set<string>()
  let hasComments = false
  let leafCount = 0
  let unwrappedCjkCount = 0

  const pending: Array<{ node: DefaultTreeAdapterTypes.Node; insideLeaf: boolean }> =
    fragment.childNodes.map((node) => ({ node, insideLeaf: false }))
  while (pending.length > 0) {
    const entry = pending.pop()!
    const { node, insideLeaf } = entry
    if (node.nodeName === '#comment') {
      hasComments = true
      continue
    }
    if (node.nodeName === '#text') {
      if (!insideLeaf && /[一-鿿]/.test((node as DefaultTreeAdapterTypes.TextNode).value)) {
        unwrappedCjkCount += 1
      }
      continue
    }

    let nextInsideLeaf = insideLeaf
    if ('tagName' in node) {
      const element = node as DefaultTreeAdapterTypes.Element
      const genericLink = profile === 'generic' && element.tagName === 'a'
      if (!ALLOWED_TAGS.has(element.tagName) && !genericLink) invalidTags.add(element.tagName)
      const isLeaf =
        element.tagName === 'span' && element.attrs.some((attr) => attr.name === 'leaf')
      if (isLeaf) leafCount += 1
      nextInsideLeaf ||= isLeaf
      for (const attr of element.attrs) {
        if (genericLink && attr.name === 'href') {
          if (!isSafeLink(attr.value)) invalidAttributeValues.add('a[href]')
          continue
        }
        if (attr.name.startsWith('on') || !ALLOWED_ATTRIBUTES.has(attr.name)) {
          invalidAttributes.add(attr.name)
          continue
        }
        if (element.tagName === 'img' && attr.name === 'src' && isRelativeReference(attr.value)) {
          if (profile === 'wechat')
            compatibilityMessages.add('最终 HTML 的 img[src] 使用相对路径，粘贴后请检查图片。')
        } else if (!isAllowedAttributeValue(element.tagName, attr.name, attr.value)) {
          invalidAttributeValues.add(`${element.tagName}[${attr.name}]`)
        } else if (profile === 'wechat' && attr.name === 'style') {
          for (const rule of COMPATIBILITY_STYLES) {
            if (rule.pattern.test(attr.value)) compatibilityMessages.add(rule.message)
          }
        }
      }
    }

    if ('childNodes' in node) {
      for (const child of node.childNodes) pending.push({ node: child, insideLeaf: nextInsideLeaf })
    }
  }
  if (hasComments) {
    issues.push({
      level: 'danger',
      text: '最终 HTML 含有不允许的 HTML 注释。',
      type: 'htmlSafety',
    })
  }
  if (invalidTags.size > 0) {
    issues.push({
      level: 'danger',
      text: `最终 HTML 含有不允许的标签：${[...invalidTags].join('、')}。`,
      type: 'htmlSafety',
    })
  }
  if (invalidAttributes.size > 0) {
    issues.push({
      level: 'danger',
      text: `最终 HTML 含有不允许的属性：${[...invalidAttributes].join('、')}。`,
      type: 'htmlSafety',
    })
  }
  if (invalidAttributeValues.size > 0) {
    issues.push({
      level: 'danger',
      text: `最终 HTML 含有不安全的属性值：${[...invalidAttributeValues].join('、')}。`,
      type: 'htmlSafety',
    })
  }
  for (const text of compatibilityMessages) {
    issues.push({ level: 'danger', type: 'htmlCompatibility', text })
  }

  return { issues, leafCount, unwrappedCjkCount }
}

function isAllowedAttributeValue(tagName: string, name: string, value: string): boolean {
  if (name === 'style') {
    // Generated styles do not need escapes/comments/at-rules. Reject them rather
    // than attempting to decode every CSS obfuscation a browser may understand.
    for (const character of value) {
      if (character.charCodeAt(0) < 32 && !'\t\n\r'.includes(character)) return false
    }
    if (/[\\@<>]|\/\*|\*\/|behavior\s*:|-moz-binding/i.test(value)) return false
    if (/position\s*:\s*(?:fixed|absolute|sticky)/i.test(value)) return false
    return [...value.matchAll(/([a-z-]+)\s*\(/gi)].every((match) =>
      SAFE_CSS_FUNCTIONS.has(match[1]!.toLowerCase()),
    )
  }
  if (name === 'leaf') return tagName === 'span' && value === ''
  if (name === 'src') return tagName === 'img' && isSafeImageSource(value)
  if (name === 'alt') return tagName === 'img'
  if (name === 'colspan' || name === 'rowspan') {
    return (tagName === 'th' || tagName === 'td') && /^(?:[1-9]|[1-9]\d|100)$/.test(value)
  }
  return false
}

function isSafeImageSource(value: string): boolean {
  if (SAFE_IMAGE_DATA_URL.test(value)) return true
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:'
  } catch {
    return false
  }
}

function isRelativeReference(value: string): boolean {
  // Backslashes and network-path references can resolve to a different host
  // under file: in the desktop application.
  if (!value || value.trim() !== value || /^[a-z][a-z\d+.-]*:|^\/\/|\\/i.test(value)) return false
  for (const character of value) {
    if (character.charCodeAt(0) < 32) return false
  }
  return true
}

function isSafeLink(value: string): boolean {
  if (isRelativeReference(value)) return true
  try {
    return ['http:', 'https:', 'mailto:'].includes(new URL(value).protocol)
  } catch {
    return false
  }
}
