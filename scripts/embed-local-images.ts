import { lstat, open, realpath, stat } from 'node:fs/promises'
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { parseFragment, serialize, type DefaultTreeAdapterTypes } from 'parse5'
import type { RenderWechatResult } from '@/services/wechatRenderer'
import { validateWechatHtml } from '@/utils/wechatHtml'

const MiB = 1024 * 1024

// Only image elements emitted by the renderer are eligible. Never resolve HTTP or data URLs.
async function localImage(root: string, src: string) {
  const path = decodeURIComponent(src.split(/[?#]/, 1)[0] ?? '')
  const parts = path.split('/')
  if (
    !path ||
    isAbsolute(path) ||
    /[:\\]/.test(path) ||
    path.includes('\0') ||
    parts.includes('..')
  ) {
    throw new Error('配图只能使用原稿目录内的相对路径：' + src)
  }
  let file = root
  for (const part of parts) {
    if (!part || part === '.') continue
    file = join(file, part)
    if ((await lstat(file)).isSymbolicLink()) throw new Error('配图不能经过符号链接：' + src)
  }
  const canonical = await realpath(file)
  const rel = relative(root, canonical)
  if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) {
    throw new Error('配图超出原稿目录：' + src)
  }
  return canonical
}

// Match the file type and basic container markers before including the original bytes.
function imageType(file: string, b: Buffer) {
  const ext = extname(file).toLowerCase()
  if (
    ext === '.png' &&
    b.length >= 57 &&
    b.toString('hex', 0, 8) === '89504e470d0a1a0a' &&
    b.toString('latin1', 12, 16) === 'IHDR' &&
    b.subarray(-8, -4).toString() === 'IEND' &&
    b.readUInt32BE(16) &&
    b.readUInt32BE(20)
  )
    return 'png'
  if (
    (ext === '.jpeg' || ext === '.jpg') &&
    b.length >= 32 &&
    b.readUIntBE(0, 3) === 0xffd8ff &&
    b.readUInt16BE(b.length - 2) === 0xffd9 &&
    b.includes(Buffer.from([0xff, 0xda]))
  )
    return 'jpeg'
  if (
    ext === '.gif' &&
    b.length >= 26 &&
    /^GIF8[79]a$/.test(b.toString('latin1', 0, 6)) &&
    b.readUInt16LE(6) &&
    b.readUInt16LE(8) &&
    b.at(-1) === 0x3b
  )
    return 'gif'
  if (
    ext === '.webp' &&
    b.length >= 26 &&
    b.toString('latin1', 0, 4) === 'RIFF' &&
    b.readUInt32LE(4) + 8 === b.length &&
    /^WEBPVP8[ XL]$/.test(b.toString('latin1', 8, 16))
  ) {
    return 'webp'
  }
  throw new Error('配图格式与内容不符，支持 PNG、JPEG、GIF 和 WebP：' + file)
}

export async function embedLocalImages(
  result: RenderWechatResult,
  input: string,
  output?: string,
): Promise<RenderWechatResult> {
  // An unsafe fragment has no safeHtml. Never turn an empty failure into a successful export.
  if (!result.html) return result
  const root = await realpath(dirname(resolve(input)))
  const target = output
    ? await stat(output, { bigint: true }).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'ENOENT') throw e
        return undefined
      })
    : undefined
  const doc = parseFragment(result.html)
  const pending: DefaultTreeAdapterTypes.Node[] = [doc]
  let remaining = 32 * MiB
  while (pending.length) {
    const node = pending.pop()!
    if ('childNodes' in node) for (const child of node.childNodes) pending.push(child)
    if (!('tagName' in node) || node.tagName !== 'img') continue
    const src = node.attrs.find((attr) => attr.name === 'src')
    if (!src || /^(?:data:|https?:)/i.test(src.value)) continue
    const path = await localImage(root, src.value)
    const metadata = await lstat(path, { bigint: true })
    if (!metadata.isFile()) throw new Error('配图不是普通文件：' + src.value)
    if (target && metadata.dev === target.dev && metadata.ino === target.ino) {
      throw new Error('配图与输出不能指向同一文件：' + src.value)
    }
    const size = Number(metadata.size)
    if (size > 10 * MiB || size > remaining) {
      throw new Error('嵌入配图超出单张 10 MiB 或合计 32 MiB 的限制：' + src.value)
    }
    remaining -= size
    const handle = await open(path, 'r')
    try {
      const current = await handle.stat({ bigint: true })
      if (
        current.dev !== metadata.dev ||
        current.ino !== metadata.ino ||
        current.size !== metadata.size
      ) {
        throw new Error('读取时配图已变更，请重试：' + src.value)
      }
      const bytes = Buffer.alloc(size)
      const { bytesRead } = await handle.read(bytes)
      if (bytesRead !== size) throw new Error('未能完整读取配图：' + src.value)
      src.value = 'data:image/' + imageType(path, bytes) + ';base64,' + bytes.toString('base64')
    } finally {
      await handle.close()
    }
  }
  const { valid, issues, safeHtml } = validateWechatHtml(serialize(doc), result.options.profile)
  return { html: safeHtml ?? '', valid, issues, options: result.options }
}
