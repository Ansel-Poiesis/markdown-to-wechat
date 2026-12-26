import { effectScope, computed, nextTick, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { usePreviewContent } from './usePreviewContent'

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
