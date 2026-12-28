import {
  computed,
  getCurrentInstance,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type ComputedRef,
} from 'vue'
import { useUiStore } from '@/stores/ui'
import { mimoFormatStream } from '@/composables/useMimoStream'
import { stripEmbeddedDataUrls } from '@/utils/draftSearch'
import {
  getInspectionWordCount,
  inspectMarkdown,
  readableText,
} from '@/utils/markdownInspection'

interface UseAiFormattingOptions {
  content: ComputedRef<string>
  documentId?: ComputedRef<unknown>
  applyContent: (value: string) => void
  onApplied?: () => void
  onUndone?: () => void
  formatClient?: typeof mimoFormatStream
}

interface UndoSnapshot {
  original: string
  formatted: string
}

export interface FormatDiffSummary {
  originalWordCount: number
  formattedWordCount: number
  wordDelta: number
  originalParagraphs: number
  formattedParagraphs: number
  paragraphDelta: number
  addedNumbers: string[]
  missingNumbers: string[]
  addedUrls: string[]
  missingUrls: string[]
  hasSuspiciousChanges: boolean
}

const URL_EXTRACT_RE = /https?:\/\/[^\s<>()[\]"'。，、；：！？]+/gi
const STANDALONE_NUMBER_RE = /(?<![A-Za-z0-9_])(\d+(?:,\d{3})*(?:\.\d+)?%?)(?![A-Za-z0-9_])/g

function extractExternalUrls(markdown: string): string[] {
  const cleaned = stripEmbeddedDataUrls(markdown)
  const seen = new Set<string>()
  const result: string[] = []
  for (const match of cleaned.matchAll(URL_EXTRACT_RE)) {
    const url = match[0].replace(/[.,;:!?]+$/, '')
    if (url && !seen.has(url)) {
      seen.add(url)
      result.push(url)
    }
  }
  return result
}

function extractStandaloneNumbers(prose: string): string[] {
  const cleaned = stripEmbeddedDataUrls(prose)
    .replace(URL_EXTRACT_RE, ' ')
    .replace(/^\s*\d+[.)]\s+/gm, ' ')
    .replace(/\[\^\d+\]/g, ' ')
  const seen = new Set<string>()
  const result: string[] = []
  for (const match of cleaned.matchAll(STANDALONE_NUMBER_RE)) {
    const token = match[1]
    if (token && !seen.has(token)) {
      seen.add(token)
      result.push(token)
    }
  }
  return result
}

export function computeFormatDiffSummary(original: string, formatted: string): FormatDiffSummary {
  const originalInspection = inspectMarkdown(original || '')
  const formattedInspection = inspectMarkdown(formatted || '')
  const originalWordCount = getInspectionWordCount(originalInspection)
  const formattedWordCount = getInspectionWordCount(formattedInspection)
  const wordDelta = formattedWordCount - originalWordCount

  const originalParagraphs = originalInspection.prose
    .split(/\n{2,}/)
    .filter((item) => readableText(item)).length
  const formattedParagraphs = formattedInspection.prose
    .split(/\n{2,}/)
    .filter((item) => readableText(item)).length
  const paragraphDelta = formattedParagraphs - originalParagraphs

  const originalNumbers = extractStandaloneNumbers(originalInspection.prose)
  const formattedNumbers = extractStandaloneNumbers(formattedInspection.prose)
  const originalNumberSet = new Set(originalNumbers)
  const formattedNumberSet = new Set(formattedNumbers)
  const addedNumbers = formattedNumbers.filter((item) => !originalNumberSet.has(item))
  const missingNumbers = originalNumbers.filter((item) => !formattedNumberSet.has(item))

  const originalUrls = extractExternalUrls(originalInspection.prose)
  const formattedUrls = extractExternalUrls(formattedInspection.prose)
  const originalUrlSet = new Set(originalUrls)
  const formattedUrlSet = new Set(formattedUrls)
  const addedUrls = formattedUrls.filter((item) => !originalUrlSet.has(item))
  const missingUrls = originalUrls.filter((item) => !formattedUrlSet.has(item))

  const largeWordShift =
    Math.abs(wordDelta) > Math.max(20, Math.round(originalWordCount * 0.15))

  return {
    originalWordCount,
    formattedWordCount,
    wordDelta,
    originalParagraphs,
    formattedParagraphs,
    paragraphDelta,
    addedNumbers,
    missingNumbers,
    addedUrls,
    missingUrls,
    hasSuspiciousChanges:
      addedNumbers.length > 0 ||
      missingNumbers.length > 0 ||
      addedUrls.length > 0 ||
      missingUrls.length > 0 ||
      largeWordShift,
  }
}

export function useAiFormatting(options: UseAiFormattingOptions) {
  const ui = useUiStore()
  const confirmOpen = ref(false)
  const formatLoading = ref(false)
  const electronCredentialAvailable = ref(false)
  const browserApiKey = ref('')
  const progressCharacters = ref(0)
  const undoSnapshot = ref<UndoSnapshot | null>(null)
  let formatAbort: AbortController | null = null
  let contentRevision = 0
  watch(
    options.content,
    () => {
      contentRevision += 1
    },
    { flush: 'sync' },
  )
  if (options.documentId) {
    watch(
      options.documentId,
      () => {
        formatAbort?.abort()
        undoSnapshot.value = null
        confirmOpen.value = false
      },
      { flush: 'sync' },
    )
  }

  const requiresApiKey = computed(() => !electronCredentialAvailable.value && !browserApiKey.value)
  const hasBrowserApiKey = computed(() => Boolean(browserApiKey.value))
  const canUndo = computed(() =>
    Boolean(undoSnapshot.value && options.content.value === undoSnapshot.value.formatted),
  )
  const formatDiffSummary = computed<FormatDiffSummary | null>(() => {
    const snapshot = undoSnapshot.value
    if (!snapshot || !canUndo.value) return null
    return computeFormatDiffSummary(snapshot.original, snapshot.formatted)
  })

  function clearBrowserApiKey() {
    browserApiKey.value = ''
  }

  if (typeof window !== 'undefined' && getCurrentInstance()) {
    onBeforeUnmount(() => formatAbort?.abort())
    onMounted(async () => {
      if (!window.electronAPI?.getMimoStatus) return
      try {
        const status = await window.electronAPI.getMimoStatus()
        electronCredentialAvailable.value = status.configured
      } catch {
        electronCredentialAvailable.value = false
      }
    })
  }

  function requestFormat() {
    if (formatLoading.value) return
    if (!options.content.value.trim()) {
      ui.showToast('请先输入需要排版的内容', 'error')
      return
    }
    confirmOpen.value = true
  }

  function closeConfirm() {
    if (!formatLoading.value) confirmOpen.value = false
  }

  async function confirmFormat(apiKey = '') {
    if (formatLoading.value) return
    const resolvedKey = apiKey.trim() || browserApiKey.value
    if (!electronCredentialAvailable.value && !resolvedKey) {
      ui.showToast('请先输入 MiMo API Key', 'error')
      return
    }
    const original = options.content.value
    if (!original.trim()) return
    const originalRevision = contentRevision
    confirmOpen.value = false
    formatLoading.value = true
    progressCharacters.value = 0
    const controller = new AbortController()
    formatAbort = controller
    try {
      const formatted = await (options.formatClient || mimoFormatStream)(original, {
        apiKey: resolvedKey,
        signal: controller.signal,
        onProgress: (characters) => {
          if (!controller.signal.aborted) progressCharacters.value = characters
        },
      })
      if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError')
      if (contentRevision !== originalRevision || options.content.value !== original) {
        ui.showToast('正文已在排版期间修改，保留当前内容，请重新排版', 'info')
        return
      }
      if (!formatted.trim()) throw new Error('辅助排版没有返回有效内容')
      undoSnapshot.value = { original, formatted }
      if (resolvedKey) browserApiKey.value = resolvedKey
      options.applyContent(formatted)
      options.onApplied?.()
      ui.showToast('已完成辅助排版，可撤销', 'success')
    } catch (error: unknown) {
      if (controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
        ui.showToast('已取消排版，原文未改动', 'info')
      } else {
        const message = error instanceof Error ? error.message : '排版服务异常'
        if (/\b(401|403)\b/.test(message)) browserApiKey.value = ''
        ui.showToast(message, 'error')
      }
    } finally {
      formatLoading.value = false
      formatAbort = null
    }
  }

  function cancelFormat() {
    formatAbort?.abort()
  }

  function undoFormat() {
    const snapshot = undoSnapshot.value
    if (!snapshot || options.content.value !== snapshot.formatted) {
      undoSnapshot.value = null
      ui.showToast('正文已继续修改，无法安全撤销排版', 'error')
      return
    }
    options.applyContent(snapshot.original)
    undoSnapshot.value = null
    options.onUndone?.()
    ui.showToast('已撤销辅助排版', 'info')
  }

  return {
    confirmOpen,
    formatLoading,
    progressCharacters,
    requiresApiKey,
    hasBrowserApiKey,
    canUndo,
    formatDiffSummary,
    requestFormat,
    closeConfirm,
    confirmFormat,
    cancelFormat,
    undoFormat,
    clearBrowserApiKey,
  }
}
