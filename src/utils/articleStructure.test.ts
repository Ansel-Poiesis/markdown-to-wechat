import { describe, expect, it } from 'vitest'
import { analyzeArticle, stripInlineMarkdown } from '@/utils/articleStructure'

describe('analyzeArticle', () => {
  it('keeps unmatched bracket headings literal and strips balanced link destinations', () => {
    const source = '['.repeat(100000)
    expect(analyzeArticle('# ' + source).title).toBe(source)
    expect(
      stripInlineMarkdown(
        '**title** [a](https://example.com/a_(b)) ![image](https://example.com/a.png)',
      ),
    ).toBe('title a image')
  })
  it('extracts article-level structure without reading headings inside code blocks', () => {
    const document = analyzeArticle(`# 主标题

## 第一章

\`\`\`md
## 不是章节
\`\`\`

### 小节

## 第二章`)

    expect(document.title).toBe('主标题')
    expect(document.sectionCount).toBe(2)
    expect(document.headings.map((heading) => heading.text)).toEqual([
      '主标题',
      '第一章',
      '小节',
      '第二章',
    ])
    expect(document.hasCode).toBe(true)
  })

  it('excludes fenced code blocks from hasImages and hasTables and recognizes h5/h6 headings', () => {
    const codeOnly = analyzeArticle(`# 仅代码

\`\`\`md
![示例图](https://example.com/a.png)

| 列一 | 列二 |
| --- | --- |
| A | B |
\`\`\`

##### 五级标题

###### 六级标题`)

    expect(codeOnly.hasCode).toBe(true)
    expect(codeOnly.hasImages).toBe(false)
    expect(codeOnly.hasTables).toBe(false)
    expect(codeOnly.headings.map((h) => [h.level, h.text])).toEqual([
      [1, '仅代码'],
      [5, '五级标题'],
      [6, '六级标题'],
    ])

    const withReal = analyzeArticle(`![实图](https://example.com/real.png)\n\n| A | B |\n| - | - |\n| 1 | 2 |`)
    expect(withReal.hasImages).toBe(true)
    expect(withReal.hasTables).toBe(true)
  })
})
