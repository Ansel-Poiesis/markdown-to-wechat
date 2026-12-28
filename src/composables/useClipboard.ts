import { useUiStore } from '@/stores/ui'

const BLOCK_TAGS = new Set([
  'ADDRESS',
  'ARTICLE',
  'ASIDE',
  'BLOCKQUOTE',
  'DD',
  'DIV',
  'DL',
  'DT',
  'FIGCAPTION',
  'FIGURE',
  'FOOTER',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HEADER',
  'HR',
  'LI',
  'MAIN',
  'NAV',
  'OL',
  'P',
  'PRE',
  'SECTION',
  'TABLE',
  'TR',
  'UL',
])

function collectNodeText(node: Node, out: string[]): void {
  if (node.nodeType === 3) {
    if (node.nodeValue) out.push(node.nodeValue)
    return
  }
  if (node.nodeType !== 1) return
  const element = node as Element
  const tag = element.tagName.toUpperCase()
  if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') return
  if (tag === 'BR') {
    out.push('\n')
    return
  }
  const isBlock = BLOCK_TAGS.has(tag)
  if (isBlock && out.length > 0 && !out[out.length - 1]?.endsWith('\n')) {
    out.push('\n')
  }
  for (let child = element.firstChild; child; child = child.nextSibling) {
    collectNodeText(child, out)
  }
  if (isBlock && out.length > 0 && !out[out.length - 1]?.endsWith('\n')) {
    out.push('\n')
  }
}

function decodeBasicHtmlEntities(value: string): string {
  return value.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(nbsp|amp|lt|gt|quot|apos));/gi, (match, dec, hex, named) => {
    if (dec) {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? code === 160
          ? ' '
          : String.fromCodePoint(code)
        : match
    }
    if (hex) {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? code === 160
          ? ' '
          : String.fromCodePoint(code)
        : match
    }
    switch (String(named).toLowerCase()) {
      case 'nbsp':
        return ' '
      case 'amp':
        return '&'
      case 'lt':
        return '<'
      case 'gt':
        return '>'
      case 'quot':
        return '"'
      case 'apos':
        return "'"
      default:
        return match
    }
  })
}

/**
 * Extract plain text from rendered HTML using an inert DOMParser document so
 * external <img> elements never trigger duplicate network requests or DOM side effects.
 */
export function extractPlainTextFromHtml(html: string): string {
  if (!html) return ''
  if (typeof DOMParser === 'function') {
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const parts: string[] = []
    if (doc.body) {
      collectNodeText(doc.body, parts)
      return parts
        .join('')
        .replace(/\u00a0/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
    }
    return (doc.documentElement?.textContent ?? '').replace(/\u00a0/g, ' ').trim()
  }

  return decodeBasicHtmlEntities(
    html
      .replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|section|article|blockquote|pre|li|tr|h[1-6]|hr)>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\u00a0/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function useClipboard() {
  const ui = useUiStore()

  async function copyRenderedHtml(html: string) {
    const plain = extractPlainTextFromHtml(html)

    try {
      let copied = false
      if (typeof navigator.clipboard?.write === 'function' && window.ClipboardItem) {
        try {
          await navigator.clipboard.write([
            new ClipboardItem({
              'text/html': new Blob([html], { type: 'text/html' }),
              'text/plain': new Blob([plain], { type: 'text/plain' }),
            }),
          ])
          copied = true
        } catch {
          // Some browsers reject the async API but still support rich HTML via selection.
        }
      }
      if (!copied) copied = copyUsingSelection(html)
      if (!copied) throw new Error('Rich HTML clipboard is unavailable')
      ui.showToast('已复制，可粘贴到公众号编辑器')
      return true
    } catch {
      ui.showToast('复制失败，请在浏览器权限中允许剪贴板', 'error')
      return false
    }
  }

  return { copyRenderedHtml }
}

function copyUsingSelection(html: string): boolean {
  if (typeof document.execCommand !== 'function') return false
  const selection = window.getSelection()
  if (!selection) return false
  const previousRanges = Array.from({ length: selection.rangeCount }, (_, index) =>
    selection.getRangeAt(index).cloneRange(),
  )
  const previousFocus = document.activeElement as HTMLElement | null
  const copyHost = document.createElement('div')
  copyHost.setAttribute('contenteditable', 'true')
  copyHost.setAttribute('aria-hidden', 'true')
  copyHost.style.position = 'fixed'
  copyHost.style.left = '-9999px'
  copyHost.style.top = '0'
  copyHost.innerHTML = html
  // Keep fallback selection inside an open modal's focus boundary when copying from preflight.
  const copyParent = previousFocus?.closest?.('[role="dialog"]') || document.body
  copyParent.appendChild(copyHost)
  try {
    const range = document.createRange()
    range.selectNodeContents(copyHost)
    selection.removeAllRanges()
    selection.addRange(range)
    return document.execCommand('copy')
  } finally {
    copyHost.remove()
    previousFocus?.focus?.({ preventScroll: true })
    selection.removeAllRanges()
    for (const range of previousRanges) selection.addRange(range)
  }
}
