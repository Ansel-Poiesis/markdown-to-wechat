import { computed, onScopeDispose, shallowRef, watch, type Ref } from 'vue'
import { renderWechatMarkdown, type RenderWechatOptions } from '@/services/wechatRenderer'
import type { BlockLineAnchor } from '@/types'

export interface UsePreviewContentOptions {
  debounceMs?: number
  renderOptions?: () => RenderWechatOptions | undefined
}

function readResultAnchors(result: unknown): BlockLineAnchor[] {
  if (
    result &&
    typeof result === 'object' &&
    'anchors' in result &&
    Array.isArray((result as { anchors?: unknown }).anchors)
  ) {
    return (result as { anchors: BlockLineAnchor[] }).anchors
  }
  return []
}

// Keep persistence synchronous and publish at most one preview per input window.
export function usePreviewContent(
  content: Ref<string>,
  draftId: () => number | null,
  options: UsePreviewContentOptions = {},
) {
  const previewContent = shallowRef(content.value)
  const delayMs = options.debounceMs ?? 80
  let timer: ReturnType<typeof setTimeout> | undefined

  function flushPreview() {
    clearTimeout(timer)
    timer = undefined
    previewContent.value = content.value
  }

  const anchors = computed<BlockLineAnchor[]>(() => {
    const source = previewContent.value
    if (!source.trim()) return []
    try {
      const result = renderWechatMarkdown(source, options.renderOptions?.())
      return readResultAnchors(result)
    } catch {
      return []
    }
  })

  watch(
    content,
    () => {
      if (timer === undefined) timer = setTimeout(flushPreview, delayMs)
    },
    { flush: 'sync' },
  )
  watch(draftId, flushPreview)
  onScopeDispose(() => clearTimeout(timer))
  return { previewContent, flushPreview, anchors }
}
