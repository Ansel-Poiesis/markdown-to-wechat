import { computed, getCurrentScope, isRef, onScopeDispose, shallowRef, watch } from 'vue'
import type { WarningItem } from '@/types'
import { stripEmbeddedDataUrls } from '@/utils/draftSearch'
import { getInspectionWordCount, inspectMarkdown } from '@/utils/markdownInspection'

export interface MarkdownWarningsOptions {
  debounceMs?: number
}

export const EMBEDDED_IMAGE_SIZE_HINT_THRESHOLD = 3_000_000
const ABNORMAL_LINE_CHAR_LIMIT = 2_000
const UNBROKEN_ASCII_TOKEN_LIMIT = 200

const LOCAL_IMAGE_RE = /!\[[^[\]\r\n]*]\((?!<?(?:https?:\/\/|data:image\/))[^()[\]\r\n]+\)/gi
const EMBEDDED_IMAGE_RE = /!\[[^[\]\r\n]*]\(<?(data:image\/[^()[\]\r\n]+)\)/gi
const EXTERNAL_LINK_RE = /(?<!!)\[[^[\]\r\n]+]\((https?:\/\/[^()[\]\r\n]+)\)/gi
const EMPTY_LINK_RE = /\[[^[\]\r\n]*]\(\s*\)/g
const TABLE_ROW_RE = /^\s*\|.+\|\s*$/
const HEADING_RE = /^#{1,6}\s+.*$/
const H1_RE = /^#\s+.+$/
const H5_PLUS_RE = /^#{5,6}\s+.+$/
const PURE_URL_LINE_RE = /^\s*<?https?:\/\/\S+>?\s*$/i
const STANDALONE_ONLINE_IMAGE_OR_LINK_RE =
  /^\s*!?\[[^[\]\r\n]*\]\(\s*<?https?:\/\/[^()\r\n]+>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)\s*$/i
const INLINE_URL_TARGET_RE = /(!?\[[^[\]\r\n]*\]\()<?https?:\/\/[^()[\]\r\n]+>?(\))/gi
const UNBROKEN_NON_CJK_RUN_RE = new RegExp(
  `[^\\s\\u3000-\\u303f\\u4e00-\\u9fff\\uff00-\\uffef]{${UNBROKEN_ASCII_TOKEN_LIMIT},}`,
)

function isAbnormalLongLine(line: string): boolean {
  if (line.length < UNBROKEN_ASCII_TOKEN_LIMIT) return false
  if (TABLE_ROW_RE.test(line)) return false
  if (PURE_URL_LINE_RE.test(line) || STANDALONE_ONLINE_IMAGE_OR_LINK_RE.test(line)) return false

  // Remove embedded Base64 data URLs and online URL targets before measuring line length,
  // so inline data images or long footnotes never trigger false longLine warnings.
  const withoutDataUrls = /data:image\//i.test(line) ? stripEmbeddedDataUrls(line) : line
  const cleaned = withoutDataUrls.replace(INLINE_URL_TARGET_RE, '$1$2').trim()
  if (!cleaned) return false
  if (PURE_URL_LINE_RE.test(cleaned)) return false
  if (cleaned.length > ABNORMAL_LINE_CHAR_LIMIT) return true
  return UNBROKEN_NON_CJK_RUN_RE.test(cleaned)
}

export function collectMarkdownWarnings(source: string): WarningItem[] {
  const inspection = inspectMarkdown(source || '')
  const lines = inspection.proseLines
  const result: WarningItem[] = []

  let localImageCount = 0
  let firstLocalImageLine: number | undefined
  let embeddedImageCount = 0
  let firstEmbeddedImageLine: number | undefined
  let embeddedImageChars = 0
  let externalLinkCount = 0
  let firstExternalLinkLine: number | undefined
  let tableRowCount = 0
  let firstTableLine: number | undefined
  let firstLongLine: number | undefined
  let emptyLinkCount = 0
  let firstEmptyLinkLine: number | undefined
  let headingCount = 0
  let h1Count = 0
  let secondH1Line: number | undefined
  let h5PlusCount = 0
  let firstDeepHeadingLine: number | undefined

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!
    if (!line) continue
    const lineNumber = i + 1

    if (line.includes('![')) {
      const localMatches = line.match(LOCAL_IMAGE_RE)
      if (localMatches) {
        localImageCount += localMatches.length
        firstLocalImageLine ??= lineNumber
      }
      EMBEDDED_IMAGE_RE.lastIndex = 0
      let embeddedMatch: RegExpExecArray | null
      while ((embeddedMatch = EMBEDDED_IMAGE_RE.exec(line)) !== null) {
        embeddedImageCount += 1
        firstEmbeddedImageLine ??= lineNumber
        embeddedImageChars += embeddedMatch[1]?.length ?? 0
      }
    }

    if (line.includes('](')) {
      const linkMatches = line.match(EXTERNAL_LINK_RE)
      if (linkMatches) {
        externalLinkCount += linkMatches.length
        firstExternalLinkLine ??= lineNumber
      }
      const emptyMatches = line.match(EMPTY_LINK_RE)
      if (emptyMatches) {
        emptyLinkCount += emptyMatches.length
        firstEmptyLinkLine ??= lineNumber
      }
    }

    if (line.includes('|') && TABLE_ROW_RE.test(line)) {
      tableRowCount += 1
      firstTableLine ??= lineNumber
    }

    if (line.charCodeAt(0) === 35 && HEADING_RE.test(line)) {
      headingCount += 1
      if (H1_RE.test(line)) {
        h1Count += 1
        if (h1Count === 2) secondH1Line = lineNumber
      } else if (H5_PLUS_RE.test(line)) {
        h5PlusCount += 1
        firstDeepHeadingLine ??= lineNumber
      }
    }

    if (firstLongLine === undefined && isAbnormalLongLine(line)) {
      firstLongLine = lineNumber
    }
  }

  const firstLongCode = inspection.codeBlockInfos.find((block) => block.lineCount > 28)
  const wordCount = getInspectionWordCount(inspection)

  if (localImageCount > 0) {
    result.push({
      level: 'danger',
      text: '检测到本地或相对路径图片。公众号后台通常需要可访问的线上图片地址。',
      line: firstLocalImageLine,
      type: 'localImage',
    })
  }
  if (embeddedImageCount > 0) {
    result.push({
      level: 'warn',
      text: '检测到内嵌图片。复制到公众号后请检查图片是否保留，正式发布建议使用线上图片。',
      line: firstEmbeddedImageLine,
      type: 'embeddedImage',
    })
    if (embeddedImageChars > EMBEDDED_IMAGE_SIZE_HINT_THRESHOLD) {
      const approxMb = (embeddedImageChars / 1_000_000).toFixed(1)
      result.push({
        level: 'info',
        text: `内嵌图片总体积约 ${approxMb} MB，接近微信粘贴与本地存储上限，建议压缩图片或改用线上图片。`,
        line: firstEmbeddedImageLine,
        type: 'embeddedImage',
      })
    }
  }
  if (emptyLinkCount > 0) {
    result.push({
      level: 'danger',
      text: '存在空链接，请补全 URL 或删除链接标记。',
      line: firstEmptyLinkLine,
      type: 'emptyLink',
    })
  }
  if (inspection.unclosedCode) {
    result.push({
      level: 'danger',
      text: '代码块围栏未闭合，后续内容可能都会被当成代码。',
      line: inspection.unclosedCodeLine,
      type: 'unclosedCode',
    })
  }
  if (h1Count > 1) {
    result.push({
      level: 'warn',
      text: '检测到多个一级标题。公众号正文通常保留一个主标题更稳。',
      line: secondH1Line,
      type: 'multiH1',
    })
  }
  if (h5PlusCount > 0) {
    result.push({
      level: 'warn',
      text: '检测到五级或六级标题，微信正文里层级可能不明显，建议合并到四级以内。',
      line: firstDeepHeadingLine,
      type: 'deepHeading',
    })
  }
  if (externalLinkCount > 0) {
    result.push({
      level: 'info',
      text: `检测到 ${externalLinkCount} 个外链，复制时会自动转成文末脚注。`,
      line: firstExternalLinkLine,
      type: 'externalLink',
    })
  }
  if (tableRowCount > 4) {
    result.push({
      level: 'warn',
      text: '表格内容较多，粘贴到公众号后建议检查手机端宽度。',
      line: firstTableLine,
      type: 'manyTables',
    })
  }
  if (firstLongLine !== undefined) {
    result.push({
      level: 'warn',
      text: '存在超长未断行内容，手机端可能出现横向溢出或阅读拥挤，建议适当换行分段。',
      line: firstLongLine,
      type: 'longLine',
    })
  }
  if (firstLongCode) {
    result.push({
      level: 'warn',
      text: '存在较长代码块，公众号阅读体验可能偏重，建议拆分或折叙。',
      line: firstLongCode.startLine,
      type: 'longCode',
    })
  }
  if (wordCount > 2800 && headingCount < 3) {
    result.push({
      level: 'info',
      text: '文章较长但标题层级较少，可以增加小标题帮助读者扫读。',
      type: 'fewHeadings',
    })
  }
  if (!headingCount && wordCount > 600) {
    result.push({
      level: 'info',
      text: '正文超过 600 字但没有标题，建议增加小标题提升结构感。',
      type: 'noHeading',
    })
  }
  return result
}

export function useMarkdownWarnings(
  markdownRef: { value: string },
  options: MarkdownWarningsOptions = {},
) {
  const debounceMs = options.debounceMs ?? 0
  let flush = () => undefined

  let warningsSource = computed<WarningItem[]>(() =>
    collectMarkdownWarnings(markdownRef.value || ''),
  )

  if (debounceMs > 0 && isRef(markdownRef) && getCurrentScope()) {
    const settled = shallowRef(markdownRef.value || '')
    let timer: ReturnType<typeof setTimeout> | undefined

    flush = () => {
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
      settled.value = markdownRef.value || ''
      return undefined
    }

    watch(
      markdownRef,
      () => {
        if (timer !== undefined) clearTimeout(timer)
        timer = setTimeout(flush, debounceMs)
      },
      { flush: 'sync' },
    )
    onScopeDispose(() => {
      if (timer !== undefined) clearTimeout(timer)
    })

    warningsSource = computed<WarningItem[]>(() => collectMarkdownWarnings(settled.value))
  }

  const warnings = warningsSource

  const preflightCounts = computed(() => ({
    danger: warnings.value.filter((w) => w.level === 'danger').length,
    warn: warnings.value.filter((w) => w.level === 'warn').length,
    info: warnings.value.filter((w) => w.level === 'info').length,
  }))

  return { warnings, preflightCounts, flush }
}
