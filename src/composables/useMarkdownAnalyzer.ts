import { computed, getCurrentScope, isRef, onScopeDispose, shallowRef, watch } from 'vue'
import type { MarkdownStats } from '@/types'
import {
  getInspectionWordCount,
  inspectMarkdown,
  readableText,
} from '@/utils/markdownInspection'

export interface MarkdownAnalysisOptions {
  debounceMs?: number
}

export function analyzeMarkdown(source: string): MarkdownStats {
  const inspection = inspectMarkdown(source || '')
  const markdown = inspection.prose
  const wordCount = getInspectionWordCount(inspection)
  return {
    wordCount,
    readingMinutes: Math.max(1, Math.ceil(wordCount / 420)),
    headings: (markdown.match(/^#{1,4}\s+.+$/gm) || []).length,
    images: (markdown.match(/!\[[^[\]\r\n]*]\([^()[\]\r\n]+\)/g) || []).length,
    links: (markdown.match(/(?<!!)\[[^[\]\r\n]+]\((https?:\/\/[^()[\]\r\n]+)\)/gi) || []).length,
    codeBlocks: inspection.codeBlocks.length,
    tableRows: (markdown.match(/^\s*\|.+\|\s*$/gm) || []).length,
    paragraphs: markdown.split(/\n{2,}/).filter((item) => readableText(item)).length,
  }
}

export function useMarkdownAnalyzer(
  markdownRef: { value: string },
  options: MarkdownAnalysisOptions = {},
) {
  const debounceMs = options.debounceMs ?? 0
  if (debounceMs > 0 && isRef(markdownRef) && getCurrentScope()) {
    const settled = shallowRef(markdownRef.value || '')
    let timer: ReturnType<typeof setTimeout> | undefined

    const flush = () => {
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
      settled.value = markdownRef.value || ''
    }

    watch(
      markdownRef,
      () => {
        if (timer !== undefined) clearTimeout(timer)
        timer = setTimeout(flush, debounceMs)
      },
      { flush: 'sync' },
    )
    onScopeDispose(() => {
      if (timer !== undefined) clearTimeout(timer)
    })

    const stats = computed<MarkdownStats>(() => analyzeMarkdown(settled.value))
    return { stats, flush }
  }

  const stats = computed<MarkdownStats>(() => analyzeMarkdown(markdownRef.value || ''))
  return { stats, flush: () => undefined }
}
