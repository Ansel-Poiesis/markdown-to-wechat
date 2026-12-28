import { usesPhotoGroups } from '@/config/reading'
import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5'
import { STYLE_PRESETS } from '@/config/themePresets'
import { getDesignTheme } from '@/config/designThemes'
import { resolveRenderWechatOptions, type RenderWechatResult } from '@/services/wechatRenderer'
import { analyzeArticle } from '@/utils/articleStructure'
import { inspectImagePlacement } from '@/utils/imagePlacement'
import { MARKDOWN_RENDER_LIMITS } from '@/utils/markdownRenderer'

export function capabilities(version: string) {
  return {
    version,
    profiles: { wechat: '内联样式，外链转注释', generic: '通用 HTML，保留外链' },
    formats: ['fragment', 'document', 'json', 'review'],
    inputChars: MARKDOWN_RENDER_LIMITS.inputChars,
    directives: ['lead', 'note', 'signature'],
    themes: STYLE_PRESETS.map(({ key, label, description, settings }) => {
      const { section, quote, table, showToc, tocMinSections } = getDesignTheme(key)
      const options = resolveRenderWechatOptions({ theme: key })
      return {
        key,
        label,
        description,
        layout:
          usesPhotoGroups(key)
            ? { section: 'plain', quote: 'indent', photos: [1, 2, 3] }
            : { section, quote, photos: [1] },
        table,
        autoTocAt: showToc ? tocMinSections : null,
        typography: {
          font: options.fontFamily,
          size: options.fontSize,
          lineHeight: options.lineHeight,
          margin: options.pageMargin,
          letterSpacing: settings.letterSpacing,
          paragraphSpacingEm: settings.paragraphSpacing,
        },
      }
    }),
  }
}

type Node = DefaultTreeAdapterTypes.Node
type Element = DefaultTreeAdapterTypes.Element
function isElement(node: Node): node is Element {
  return 'tagName' in node
}

function block(node: Node) {
  const images: { alt: string; source: string }[] = []
  const emphasis: string[] = []
  const words: string[] = []
  function read(item: Node) {
    if (item.nodeName === '#text' && 'value' in item) {
      words.push(item.value)
      return
    }
    if (!isElement(item)) return
    if (item.tagName === 'img') {
      const value = (key: string) => item.attrs.find((a) => a.name === key)?.value ?? ''
      const src = value('src')
      images.push({
        alt: value('alt'),
        source: /^data:/i.test(src) ? 'embedded' : /^https?:/i.test(src) ? 'remote' : 'local',
      })
    }
    const start = words.length
    for (const child of item.childNodes) read(child)
    if (item.tagName === 'strong') emphasis.push(words.slice(start).join('').trim())
  }
  read(node)
  return { images, emphasis, text: words.join('').trim() }
}

// Inspect the actual validated body, never the preview's repeated cover or source examples.
export function reviewArticle(markdown: string, rendered: RenderWechatResult) {
  const { html, valid, issues, options } = rendered
  const root = parseFragment(html).childNodes.find(isElement)
  const blocks = (root?.childNodes ?? []).filter(isElement).map(block)
  const { headings } = analyzeArticle(markdown)
  const figures = blocks.flatMap((b, index) =>
    b.images.length
      ? [
          {
            block: index + 1,
            images: b.images,
            visibleText: b.text,
            before: blocks[index - 1]?.text.slice(-100) ?? '',
            after: blocks[index + 1]?.text.slice(0, 100) ?? '',
          },
        ]
      : [],
  )
  const positions = inspectImagePlacement(markdown)
  const expected = positions.flatMap((p) => p.alts)
  const seen = figures.flatMap((f) => f.images.map((i) => i.alt))
  const sameOrder = expected.length === seen.length && expected.every((alt, i) => alt === seen[i])
  const notices: string[] = []
  if (!sameOrder)
    notices.push('独立图行与成品图片数量或替代文字有差异，请查行内图、特殊结构与图序。')
  if (positions.some((p) => p.alts.length > 3) && usesPhotoGroups(options.theme))
    notices.push('连续四幅及以上保留单图。需要成组时用空行划开。')
  if (figures.some((f) => f.images.some((i) => i.source === 'remote')))
    notices.push('外链图未联网验证，请核原件和平台显示。')
  if (seen.some((alt) => !alt.trim())) notices.push('有图片缺少替代文字。')
  if (!valid) notices.push('兼容检查未通过，先查看 issues。')
  return {
    valid,
    issues,
    options,
    scope: 'local-html-only',
    headings,
    emphasis: blocks.flatMap((b) => b.emphasis),
    imageCount: seen.length,
    figures,
    standaloneAltOrderMatches: sameOrder,
    positions: positions.map((p) => ({
      startLine: p.startLine,
      endLine: p.endLine,
      alts: p.alts,
      before: p.before.slice(-100),
      after: p.after.slice(0, 100),
      canEarlier: p.canEarlier,
      canLater: p.canLater,
      canJoin: usesPhotoGroups(options.theme) && p.canJoin,
    })),
    notices,
  }
}
