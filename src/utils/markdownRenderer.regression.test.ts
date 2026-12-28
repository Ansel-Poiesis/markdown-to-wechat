import { describe, expect, it } from 'vitest'
import { parseFragment } from 'parse5'
import { codeThemes, themes } from '@/config/themes'
import { renderWechatMarkdown } from '@/services/wechatRenderer'
import {
  highlightCode,
  MarkdownRenderLimitError,
  renderMarkdown,
  renderMarkdownWithMap,
  safeImageUrl,
  safeUrl,
} from '@/utils/markdownRenderer'
import { analyzeArticle } from '@/utils/articleStructure'

function render(markdown: string) {
  return renderWechatMarkdown(markdown, { profile: 'generic', toc: 'hide', endMark: 'hide' }).html
}

function visibleText(html: string): string {
  const stack = [...parseFragment(html).childNodes]
  const chunks: string[] = []
  while (stack.length) {
    const node = stack.shift()!
    if (node.nodeName === '#text') chunks.push((node as { value: string }).value)
    if ('childNodes' in node) stack.unshift(...node.childNodes)
  }
  return chunks.join('').replace(/\u00a0/g, ' ')
}

describe('renderer audit regressions', () => {
  it.each(['//images.invalid/sample.png', '/\\images.invalid/sample.png'])(
    'keeps a network-path reference literal in links, inline images and block images (%s)',
    (path) => {
      const html = render('[sample](' + path + ') ![photo](' + path + ')\n\n![block](' + path + ')')
      expect(html).not.toMatch(/<(a|img)\b/)
      expect(visibleText(html)).toContain(path)
    },
  )

  it('preserves explicit external URLs and ordinary relative paths', () => {
    const html = render(
      '[sample](https://example.invalid/a) ![inline](../a.png)\n\n![block](/a.png)',
    )
    expect(html).toContain('href="https://example.invalid/a"')
    expect(html).toContain('src="../a.png"')
    expect(html).toContain('src="/a.png"')
  })

  it('escapes query strings and image alt text exactly once', () => {
    const html = render(
      '[A & B](https://example.com?q=one&next=two) ![A & B](https://example.com/a_b.png?x=1&y=2)',
    )
    expect(html).toContain('href="https://example.com?q=one&amp;next=two"')
    expect(html).toContain('src="https://example.com/a_b.png?x=1&amp;y=2"')
    expect(html).toContain('alt="A &amp; B"')
    expect(html).not.toContain('&amp;amp;')
  })

  it('keeps code spans atomic and supports backticks inside a longer delimiter', () => {
    const html = render(
      '`**literal** [link](https://example.com) ![image](https://example.com/a.png)` and `` a ` b ``',
    )
    expect(html).not.toContain('<a ')
    expect(html).not.toContain('<img ')
    expect(html).not.toContain('<strong')
    expect(visibleText(html)).toContain(
      '**literal** [link](https://example.com) ![image](https://example.com/a.png) and a ` b',
    )
  })

  it('never applies emphasis to generated attributes or escaped delimiters', () => {
    const html = render(
      '![*literal*](https://example.com/a__b__c.png) [*label*](https://example.com/a*b*c) \\*literal\\*',
    )
    expect(html).toContain('alt="*literal*"')
    expect(html).toContain('src="https://example.com/a__b__c.png"')
    expect(html).toContain('href="https://example.com/a*b*c"')
    expect(html).toContain('<em>label</em>')
    expect(visibleText(html)).toContain('*literal*')
  })

  it('treats placeholder-like input as source instead of internal tokens', () => {
    const html = render('\u0000MD0\u0000 **real**')
    expect(visibleText(html)).toContain('\uFFFDMD0\uFFFD real')
    expect(html).toContain('<strong')
  })

  it('keeps balanced parentheses in URLs and displays unsafe URLs literally', () => {
    const html = render(
      '[ref](https://example.com/a_(b)?x=1&y=2 "Title") [bad](javascript:alert(1))',
    )
    expect(html).toContain('href="https://example.com/a_(b)?x=1&amp;y=2"')
    expect(html).not.toContain('href="javascript:')
    expect(visibleText(html)).toContain('[bad](javascript:alert(1))')
  })

  it('never nests anchors when a link label contains another link', () => {
    const html = render('[outer [inner](https://inner.invalid)](https://outer.invalid)')
    expect((html.match(/<a /g) || []).length).toBe(1)
    expect(html).toContain('href="https://inner.invalid"')
    expect(visibleText(html)).toContain('[outer inner](https://outer.invalid)')
  })

  it.each([
    '````md\n```\n[^literal]: code\n## not a heading\n````',
    '~~~md\n[^literal]: code\n## not a heading\n~~~',
  ])('retains footnote-like code and respects the complete fence (%s)', (source) => {
    const html = render(source + '\n\n## real heading')
    expect(visibleText(html)).toContain('[^literal]: code')
    expect(visibleText(html)).not.toContain('注释')
    expect(
      analyzeArticle(source + '\n\n## real heading').headings.map((heading) => heading.text),
    ).toEqual(['real heading'])
  })

  it('includes links that occur only inside footnotes in the external appendix', () => {
    const html = renderWechatMarkdown(
      '正文[^n]\n\n[^n]: [source](https://example.com?x=1&y=2)',
    ).html
    expect(visibleText(html)).toContain('[1] source：https://example.com?x=1&y=2')
    expect(visibleText(html)).toContain('[1] source[1]')
  })

  it('assigns external references in source order through nested lists', () => {
    const html = renderWechatMarkdown(
      '- [parent](https://example.com/p)\n  - [child](https://example.com/c)',
    ).html
    expect(visibleText(html)).toContain('parent[1]')
    expect(visibleText(html)).toContain('child[2]')
  })

  it('preserves an ordered list starting number and parenthesized markers', () => {
    const html = render('7) seventh\n8) eighth')
    expect(visibleText(html)).toContain('07seventh08eighth')
  })

  it('preserves escaped and code-span pipes without adding table columns', () => {
    const html = render(
      '| First | Second |\n| --- | --- |\n| a\\|b | `c|d` |\n| short |\n| a | b | ignored |',
    )
    expect((html.match(/<th /g) || []).length).toBe(2)
    expect((html.match(/<td /g) || []).length).toBe(6)
    expect(visibleText(html)).toContain('a|bc|dshortab')
    expect(html).not.toContain('ignored')
  })

  it('supports a single-column table', () => {
    const html = render('| One |\n| --- |\n| value |')
    expect(html).toContain('<table ')
    expect((html.match(/<th /g) || []).length).toBe(1)
  })

  it('keeps nested lists inside valid block containers', () => {
    const html = render('- parent\n  - child\n    - grandchild')
    // Parsing must not repair a paragraph containing a block list into extra nodes.
    expect(html).not.toMatch(/<p\b[^>]*>[^]*?<section/)
    expect(visibleText(html)).toContain('parent')
    expect(visibleText(html)).toContain('grandchild')
  })

  it('preserves nested quote structure and bounds excessive quote depth', () => {
    const html = render('> outer\n>> inner\n> outer again')
    expect((html.match(/<section/g) || []).length).toBe(3)
    expect(visibleText(render('>'.repeat(2000) + ' tail'))).toContain('tail')
  })

  it('recognizes language aliases and multiline comments without losing source', () => {
    const code = '/* first\nconst is still a comment\n*/\nconst answer = 42'
    const highlighted = highlightCode(code, 'javascript', codeThemes.paper!)
    expect(visibleText(highlighted)).toBe(code)
    expect(highlighted).toContain(`color:${codeThemes.paper!.comment}">const is still a comment`)
    expect(highlighted).toContain('font-weight:700">const')
    expect(highlightCode('const x = 42', 'unknown', codeThemes.paper!)).toBe('const x = 42')
  })

  it('preserves repeated code spaces and expands tabs to four visible spaces', () => {
    const html = render('```js\n    const  value = "a  b"\n\treturn  value\n```')
    const text = visibleText(html).replace(/\u00a0/g, ' ')
    expect(text).toContain('    const  value = "a  b"')
    expect(text).toContain('    return  value')
    expect(html).not.toContain('white-space:pre')
  })

  it('encodes style attributes before markup reaches the HTML parser', () => {
    const base = { ...themes.magazine!.base, color: '#fff" onmouseover="alert(1)' }
    const html = renderMarkdown('plain', base, codeThemes.paper!, { leafify: false })
    expect(html).toContain('&quot; onmouseover=&quot;')
    expect(html).not.toMatch(/" onmouseover="/)
  })

  it('keeps callout headings out of the article TOC', () => {
    const article = analyzeArticle('::: note sample\n## literal in note\n:::\n\n## actual')
    expect(article.headings.map((heading) => heading.text)).toEqual(['actual'])
  })

  it('rejects excessive inline expansion before HTML parsing can exhaust memory', () => {
    expect(() => render('`a` '.repeat(10001))).toThrow(MarkdownRenderLimitError)
    expect(() => render('**bold** '.repeat(10001))).toThrow(MarkdownRenderLimitError)
  })

  it('bounds the source and block structure independently of inline formatting', () => {
    expect(() => render('x'.repeat(2 * 1024 * 1024 + 1))).toThrow(MarkdownRenderLimitError)
    expect(() => render('- item\n'.repeat(20001))).toThrow(MarkdownRenderLimitError)
    expect(() => render('\n'.repeat(50000))).toThrow(MarkdownRenderLimitError)
  })

  it('checks escaped HTML expansion before the leafification parser', () => {
    expect(() => renderWechatMarkdown('<'.repeat(1100000))).toThrow(MarkdownRenderLimitError)
  })

  it('charges table padding before allocating the header-by-row product', () => {
    const source = 'a | '.repeat(500) + '\n' + '--- | '.repeat(500) + '\n' + 'x |\n'.repeat(500)
    expect(() => render(source)).toThrow(MarkdownRenderLimitError)
  })

  it('sanitizes lone UTF-16 surrogates, all 7 boundary control/noncharacter classes and Windows backslash image paths without htmlSafety DoS', () => {
    const cases: Array<{ name: string; md: string; options?: Parameters<typeof renderWechatMarkdown>[1] }> = [
      { name: 'lone surrogates', md: '正文 a\uDC00\uDC00 结尾' },
      { name: 'code block NUL', md: '```ts\nconst a = "\u0000"\n```' },
      { name: 'image alt NUL', md: '![图\u0000名](https://example.com/a.png)' },
      { name: 'endMarkText C0', md: '# 标题\n\n正文', options: { endMark: 'show', endMarkText: '完\u0007结' } },
      { name: 'TOC heading C0', md: '# 标题\n\n## 第一\u0007节\n\n正文\n\n## 第二节\n\n正文', options: { toc: 'show' } },
      { name: 'C1 control char', md: '中文\u0085换行与\u009f结尾' },
      { name: 'BMP & supplementary noncharacters', md: '中文\uFFFE和\uFDD0与\u{1FFFE}与\u{10FFFF}字符' },
      { name: 'Windows backslash image path', md: '![本地图](images\\pic.png)\n\n文内 ![行内](assets\\a.png) 正常正文。' },
      { name: 'Windows backslash image path on humanist theme', md: '![本地图](images\\pic.png)\n\n正常正文。', options: { theme: 'renwen' } },
    ]
    for (const c of cases) {
      const res = renderWechatMarkdown(c.md, c.options)
      expect(res.valid, `${c.name}: ${JSON.stringify(res.issues)}`).toBe(true)
      expect(res.html.length).toBeGreaterThan(0)
      expect(res.html).not.toContain('src="images\\pic.png"')
      expect(res.html).not.toContain('src="assets\\a.png"')
    }
  })

  it('narrowly whitelists theme.underlineMode and theme.boldMode against CSS declaration injection', () => {
    const poisoned = {
      ...themes.magazine!.base,
      underlineMode: 'solid;display:none;z-index:99999',
      boldMode: 'color;display:none',
    }
    const html = renderMarkdown('正文 __受影响下划线__ 与 **加粗文字** 结束', poisoned, codeThemes.paper!)
    expect(html).not.toContain('display:none')
    expect(html).not.toContain('z-index:99999')
    expect(html).toContain('text-decoration-style:solid')

    const urlPoisoned = {
      ...themes.magazine!.base,
      underlineMode: 'solid;background:url(https://evil.test/leak)',
    }
    const res = renderMarkdown('正文 __下划线__ 结束', urlPoisoned, codeThemes.paper!)
    expect(res).not.toContain('evil.test')
    expect(res).toContain('text-decoration-style:solid')
  })

  it('preserves code identifiers and bare URLs with __ while keeping real underlines, nested emphasis and valid non-overlapping tags', () => {
    const idAndUrl = render(
      'Python 的 __init__、__main__、foo__bar__baz 与 https://example.com/a__b__c 保留原样，但 __重点标记__ 和 __key point__ 正常下划线。',
    )
    expect(visibleText(idAndUrl)).toContain('__init__')
    expect(visibleText(idAndUrl)).toContain('__main__')
    expect(visibleText(idAndUrl)).toContain('foo__bar__baz')
    expect(visibleText(idAndUrl)).toContain('https://example.com/a__b__c')
    expect(idAndUrl).not.toMatch(/text-decoration:underline[^>]*>(?:<span[^>]*>)?init/)
    expect(idAndUrl).toMatch(/text-decoration:underline[^>]*>重点标记<\/span>/)
    expect(idAndUrl).toMatch(/text-decoration:underline[^>]*>key point<\/span>/)

    const nested = render('**粗体中 *斜体* 文字** 与 *斜体中 **粗体** 文字* 与 ***粗斜体***')
    expect(nested).toMatch(/<strong[^>]*>粗体中 <em>斜体<\/em> 文字<\/strong>/)
    expect(nested).toMatch(/<em>斜体中 <strong[^>]*>粗体<\/strong> 文字<\/em>/)
    expect(nested).toMatch(/<strong[^>]*><em>粗斜体<\/em><\/strong>/)

    const crossing = renderWechatMarkdown('~~删除 __交叉~~ 标签__ 与 **粗体 ~~交叉** 删除~~')
    expect(crossing.valid, JSON.stringify(crossing.issues)).toBe(true)
    expect(crossing.html).not.toMatch(/<del>[^<]*<span[^>]*text-decoration:underline[^]*?<\/del>/)
    expect(visibleText(crossing.html)).toContain('删除 __交叉 标签__')
    expect(visibleText(crossing.html)).toContain('粗体 ~~交叉 删除~~')
  })

  it('supports CommonMark angle-bracket URLs and single-quoted titles in standalone images across themes and rejects residual angle brackets in safeUrl', () => {
    expect(safeUrl('<https://example.com/b.png>', 'image')).toBe('')
    expect(safeImageUrl('<https://example.com/b.png>')).toBe('')
    expect(safeUrl('https://example.com/a>b', 'link')).toBe('')

    const angleOnly = '![图B](<https://example.com/b.png>)'
    const singleQuote = "![图A](https://example.com/a.png '单引号')"
    const combined = `${singleQuote}\n${angleOnly}`

    // Standard theme: both angle-bracket URL and single-quoted title render as image blocks and pass WeChat gate
    const qiuheAngle = renderWechatMarkdown(angleOnly, { theme: 'qiuhe' })
    expect(qiuheAngle.valid, JSON.stringify(qiuheAngle.issues)).toBe(true)
    expect(qiuheAngle.html).toContain('src="https://example.com/b.png"')
    expect(qiuheAngle.html).not.toContain('&lt;https://')

    const qiuheSingle = renderWechatMarkdown(singleQuote, { theme: 'qiuhe' })
    expect(qiuheSingle.valid, JSON.stringify(qiuheSingle.issues)).toBe(true)
    expect(qiuheSingle.html).toContain('src="https://example.com/a.png"')
    expect(visibleText(qiuheSingle.html)).toContain('单引号')
    const qiuheSingleMapped = renderMarkdownWithMap(singleQuote, {
      ...themes.magazine!.base,
      designKey: 'qiuhe',
    })
    expect(qiuheSingleMapped.anchors[0]?.kind).toBe('image')

    // Humanist photo-group theme: consecutive single-quoted + angle-bracket images form a diptych
    const renwenGroup = renderWechatMarkdown(combined, { theme: 'renwen' })
    expect(renwenGroup.valid, JSON.stringify(renwenGroup.issues)).toBe(true)
    expect(renwenGroup.html).toContain('display:flex')
    expect(renwenGroup.html).toContain('width:50%')
    expect(renwenGroup.html).toContain('src="https://example.com/a.png"')
    expect(renwenGroup.html).toContain('src="https://example.com/b.png"')
    expect(renwenGroup.html).not.toContain('&lt;https://')
    expect(visibleText(renwenGroup.html)).toContain('单引号')
    expect(visibleText(renwenGroup.html)).toContain('图B')
    const renwenMapped = renderMarkdownWithMap(combined, {
      ...themes.magazine!.base,
      designKey: 'renwen',
    })
    expect(renwenMapped.anchors[0]).toMatchObject({ kind: 'image', startLine: 1, endLine: 2 })

    // Unclosed angle bracket must never emit broken <img src="&lt;...&gt;">
    const broken = renderWechatMarkdown('![坏图](<https://example.com/b.png)', { theme: 'qiuhe' })
    expect(broken.valid, JSON.stringify(broken.issues)).toBe(true)
    expect(broken.html).not.toContain('<img ')
  })
})
