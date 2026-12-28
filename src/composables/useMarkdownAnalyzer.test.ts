import { effectScope, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { useMarkdownAnalyzer } from './useMarkdownAnalyzer'
import { useMarkdownWarnings } from './useMarkdownWarnings'
import { inspectMarkdown } from '@/utils/markdownInspection'

describe('Markdown inspection matches fenced rendering', () => {
  const example = '# 标题\n\n````md\n# 示例标题\n![示例](./missing.png)\n[空链接]()\n```\n````\n\n正文'

  it('handles repeated unmatched link and image openers without scanning every suffix', () => {
    for (const value of ['['.repeat(100_000), '!['.repeat(50_000), '[x]('.repeat(25_000)]) {
      expect(useMarkdownAnalyzer({ value }).stats.value.links).toBe(0)
      expect(useMarkdownWarnings({ value }).warnings.value.some((w) => w.level === 'danger')).toBe(false)
    }
  })

  it('does not block copying literal Markdown examples inside longer fences', () => {
    expect(useMarkdownWarnings({ value: example }).warnings.value).toEqual([])
    expect(useMarkdownAnalyzer({ value: example }).stats.value).toMatchObject({
      headings: 1, images: 0, links: 0, codeBlocks: 1, wordCount: 4,
    })
  })

  it('recognizes tilde fences and a mismatched or short closing fence', () => {
    for (const value of ['~~~\n# 示例\n~~~', '````\n```\n````']) {
      expect(useMarkdownWarnings({ value }).warnings.value).toEqual([])
    }
    for (const value of ['~~~\n```', '````\n```']) {
      expect(useMarkdownWarnings({ value }).warnings.value).toContainEqual(
        expect.objectContaining({ type: 'unclosedCode', level: 'danger' }),
      )
    }
  })

  it('does not count image addresses as footnote links', () => {
    expect(useMarkdownWarnings({ value: '![图](https://example.com/image.png)' }).warnings.value)
      .not.toContainEqual(expect.objectContaining({ type: 'externalLink' }))
  })

  it('shares cached inspectMarkdown results and supports optional debounced evaluation', () => {
    const sample = '# 共享缓存\n\n第一段文字。\n\n```ts\nconst x = 1\n```'
    expect(inspectMarkdown(sample)).toBe(inspectMarkdown(sample))

    vi.useFakeTimers()
    const scope = effectScope()
    try {
      const source = ref('# 初始')
      const analyzer = scope.run(() => useMarkdownAnalyzer(source, { debounceMs: 120 }))!
      expect(analyzer.stats.value.headings).toBe(1)

      source.value = '# 初始\n\n## 新增小节'
      expect(analyzer.stats.value.headings).toBe(1)

      vi.advanceTimersByTime(120)
      expect(analyzer.stats.value.headings).toBe(2)

      source.value = '# 初始\n\n## 新增小节\n\n### 立即刷新'
      analyzer.flush()
      expect(analyzer.stats.value.headings).toBe(3)
    } finally {
      scope.stop()
      vi.useRealTimers()
    }
  })
})
