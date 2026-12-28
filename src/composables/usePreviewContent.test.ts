import { effectScope, computed, nextTick, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import * as wechatRenderer from '@/services/wechatRenderer'
import { usePreviewContent } from './usePreviewContent'

afterEach(() => vi.restoreAllMocks())

it('coalesces revisions and flushes the latest text for immediate actions and document switches', async () => {
  vi.useFakeTimers()
  const scope = effectScope()
  try {
    const content = ref('original')
    const id = ref(1)
    const { previewContent, flushPreview } = scope.run(() => usePreviewContent(content, () => id.value))!
    const render = vi.fn((text: string) => text)
    const result = computed(() => render(previewContent.value))
    for (const value of ['a', 'ab', 'abc']) {
      content.value = value
      expect(result.value).toBe('original')
    }
    vi.advanceTimersByTime(80)
    expect(result.value).toBe('abc')
    expect(render).toHaveBeenCalledTimes(2)
    content.value = 'immediate copy'
    flushPreview()
    expect(result.value).toBe(content.value)
    content.value = 'pending edit'
    id.value++
    content.value = 'other draft'
    await nextTick()
    expect(result.value).toBe('other draft')
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    scope.stop()
    vi.useRealTimers()
  }
})

it('exposes anchors lazily from renderWechatMarkdown without breaking when anchors is absent', () => {
  const scope = effectScope()
  try {
    const content = ref('# 标题\n\n正文段落')
    const id = ref<number | null>(1)
    const { anchors, flushPreview } = scope.run(() => usePreviewContent(content, () => id.value))!

    expect(Array.isArray(anchors.value)).toBe(true)

    const sampleAnchors = [
      { blockIndex: 0, startLine: 1, endLine: 1, kind: 'heading' as const },
      { blockIndex: 1, startLine: 3, endLine: 3, kind: 'paragraph' as const },
    ]
    vi.spyOn(wechatRenderer, 'renderWechatMarkdown').mockReturnValue({
      html: '<section></section>',
      valid: true,
      issues: [],
      options: wechatRenderer.DEFAULT_RENDER_WECHAT_OPTIONS,
      anchors: sampleAnchors,
    } as ReturnType<typeof wechatRenderer.renderWechatMarkdown>)

    content.value = '# 新标题\n\n新正文'
    flushPreview()
    expect(anchors.value).toEqual(sampleAnchors)

    content.value = '   '
    flushPreview()
    expect(anchors.value).toEqual([])
  } finally {
    scope.stop()
  }
})
