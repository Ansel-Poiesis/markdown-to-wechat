import { computed, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computeFormatDiffSummary, useAiFormatting } from '@/composables/useAiFormatting'

describe('useAiFormatting', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('applies a complete result once and restores the original on undo', async () => {
    const content = ref('原文')
    const applyContent = vi.fn((value: string) => {
      content.value = value
    })
    const formatting = useAiFormatting({
      content: computed(() => content.value),
      applyContent,
      formatClient: vi.fn(async (_source, options) => {
        options.onProgress(3)
        return '排版后'
      }),
    })

    await formatting.confirmFormat('test-key')
    expect(applyContent).toHaveBeenCalledTimes(1)
    expect(content.value).toBe('排版后')
    expect(formatting.canUndo.value).toBe(true)

    formatting.undoFormat()
    expect(content.value).toBe('原文')
    expect(formatting.canUndo.value).toBe(false)
  })

  it('keeps the original content when formatting fails', async () => {
    const content = ref('原文')
    const applyContent = vi.fn()
    const formatting = useAiFormatting({
      content: computed(() => content.value),
      applyContent,
      formatClient: vi.fn(async () => {
        throw new Error('响应未完整结束')
      }),
    })

    await formatting.confirmFormat('test-key')
    expect(applyContent).not.toHaveBeenCalled()
    expect(content.value).toBe('原文')
    expect(formatting.canUndo.value).toBe(false)
  })

  it('clears cached session API keys and exposes structured anti-hallucination diff summary', async () => {
    const original =
      '2024 年营收增长 38.5%，详见 [官网](https://example.com/report)。\n\n第二段说明。'
    const formatted =
      '## 摘要\n\n1. 2025 年营收增长 38.5%，详见 [镜像](https://hallucinated.invalid/x)。\n\n第二段说明。'
    const content = ref(original)
    const formatting = useAiFormatting({
      content: computed(() => content.value),
      applyContent: (value) => {
        content.value = value
      },
      formatClient: vi.fn(async () => formatted),
    })

    expect(formatting.requiresApiKey.value).toBe(true)
    expect(formatting.hasBrowserApiKey.value).toBe(false)
    await formatting.confirmFormat('session-secret-key')
    expect(formatting.requiresApiKey.value).toBe(false)
    expect(formatting.hasBrowserApiKey.value).toBe(true)

    expect(formatting.formatDiffSummary.value).toMatchObject({
      paragraphDelta: 1,
      missingNumbers: ['2024'],
      addedNumbers: ['2025'],
      missingUrls: ['https://example.com/report'],
      addedUrls: ['https://hallucinated.invalid/x'],
      hasSuspiciousChanges: true,
    })

    formatting.clearBrowserApiKey()
    expect(formatting.hasBrowserApiKey.value).toBe(false)
    expect(formatting.requiresApiKey.value).toBe(true)

    formatting.undoFormat()
    expect(formatting.formatDiffSummary.value).toBeNull()

    const cleanSummary = computeFormatDiffSummary(
      '第一段 2026 年增长 15%。\n\n第二段。',
      '## 标题\n\n1. 第一段 2026 年增长 15%。\n\n2. 第二段。',
    )
    expect(cleanSummary.addedNumbers).toEqual([])
    expect(cleanSummary.missingNumbers).toEqual([])
    expect(cleanSummary.hasSuspiciousChanges).toBe(false)
  })
})
