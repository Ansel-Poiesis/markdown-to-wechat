import { describe, expect, it } from 'vitest'
import { renderWechatMarkdown } from '@/services/wechatRenderer'

const photo = (i: number) => `![相片${i}](https://example.org/p${i}.png "")`
const render = (s: string) => {
  const result = renderWechatMarkdown(s, { theme: 'renwen' })
  expect(result.valid, JSON.stringify(result.issues)).toBe(true)
  return result.html
}

describe('人文排版与图组', () => {
  it('keeps the source heading, quote, note and signature without automatic furnishing', () => {
    const html = render(
      '# 原题\n\n::: lead\n题记。\n:::\n\n## 门口\n\n> 问句\n\n**转折**\n\n## 灯下\n\n## 归家\n\n::: signature\n作者\n:::',
    )
    expect(html).toContain('问句')
    expect(html).toContain('text-align:right')
    expect(html).toContain('margin:0 10px 20px')
    expect(html).toContain('line-height:2.1')
    expect(html).toContain('letter-spacing:0.8px')
    expect(html).toContain('color:#3b5e99')
    expect(html).not.toMatch(/本文目录|border-|>01<|>完<|linear-gradient/)
  })

  it('uses full width, respects explicit settings, preserves alt and suppresses file labels', () => {
    const { html, valid } = renderWechatMarkdown(`**原稿**\n\n${photo(0)}`, {
      theme: 'renwen',
      pageMargin: 0,
      lineHeight: 2.7,
      accent: '#4964e3',
    })
    expect(valid).toBe(true)
    expect(html).toContain('line-height:2.7')
    expect(html).toContain('padding:18px 0')
    expect(html).toContain('color:#4964e3')
    expect(html).toContain('width:100%')
    expect(html).toContain('alt="相片0"')
    expect(html).not.toContain('>相片0<')
  })

  it.each(['renwen', 'shuye', 'duizhao'] as const)(
    '%s gives vertical breathing room, aligns lead left and signature right, and keeps horizontal margins on non-image blocks',
    (theme) => {
      const margin = theme === 'renwen' ? 10 : theme === 'shuye' ? 16 : 14
      const doc = `# 标题测试

::: lead 导语
第一行导语文字，用来验证多行导语不再错位右对齐。
第二行导语文字。
:::

- 列表一
- 列表二

| 列A | 列B |
| --- | --- |
| 值1 | 值2 |

\`\`\`ts
const x = 1
\`\`\`

参考 [外链](https://example.com) 与脚注[^1]。

---

::: signature 落款
作者署名
:::

[^1]: 脚注说明`
      const result = renderWechatMarkdown(doc, { theme, endMark: 'show', endMarkText: '完' })
      expect(result.valid, JSON.stringify(result.issues)).toBe(true)
      expect(result.html).toContain('padding:18px 0')
      expect(result.html).not.toContain('overflow-wrap:anywhere')
      expect(result.html).not.toContain('box-sizing:border-box')
      expect(result.html).not.toContain('calc(')
      // Lead callout must be left-aligned with horizontal margin; signature stays right-aligned
      expect(result.html).toContain(`margin:0 ${margin}px 34px;text-align:left`)
      expect(result.html).toContain(`margin:34px ${margin}px;text-align:right`)
      // Table, list, code, hr, references, footnotes, endMark all carry horizontal margin
      expect(result.html).toContain(`margin:24px ${margin}px`)
      expect(result.html).toContain(`margin:0 ${margin}px 24px`)
      expect(result.html).toContain(`margin:0 ${margin}px 20px`)
      expect(result.html).toContain(`margin:36px ${margin}px`)
      expect(result.html).toContain(`margin:28px ${margin}px 0`)
      expect(result.html).toContain(`margin:20px ${margin}px 0`)
      expect(result.html).toContain(`margin:32px ${margin}px 8px`)
    },
  )

  it.each([1, 2, 3, 4])('keeps %i ordered images, pairing only a diptych or triptych', (n) => {
    const text = Array.from({ length: n }, (_, i) => photo(i)).join('\n')
    const html = render(text)
    expect([...html.matchAll(/alt="相片(\d+)"/g)].map((m) => Number(m[1]))).toEqual(
      Array.from({ length: n }, (_, i) => i),
    )
    expect(html.match(/width:50%/g)?.length ?? 0).toBe(n === 2 || n === 3 ? 2 : 0)
    expect(render(text.replaceAll('\n', '\n\n'))).not.toContain('width:50%')
    expect(renderWechatMarkdown(text, { theme: 'yuebai' }).html).not.toContain('width:50%')
  })

  it('ends a group before a quote and preserves explicit credit without treating it as markup', () => {
    const html = render(
      photo(1) +
        '\n' +
        photo(2) +
        '\n![第三张](https://example.org/p3.png "图 / <署名>")\n> 回到原文',
    )
    expect(html).toContain('margin-bottom:4px')
    expect(html).toContain('图 / &lt;署名&gt;')
    expect(html.indexOf('回到原文')).toBeGreaterThan(html.indexOf('图 / &lt;署名&gt;'))
  })

  it('does not absorb code examples or unsafe image paths', () => {
    const html = render(
      '~~~\n' + photo(1) + '\n~~~\n\n' + photo(2) + '\n![不安全](javascript:bad)\n\n正文。',
    )
    expect(html.match(/<img /g)).toHaveLength(1)
    expect(html).not.toContain('src="javascript:')
    expect(html).toContain('正文。')
  })
})
