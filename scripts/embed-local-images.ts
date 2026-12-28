import { lstat, open, realpath, stat, type FileHandle } from 'node:fs/promises'
import { dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { parseFragment, serialize, type DefaultTreeAdapterTypes } from 'parse5'
import type { RenderWechatResult } from '@/services/wechatRenderer'
import { validateWechatHtml } from '@/utils/wechatHtml'
import {
  extensionMatchesImageFormat,
  inspectImageHeader,
  InvalidImageError,
} from './lib/image-guard'
import {
  assertInsideRoot,
  assertNoSymlinkAncestors,
  assertSafeLocalPath,
  assertSafeRelativePath,
  UnsafePathError,
} from './lib/path-guard'

const MiB = 1024 * 1024
export const MAX_SINGLE_IMAGE_BYTES = 10 * MiB
export const MAX_TOTAL_IMAGE_BYTES = 32 * MiB
export const MAX_EMBEDDED_HTML_CHARS = 36 * MiB

export interface EmbedLocalImagesOptions {
  maxHtmlChars?: number
}

// Only image elements emitted by the renderer are eligible. Never resolve HTTP or data URLs.
function localImage(root: string, src: string): string {
  const raw = src.split(/[?#]/, 1)[0] ?? ''
  let decoded: string
  try {
    decoded = decodeURIComponent(raw)
  } catch (error) {
    if (error instanceof URIError) {
      throw new Error('配图路径 URL 编码无效：' + src)
    }
    throw error
  }
  const parts = decoded.split('/')
  if (
    !decoded ||
    isAbsolute(decoded) ||
    /[:\\]/.test(decoded) ||
    decoded.includes('\0') ||
    parts.includes('..')
  ) {
    throw new Error('配图只能使用原稿目录内的相对路径：' + src)
  }
  try {
    assertSafeRelativePath(decoded)
    const candidate = join(root, ...parts.filter((part) => part && part !== '.'))
    return assertInsideRoot(root, candidate)
  } catch (error) {
    if (error instanceof UnsafePathError) {
      throw new Error(`${error.message}（${src}）`)
    }
    throw error
  }
}

async function readFull(handle: FileHandle, size: number, src: string): Promise<Buffer> {
  const bytes = Buffer.alloc(size)
  let offset = 0
  while (offset < size) {
    const { bytesRead } = await handle.read(bytes, offset, size - offset, offset)
    if (bytesRead === 0) throw new Error('未能完整读取配图：' + src)
    offset += bytesRead
  }
  return bytes
}

// Match the file type and strict container structure before including the original bytes.
function imageType(file: string, bytes: Buffer): string {
  const ext = extname(file).toLowerCase()
  try {
    const header = inspectImageHeader(bytes, { allowGif: true })
    if (extensionMatchesImageFormat(ext, header.format)) {
      return header.format
    }
  } catch (error) {
    if (error instanceof InvalidImageError) {
      throw new Error(`配图格式或容器校验失败（${error.message}）：${file}`)
    }
    throw error
  }
  throw new Error('配图格式与内容不符，支持 PNG、JPEG、静态 WebP 和 GIF：' + file)
}

export async function embedLocalImages(
  result: RenderWechatResult,
  input: string,
  output?: string,
  options: EmbedLocalImagesOptions = {},
): Promise<RenderWechatResult> {
  // Validate caller-supplied output before any filesystem stat() to prevent UNC probing or Junction traversal.
  let resolvedOutput: string | undefined
  if (output) {
    resolvedOutput = resolve(assertSafeLocalPath(output))
    assertNoSymlinkAncestors(resolvedOutput)
  }
  // An unsafe fragment has no safeHtml. Never turn an empty failure into a successful export.
  if (!result.html) return result
  const resolvedInput = resolve(assertSafeLocalPath(input))
  assertNoSymlinkAncestors(resolvedInput)
  const root = await realpath(dirname(resolvedInput))
  const maxHtmlChars = options.maxHtmlChars ?? MAX_EMBEDDED_HTML_CHARS

  const target = resolvedOutput
    ? await stat(resolvedOutput, { bigint: true }).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'ENOENT') throw e
        return undefined
      })
    : undefined

  const doc = parseFragment(result.html)
  const pending: DefaultTreeAdapterTypes.Node[] = [doc]
  const dataUriCache = new Map<string, string>()
  let remainingUniqueBytes = MAX_TOTAL_IMAGE_BYTES
  let projectedHtmlChars = result.html.length

  while (pending.length) {
    const node = pending.pop()!
    if ('childNodes' in node) for (const child of node.childNodes) pending.push(child)
    if (!('tagName' in node) || node.tagName !== 'img') continue
    const src = node.attrs.find((attr) => attr.name === 'src')
    if (!src || /^(?:data:|https?:)/i.test(src.value)) continue

    const canonical = localImage(root, src.value)
    let dataUri = dataUriCache.get(canonical)
    if (dataUri === undefined) {
      const metadata = await lstat(canonical, { bigint: true })
      if (!metadata.isFile()) throw new Error('配图不是普通文件：' + src.value)
      if (target && metadata.dev === target.dev && metadata.ino === target.ino) {
        throw new Error('配图与输出不能指向同一文件：' + src.value)
      }
      const size = Number(metadata.size)
      if (size > MAX_SINGLE_IMAGE_BYTES || size > remainingUniqueBytes) {
        throw new Error('嵌入配图超出单张 10 MiB 或合计 32 MiB 的限制：' + src.value)
      }
      remainingUniqueBytes -= size
      const handle = await open(canonical, 'r')
      try {
        const current = await handle.stat({ bigint: true })
        if (
          current.dev !== metadata.dev ||
          current.ino !== metadata.ino ||
          current.size !== metadata.size
        ) {
          throw new Error('读取时配图已变更，请重试：' + src.value)
        }
        const bytes = await readFull(handle, size, src.value)
        const format = imageType(canonical, bytes)
        dataUri = `data:image/${format};base64,${bytes.toString('base64')}`
        dataUriCache.set(canonical, dataUri)
      } finally {
        await handle.close()
      }
    }

    projectedHtmlChars += dataUri.length - src.value.length
    if (projectedHtmlChars > maxHtmlChars) {
      throw new Error(
        `嵌入配图后的 HTML 超出体积上限（最多 ${Math.floor(maxHtmlChars / MiB)} MiB）：${src.value}`,
      )
    }
    src.value = dataUri
  }

  const serialized = serialize(doc)
  if (serialized.length > maxHtmlChars) {
    throw new Error(`嵌入配图后的 HTML 超出体积上限（最多 ${Math.floor(maxHtmlChars / MiB)} MiB）`)
  }
  const { valid, issues, safeHtml } = validateWechatHtml(serialized, result.options.profile)
  return { ...result, html: safeHtml ?? '', valid, issues }
}
