import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5'
import { describe, expect, it } from 'vitest'
import { designThemes } from '@/config/designThemes'
import { renderMarkdown, renderMarkdownWithMap, sanitizeHtmlText } from '@/utils/markdownRenderer'
import { validateWechatHtml } from '@/utils/wechatHtml'
import type { CodeTheme, DesignThemeKey, ThemeBase } from '@/types'

const codeTheme: CodeTheme = {
  name: '测试',
  background: '#f6f8fa',
  color: '#1f2328',
  border: '#d0d7de',
  keyword: '#6f42c1',
  string: '#0d7a56',
  comment: '#7a8490',
  number: '#cf222e',
}

const markdown = `# 一篇用于回归的文章

::: lead 导语
这是文章的开场，用来检查引言组件。
:::

## 为什么需要组件化

正文包含 **关键判断** 和 __重点标记__。

> 主题应该改变文章的表达结构，而不只是更换颜色。

1. 解析文章结构
2. 选择主题组件
3. 输出微信 HTML

## 数据与证据

| 指标 | 结果 |
| --- | --- |
| 主题 | 九套 |
| 门禁 | 已启用 |

\`\`\`ts
const ready = true
\`\`\`

::: signature Ansel
公众号排版工具维护者。
:::`

function theme(key: DesignThemeKey): ThemeBase {
  return {
    fontFamily: "'PingFang SC', sans-serif",
    color: '#292524',
    accent: '#b45309',
    muted: '#78716c',
    border: '#e7e5e4',
    bgSoft: '#fafaf9',
    quoteBg: '#f5f5f4',
    canvas: '#ffffff',
    h1Mode: 'center',
    headingMode: 'plain',
    quoteMode: 'bar',
    quoteMode2: 'fade',
    fontSize: 16,
    lineHeight: 1.7,
    pageMargin: 20,
    designKey: key,
  }
}

describe('renderMarkdown design system', () => {
  it.each(Object.keys(designThemes) as DesignThemeKey[])(
    'renders %s with its own component language and valid WeChat HTML',
    (key) => {
      const html = renderMarkdown(markdown, theme(key), codeTheme)
      expect(html).not.toMatch(/AUTUMN NOTES|HUMAN STUDIES|CRITICAL ANALYSIS|CONTENTS|SECTIONS/)
      expect(html).toContain('一篇用于回归的文章')
      expect(html).toContain('<span leaf="">')
      expect(html).not.toMatch(/<\/?div[\s>]/i)
      expect(html).not.toMatch(/\sclass=/i)
      expect(html).not.toMatch(/\sid=/i)
      expect(html).not.toMatch(/white-space\s*:\s*pre/i)
      expect(validateWechatHtml(html).valid).toBe(true)
    },
  )

  it('produces structurally different output for editorial and technical themes', () => {
    const editorial = renderMarkdown(markdown, theme('qiuhe'), codeTheme)
    const technical = renderMarkdown(markdown, theme('songyan'), codeTheme)
    expect(editorial).not.toBe(technical)
    expect(editorial).toContain('width:32px')
    expect(technical).toContain('border-bottom:2px solid #292524')
  })

  it('lets component overrides change structure without changing the selected theme', () => {
    const overridden = theme('qiuhe')
    overridden.componentOverrides = {
      cover: 'minimal',
      section: 'stamp',
      tocMode: 'hide',
      endMarkMode: 'hide',
    }
    const html = renderMarkdown(markdown, overridden, codeTheme)
    expect(html).toContain('一篇用于回归的文章')
    expect(html).not.toContain('本文目录')
    expect(html).not.toContain('秋水有声')
    expect(validateWechatHtml(html).valid).toBe(true)
  })

  it('allows the article ending marker to be edited independently', () => {
    const customized = theme('qiuhe')
    customized.componentOverrides = {
      endMarkMode: 'show',
      endMarkText: '下次见',
    }
    const html = renderMarkdown(markdown, customized, codeTheme)
    expect(html).toContain('下次见')
    expect(html).not.toContain('秋水有声')
    expect(validateWechatHtml(html).valid).toBe(true)
  })

  it('keeps component structure while heading decorations are adjusted independently', () => {
    const plainTheme = theme('qiuhe')
    plainTheme.h1Mode = 'plain'
    plainTheme.h2Mode = 'plain'
    plainTheme.h3Mode = 'plain'
    plainTheme.h4Mode = 'plain'

    const decoratedTheme = { ...plainTheme }
    decoratedTheme.h1Mode = 'dash'
    decoratedTheme.h2Mode = 'chip'
    decoratedTheme.h3Mode = 'bar'
    decoratedTheme.h4Mode = 'marker'

    const headingMarkdown = `# 文章标题

## 章节标题

### 三级标题

#### 四级标题`
    const plain = renderMarkdown(headingMarkdown, plainTheme, codeTheme)
    const decorated = renderMarkdown(headingMarkdown, decoratedTheme, codeTheme)

    expect(plain).toContain('width:32px')
    expect(decorated).toContain('width:32px')
    expect(plain).toContain('font-size:27px')
    expect(decorated).toContain('font-size:27px')
    expect(decorated).toContain('border-bottom:1.5px dashed #b45309')
    expect(decorated).toContain('background:#b45309;border-radius:3px')
    expect(decorated).toContain('border-left:4px solid #b45309')
    expect(decorated).toContain('linear-gradient(transparent 58%,rgba(180,83,9,0.22) 0)')
    expect(decorated).not.toBe(plain)
    expect(validateWechatHtml(decorated).valid).toBe(true)
  })

  it('numbers footnotes and external links independently', () => {
    const html = renderMarkdown(
      '正文[^note] [外链](https://example.com)\n\n[^note]: 注释内容',
      theme('qiuhe'),
      codeTheme,
    )
    const text = html.replace(/<[^>]+>/g, '')
    expect(text).toContain('正文[1] 外链[1]')
    expect(text).toContain('[1] 外链：https://example.com')
    expect(text).toContain('[1] 注释内容')
    expect(text).not.toContain('外链[2]')
  })

  it('keeps HTML source code escaped without corrupting generated highlight spans', () => {
    const html = renderMarkdown('```html\n<span>1</span>\n```', theme('songyan'), codeTheme)

    expect(html).toContain('&lt;')
    expect(html).not.toContain('<<span')
    expect(validateWechatHtml(html).valid).toBe(true)
  })

  it('escapes custom ending text and table-of-contents titles', () => {
    const customized = theme('qiuhe')
    customized.componentOverrides = {
      tocMode: 'show',
      endMarkMode: 'show',
      endMarkText: '<img src=x onerror=alert(1)>',
    }
    const html = renderMarkdown(
      '# 标题\n\n## <script>alert(1)</script>\n\n正文\n\n## 第二节\n\n正文',
      customized,
      codeTheme,
    )

    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).not.toContain('<img src=x onerror=alert(1)>')
    expect(validateWechatHtml(html).valid).toBe(true)
  })
})

describe('renderMarkdown edge cases', () => {
  it('keeps nested list structure without flattening items', () => {
    const html = renderMarkdown(
      `- 一级 A
  - 二级 A1
    - 三级 A1a
  - 二级 A2
- 一级 B

1. 有序一
   1. 有序嵌套
2. 有序二`,
      theme('qiuhe'),
      codeTheme,
    )

    expect(validateWechatHtml(html).valid).toBe(true)
    const text = html.replace(/<[^>]+>/g, '')
    const order = [
      '一级 A',
      '二级 A1',
      '三级 A1a',
      '二级 A2',
      '一级 B',
      '有序一',
      '有序嵌套',
      '有序二',
    ].map((item) => text.indexOf(item))
    const keepsOrder = order.every((index, i, all) => {
      const previous = all[i - 1]
      return index >= 0 && (i === 0 || (previous !== undefined && index > previous))
    })
    expect(keepsOrder).toBe(true)
  })

  it('renders table alignment markers as cell alignment', () => {
    const html = renderMarkdown(
      `| 左 | 中 | 右 |
| :--- | :---: | ---: |
| a | b | c |`,
      theme('qiuhe'),
      codeTheme,
    )

    expect(validateWechatHtml(html).valid).toBe(true)
    expect(html).toContain('text-align:left')
    expect(html).toContain('text-align:center')
    expect(html).toContain('text-align:right')
    expect(html).toContain('<table style="width:100%;border-collapse:collapse;table-layout:fixed">')
  })

  it('parses inline markdown inside table cells', () => {
    const html = renderMarkdown(
      `| 名称 | 链接 |
| --- | --- |
| 官网 | [访问](https://example.com) |`,
      theme('qiuhe'),
      codeTheme,
    )

    expect(validateWechatHtml(html).valid).toBe(true)
    const text = html.replace(/<[^>]+>/g, '')
    expect(text).toContain('访问[1]')
    expect(text).toContain('[1] 访问：https://example.com')
  })

  it('contains an unclosed code fence without corrupting output', () => {
    const html = renderMarkdown('```ts\nconst x = 1\n\n末尾正文', theme('qiuhe'), codeTheme)

    expect(validateWechatHtml(html).valid).toBe(true)
    const text = html.replace(/<[^>]+>/g, '')
    expect(text.replace(/&#160;|&nbsp;/g, ' ')).toContain('const x = 1')
    expect(text).toContain('末尾正文')
  })

  it('renders an empty fenced code block without crashing', () => {
    const html = renderMarkdown('```\n```', theme('qiuhe'), codeTheme)

    expect(validateWechatHtml(html).valid).toBe(true)
    expect(html).toContain('min-height:1.7em')
  })

  it('keeps backticks inside fenced code as content, not as inline code', () => {
    const html = renderMarkdown('```js\nconst s = `tick`\n```', theme('qiuhe'), codeTheme)

    expect(validateWechatHtml(html).valid).toBe(true)
    const text = html.replace(/<[^>]+>/g, '')
    expect(text.replace(/&#160;|&nbsp;/g, ' ')).toContain('const s = `tick`')
  })

  it('renders inline images with titles, allows safe sources and blocks relative paths at the gate', () => {
    const html = renderMarkdown(
      '段内 ![带标题](https://example.com/a.png "备注") 图\n\n![危险](javascript:alert(1))\n\n![相对](../img/a.png)\n\n![本地](data:image/png;base64,iVBORw0KGgo=)',
      theme('qiuhe'),
      codeTheme,
    )

    expect(html).toContain('src="https://example.com/a.png"')
    expect(html).toContain('alt="带标题"')
    expect(html).toContain('src="../img/a.png"')
    expect(html).toContain('src="data:image/png;base64,')
    expect(html).not.toContain('src="javascript:')
    expect(html).toContain('![危险](javascript:alert(1))')

    // 门禁边界：绝对 http(s) 与受限 data:image 通过；相对路径渲染但复制预检拦截
    const safe = renderMarkdown(
      '![安全](https://example.com/a.png)\n\n![本地](data:image/png;base64,iVBORw0KGgo=)',
      theme('qiuhe'),
      codeTheme,
    )
    expect(validateWechatHtml(safe).valid).toBe(true)

    const relative = renderMarkdown('![相对](../img/a.png)', theme('qiuhe'), codeTheme)
    const gate = validateWechatHtml(relative)
    expect(gate.valid).toBe(false)
    expect(
      gate.issues.some((issue) => issue.level === 'danger' && issue.text.includes('img[src]')),
    ).toBe(true)
  })

  it('deduplicates external links and keeps unsafe link targets literal', () => {
    const html = renderMarkdown(
      '见 [官网](https://example.com "标题") 与 [官网](https://example.com) 和 [邮件](mailto:a@b.com)。[坏](javascript:alert(1))',
      theme('qiuhe'),
      codeTheme,
    )

    expect(validateWechatHtml(html).valid).toBe(true)
    const text = html.replace(/<[^>]+>/g, '')
    expect(text).toContain('官网[1]')
    expect(text).toContain('邮件[2]')
    expect(html.match(/<span leaf="">\[1\]<\/span><\/sup>/g)?.length).toBe(2)
    expect(html).not.toContain('<a ')
    expect(html).toContain('[坏](javascript:alert(1))')
  })

  it('renders h5/h6 headings as safe h4 visual headings and supports short GFM table separators', () => {
    const html = renderMarkdown(
      `##### 五级标题

###### 六级标题

| 列一 | 列二 | 列三 | 列四 |
| - | :-: | -: | :- |
| A | B | C | D |`,
      theme('qiuhe'),
      codeTheme,
    )

    expect(validateWechatHtml(html).valid).toBe(true)
    const text = html.replace(/<[^>]+>/g, '')
    expect(text).toContain('五级标题')
    expect(text).toContain('六级标题')
    expect(text).not.toContain('#####')
    expect(text).not.toContain('######')
    expect(html).toContain('<table style="width:100%;border-collapse:collapse;table-layout:auto">')
    expect(html).toContain('word-break:break-word;overflow-wrap:break-word')
    expect(html).toContain('text-align:center')
    expect(html).toContain('text-align:right')
  })

  it('renders task lists without double markers and supports lists inside blockquotes', () => {
    const html = renderMarkdown(
      `- [x] 已完成任务
- [ ] 待完成任务
- 普通条目

> 引用说明
> - 引用内列表一
> - 引用内列表二
> 1. 引用内步骤一`,
      theme('qiuhe'),
      codeTheme,
    )

    expect(validateWechatHtml(html).valid).toBe(true)
    expect(html).not.toContain('calc(')
    const text = html.replace(/<[^>]+>/g, '')
    expect(text).toContain('☑已完成任务')
    expect(text).toContain('☐待完成任务')
    expect(text).not.toContain('•☑')
    expect(text).not.toContain('• ☑')
    expect(text).not.toContain('•☐')
    expect(text).not.toContain('• ☐')
    expect(text).toContain('•普通条目')
    expect(text).toContain('•引用内列表一')
    expect(text).toContain('•引用内列表二')
    expect(text).toContain('01引用内步骤一')
    expect(text).not.toContain('- 引用内列表一')
  })

  it('adds progressive text-wrap:balance on covers and horizontal scroll without white-space:pre on code blocks', () => {
    const html = renderMarkdown(
      '# 这是一篇较长的封面标题\n\n```ts\nconst longLine = "a".repeat(120)\n```',
      theme('qiuhe'),
      codeTheme,
    )

    expect(validateWechatHtml(html).valid).toBe(true)
    expect(html).toContain('text-wrap:balance')
    expect(html).toContain('overflow-x:auto')
    expect(html).toContain('white-space:nowrap')
    expect(html).not.toMatch(/white-space\s*:\s*pre/i)
  })

  it.each(Object.keys(designThemes) as DesignThemeKey[])(
    'renderMarkdownWithMap is byte-identical to renderMarkdown with zero attribute pollution and 1:1 block anchors for %s',
    (key) => {
      const richDoc = `# 封面标题

::: lead 导语
第一段导语。
:::

## 第一节

段落一第一行
段落一第二行

> 引用内容
> - 引用条目

- 列表甲
  - 嵌套乙

## 第二节

| A | B |
| - | - |
| 1 | 2 |

\`\`\`ts
const x = 1
\`\`\`

![图一](https://example.com/1.png "一")
![图二](https://example.com/2.png "二")

## 第三节

含 [外链](https://example.com) 与脚注[^n]。

---

::: signature 署名人
签名
:::

[^n]: 注释内容`

      const t = theme(key)
      t.componentOverrides = { endMarkMode: 'show', endMarkText: '完' }
      const mapped = renderMarkdownWithMap(richDoc, t, codeTheme)
      const plain = renderMarkdown(richDoc, t, codeTheme)

      expect(mapped.html).toBe(plain)
      expect(mapped.html).not.toMatch(/\s(?:data-[a-z0-9-]+|id|class)=/i)
      expect(validateWechatHtml(mapped.html).valid).toBe(true)

      const root = parseFragment(mapped.html).childNodes.find(
        (node): node is DefaultTreeAdapterTypes.Element => 'tagName' in node,
      )
      expect(root).toBeDefined()
      const directElements = (root?.childNodes ?? []).filter(
        (node): node is DefaultTreeAdapterTypes.Element => 'tagName' in node,
      )
      expect(mapped.anchors.length).toBe(directElements.length)
      mapped.anchors.forEach((anchor, idx) => {
        expect(anchor.blockIndex).toBe(idx)
        expect(anchor.startLine).toBeGreaterThanOrEqual(1)
        expect(anchor.endLine).toBeGreaterThanOrEqual(anchor.startLine)
      })
      expect(mapped.anchors[0]).toEqual({
        blockIndex: 0,
        startLine: 1,
        endLine: 1,
        kind: 'cover',
      })
      expect(mapped.anchors.some((a) => a.kind === 'callout')).toBe(true)
      expect(mapped.anchors.some((a) => a.kind === 'heading')).toBe(true)
      expect(mapped.anchors.some((a) => a.kind === 'paragraph')).toBe(true)
      expect(mapped.anchors.some((a) => a.kind === 'blockquote')).toBe(true)
      expect(mapped.anchors.some((a) => a.kind === 'list')).toBe(true)
      expect(mapped.anchors.some((a) => a.kind === 'table')).toBe(true)
      expect(mapped.anchors.some((a) => a.kind === 'code')).toBe(true)
      expect(mapped.anchors.some((a) => a.kind === 'image')).toBe(true)
      expect(mapped.anchors.some((a) => a.kind === 'hr')).toBe(true)
      expect(mapped.anchors.some((a) => a.kind === 'footnotes')).toBe(true)
      expect(mapped.anchors[mapped.anchors.length - 1]?.kind).toBe('endMark')
    },
  )

  it('sanitizeHtmlText normalizes lone surrogates, NUL and strips disallowed control/noncharacters while preserving emoji', () => {
    const cleaned = sanitizeHtmlText(
      'a\uDC00\uDC00b\u0000c\u0007d\u007fe\u0085f\uFDD0g\uFFFEh\u{1FFFE}i\u{10FFFF}🎉𠮷',
    )
    expect(cleaned).toBe('a\uFFFD\uFFFDb\uFFFDcdefghi🎉𠮷')
  })

  it('prevents wide table headers (>= 4 cols) from hard-wrapping on 375px mobile preview while keeping WeChat HTML valid', () => {
    const wideTableMd = `| 项目 | 主题跟随 | 独立变体 | 微信后台表现 | 备注说明 |
| --- | :---: | :---: | --- | --- |
| 宽表 | 支持 | 保留 | 横向滑动正常 | 表头不断字 |`
    for (const key of ['qiuhe', 'renwen'] as const) {
      const html = renderMarkdown(wideTableMd, theme(key), codeTheme)
      expect(validateWechatHtml(html).valid).toBe(true)
      expect(html).toContain('table-layout:auto')
      const thMatches = [...html.matchAll(/<th\s+style="([^"]*)"/g)]
      expect(thMatches.length).toBe(5)
      for (const m of thMatches) {
        expect(m[1]).toContain('white-space:nowrap')
        expect(m[1]).toContain('min-width:88px')
      }
      const tdMatches = [...html.matchAll(/<td\s+style="([^"]*)"/g)]
      expect(tdMatches.length).toBe(5)
      for (const m of tdMatches) {
        expect(m[1]).toContain('min-width:88px')
        expect(m[1]).toContain('word-break:break-word')
      }
    }

    const narrowTableMd = `| 列一 | 列二 | 列三 |
| --- | --- | --- |
| 甲 | 乙 | 丙 |`
    const narrowHtml = renderMarkdown(narrowTableMd, theme('qiuhe'), codeTheme)
    expect(narrowHtml).toContain('table-layout:fixed')
    expect(narrowHtml).not.toContain('min-width:88px')
    expect(narrowHtml).not.toMatch(/<th\s+style="[^"]*white-space:nowrap/)
  })

  it('keeps footnote anchor startLine/endLine monotonic even when footnotes are defined before body text', () => {
    const earlyFootnoteMd = `# 标题

[^1]: 文首提前定义的注释内容

正文第一段引用[^1]。

正文第二段含 [外链](https://example.com)。

正文结尾段落。`
    const mapped = renderMarkdownWithMap(earlyFootnoteMd, theme('qiuhe'), codeTheme)
    expect(validateWechatHtml(mapped.html).valid).toBe(true)
    expect(mapped.anchors.length).toBeGreaterThanOrEqual(4)
    for (let i = 1; i < mapped.anchors.length; i += 1) {
      const prev = mapped.anchors[i - 1]!
      const curr = mapped.anchors[i]!
      expect(curr.startLine).toBeGreaterThanOrEqual(prev.startLine)
      expect(curr.endLine).toBeGreaterThanOrEqual(curr.startLine)
      expect(curr.endLine).toBeGreaterThanOrEqual(prev.endLine)
    }
    const footnoteAnchors = mapped.anchors.filter((a) => a.kind === 'footnotes')
    expect(footnoteAnchors.length).toBe(2)

    const earlyOnlyMd = `[^1]: 仅文首定义

第一段[^1]。

最后一段。`
    const mappedEarlyOnly = renderMarkdownWithMap(earlyOnlyMd, theme('renwen'), codeTheme)
    for (let i = 1; i < mappedEarlyOnly.anchors.length; i += 1) {
      expect(mappedEarlyOnly.anchors[i]!.startLine).toBeGreaterThanOrEqual(
        mappedEarlyOnly.anchors[i - 1]!.startLine,
      )
    }
    const lastFn = mappedEarlyOnly.anchors.find((a) => a.kind === 'footnotes')
    expect(lastFn?.startLine).toBe(5)
  })
})
