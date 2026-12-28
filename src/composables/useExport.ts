const WINDOWS_RESERVED_NAME_RE =
  /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9\u00b9\u00b2\u00b3])$/i
const ILLEGAL_FILENAME_CHARS_RE = /[<>:"/\\|?*]/g
const MAX_FILENAME_BASE_LENGTH = 80

function stripControlChars(value: string): string {
  let out = ''
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code >= 0x20 && (code < 0x7f || code > 0x9f)) {
      out += value[i]
    }
  }
  return out
}

function createExportStamp(): string {
  return new Date().toISOString().slice(0, 16).replace('T', '-').replace(':', '')
}

export function sanitizeExportFilename(
  rawName: string | undefined,
  extension: '.html' | '.md',
  fallbackPrefix: string,
): string {
  const cleaned = stripControlChars(rawName ?? '')
    .replace(ILLEGAL_FILENAME_CHARS_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(extension === '.md' ? /\.(?:md|markdown)$/i : /\.html?$/i, '')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, MAX_FILENAME_BASE_LENGTH)
    .replace(/[.\s]+$/g, '')

  let base = cleaned || `${fallbackPrefix}-${createExportStamp()}`
  const stem = (base.split('.', 1)[0] ?? '').trimEnd()
  if (WINDOWS_RESERVED_NAME_RE.test(stem)) {
    base = `${fallbackPrefix}-${base}`
  }
  return `${base}${extension}`
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  let clicked = false
  try {
    link.click()
    clicked = true
  } finally {
    link.remove()
    if (clicked) {
      // Let the browser consume the download URL before releasing its Blob.
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } else {
      URL.revokeObjectURL(url)
    }
  }
}

export function useExport() {
  function exportHtml(html: string, filename?: string) {
    const fullHtml = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>微信公众号排版导出</title>
  </head>
  <body>
    ${html}
  </body>
</html>`
    const blob = new Blob([fullHtml], { type: 'text/html;charset=utf-8' })
    triggerBlobDownload(blob, sanitizeExportFilename(filename, '.html', 'wechat-article'))
  }

  function exportMarkdown(content: string, filename?: string) {
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' })
    triggerBlobDownload(blob, sanitizeExportFilename(filename, '.md', 'wechat-article'))
  }

  return { exportHtml, exportMarkdown }
}
