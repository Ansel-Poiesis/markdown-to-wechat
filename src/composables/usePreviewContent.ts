import { onScopeDispose, shallowRef, watch, type Ref } from 'vue'

// Keep persistence synchronous and publish at most one preview per input window.
export function usePreviewContent(content: Ref<string>, draftId: () => number | null) {
  const previewContent = shallowRef(content.value)
  let timer: ReturnType<typeof setTimeout> | undefined

  function flushPreview() {
    clearTimeout(timer)
    timer = undefined
    previewContent.value = content.value
  }

  watch(
    content,
    () => {
      if (timer === undefined) timer = setTimeout(flushPreview, 80)
    },
    { flush: 'sync' },
  )
  watch(draftId, flushPreview)
  onScopeDispose(() => clearTimeout(timer))
  return { previewContent, flushPreview }
}
