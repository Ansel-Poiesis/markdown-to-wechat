import { closingCodeFence, openingCodeFence, type CodeFence } from '@/utils/articleStructure'

export interface CodeBlockInfo {
  content: string
  startLine: number
  lineCount: number
}

export interface MarkdownInspection {
  prose: string
  proseLines: string[]
  codeBlocks: string[]
  codeBlockInfos: CodeBlockInfo[]
  unclosedCode: boolean
  unclosedCodeLine?: number
}

const INSPECTION_CACHE_LIMIT = 4
const inspectionCache = new Map<string, MarkdownInspection>()
const wordCountCache = new WeakMap<MarkdownInspection, number>()

/** Share the renderer's fence rules so examples cannot trigger document-level warnings. */
export function inspectMarkdown(markdown: string): MarkdownInspection {
  const cached = inspectionCache.get(markdown)
  if (cached) return cached

  const proseLines: string[] = []
  const codeBlocks: string[] = []
  const codeBlockInfos: CodeBlockInfo[] = []
  let fence: CodeFence | undefined
  let fenceStartLine = 0
  let block: string[] = []
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!
    const lineNumber = i + 1
    if (fence) {
      block.push(line)
      proseLines.push('')
      if (closingCodeFence(line, fence)) {
        const content = block.join('\n')
        codeBlocks.push(content)
        codeBlockInfos.push({ content, startLine: fenceStartLine, lineCount: block.length })
        fence = undefined
        fenceStartLine = 0
        block = []
      }
    } else {
      fence = openingCodeFence(line)
      if (fence) {
        fenceStartLine = lineNumber
        block = [line]
        proseLines.push('')
      } else {
        proseLines.push(line)
      }
    }
  }
  if (fence) {
    const content = block.join('\n')
    codeBlocks.push(content)
    codeBlockInfos.push({ content, startLine: fenceStartLine, lineCount: block.length })
  }

  const result: MarkdownInspection = {
    prose: proseLines.join('\n'),
    proseLines,
    codeBlocks,
    codeBlockInfos,
    unclosedCode: Boolean(fence),
    unclosedCodeLine: fence ? fenceStartLine : undefined,
  }
  if (inspectionCache.size >= INSPECTION_CACHE_LIMIT) {
    const oldest = inspectionCache.keys().next().value
    if (oldest !== undefined) inspectionCache.delete(oldest)
  }
  inspectionCache.set(markdown, result)
  return result
}

export function readableText(markdown: string): string {
  return markdown
    .replace(/!\[[^[\]\r\n]*]\([^()[\]\r\n]+\)/g, ' ')
    .replace(/\[([^[\]\r\n]+)]\([^()[\]\r\n]+\)/g, '$1')
    .replace(/[#>*_`~\-|[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function countReadableWords(text: string): number {
  const chinese = text.match(/[一-鿿]/g) || []
  const latin = text.replace(/[一-鿿]/g, ' ').match(/[A-Za-z0-9]+(?:[-'][A-Za-z0-9]+)*/g) || []
  return chinese.length + latin.length
}

export function getInspectionWordCount(inspection: MarkdownInspection): number {
  const cached = wordCountCache.get(inspection)
  if (cached !== undefined) return cached
  const count = countReadableWords(readableText(inspection.prose))
  wordCountCache.set(inspection, count)
  return count
}
