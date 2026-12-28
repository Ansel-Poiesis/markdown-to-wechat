import { effectScope, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import {
  EMBEDDED_IMAGE_SIZE_HINT_THRESHOLD,
  useMarkdownWarnings,
} from '@/composables/useMarkdownWarnings'

describe('useMarkdownWarnings', () => {
  it('keeps relative images blocking but treats embedded images as reviewable', () => {
    const relative = useMarkdownWarnings({ value: '![图](./image.png)' }).warnings.value
    const embedded = useMarkdownWarnings({
      value: '![图](data:image/png;base64,AAAA)',
    }).warnings.value

    expect(relative.some((warning) => warning.level === 'danger')).toBe(true)
    expect(embedded.some((warning) => warning.level === 'danger')).toBe(false)
    expect(embedded.some((warning) => warning.type === 'embeddedImage')).toBe(true)
  })

  it('does not falsely trigger longLine for normal Chinese prose, base64 images, or pure URLs', () => {
    const normalChineseParagraph = '这是一段正常的中文自然段排版测试，没有人为插入任何换行符。'.repeat(
      10,
    ) // ~280 Chinese chars
    const base64Line = `![大图](data:image/jpeg;base64,${'A'.repeat(20_000)})`
    const pureUrlLine = `https://example.com/${'segment/'.repeat(40)}article.html`
    const inlineLinkLine = `参考资料请阅读 [完整技术文档说明](https://example.com/${'path/'.repeat(50)}) 了解更多。`

    const warnings = useMarkdownWarnings({
      value: [normalChineseParagraph, '', base64Line, '', pureUrlLine, '', inlineLinkLine].join(
        '\n',
      ),
    }).warnings.value

    expect(warnings.some((w) => w.type === 'longLine')).toBe(false)
  })

  it('flags abnormal unbroken ASCII runs and >2000-char lines with exact 1-based line numbers', () => {
    const unbrokenAscii = `# 标题\n\n正常段落\n\n${'x'.repeat(240)}`
    const asciiWarnings = useMarkdownWarnings({ value: unbrokenAscii }).warnings.value
    expect(asciiWarnings).toContainEqual(
      expect.objectContaining({ type: 'longLine', level: 'warn', line: 5 }),
    )

    const wallOfText = `# 标题\n\n${'中'.repeat(2050)}`
    const wallWarnings = useMarkdownWarnings({ value: wallOfText }).warnings.value
    expect(wallWarnings).toContainEqual(
      expect.objectContaining({ type: 'longLine', level: 'warn', line: 3 }),
    )
  })

  it('emits a gentle embeddedImage size hint when total embedded Base64 exceeds 3,000,000 chars', () => {
    const small = `![小图](data:image/jpeg;base64,${'A'.repeat(10_000)})`
    const smallEmbedded = useMarkdownWarnings({ value: small }).warnings.value.filter(
      (w) => w.type === 'embeddedImage',
    )
    expect(smallEmbedded).toHaveLength(1)

    const huge = [
      `![图一](data:image/jpeg;base64,${'A'.repeat(Math.ceil(EMBEDDED_IMAGE_SIZE_HINT_THRESHOLD / 2) + 100)})`,
      `![图二](data:image/jpeg;base64,${'B'.repeat(Math.ceil(EMBEDDED_IMAGE_SIZE_HINT_THRESHOLD / 2) + 100)})`,
    ].join('\n\n')
    const hugeWarnings = useMarkdownWarnings({ value: huge }).warnings.value
    expect(hugeWarnings.some((w) => w.level === 'danger')).toBe(false)
    expect(hugeWarnings).toContainEqual(
      expect.objectContaining({
        type: 'embeddedImage',
        level: 'info',
        line: 1,
        text: expect.stringContaining('MB'),
      }),
    )
  })

  it('attaches accurate 1-based line numbers and supports debounced evaluation', () => {
    const doc = [
      '# 主标题',
      '',
      '# 重复主标题',
      '##### 五级标题',
      '[空链接]()',
      '![本地](./a.png)',
      '```ts',
      'const unclosed = true',
    ].join('\n')
    const warnings = useMarkdownWarnings({ value: doc }).warnings.value
    expect(warnings).toContainEqual(expect.objectContaining({ type: 'multiH1', line: 3 }))
    expect(warnings).toContainEqual(expect.objectContaining({ type: 'deepHeading', line: 4 }))
    expect(warnings).toContainEqual(expect.objectContaining({ type: 'emptyLink', line: 5 }))
    expect(warnings).toContainEqual(expect.objectContaining({ type: 'localImage', line: 6 }))
    expect(warnings).toContainEqual(expect.objectContaining({ type: 'unclosedCode', line: 7 }))

    vi.useFakeTimers()
    const scope = effectScope()
    try {
      const source = ref('# 正常')
      const state = scope.run(() => useMarkdownWarnings(source, { debounceMs: 120 }))!
      expect(state.warnings.value).toEqual([])
      source.value = '[空]()'
      expect(state.warnings.value).toEqual([])
      vi.advanceTimersByTime(120)
      expect(state.warnings.value).toContainEqual(
        expect.objectContaining({ type: 'emptyLink', line: 1 }),
      )
    } finally {
      scope.stop()
      vi.useRealTimers()
    }
  })
})
