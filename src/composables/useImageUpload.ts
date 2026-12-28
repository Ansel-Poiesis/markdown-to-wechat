/**
 * Image paste & drag-drop handler for the Markdown editor.
 * Converts pasted/dropped images to base64 data URLs and inserts Markdown image syntax.
 * Optionally compresses images to reduce size.
 */

export interface ImageInsertOptions {
  maxWidth?: number
  maxHeight?: number
  quality?: number
  format?: 'image/png' | 'image/jpeg' | 'image/webp'
}

const DEFAULT_OPTIONS: Required<ImageInsertOptions> = {
  maxWidth: 1200,
  maxHeight: 2400,
  quality: 0.85,
  format: 'image/jpeg',
}

const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const MAX_IMAGE_PIXELS = 40_000_000
const MAGIC_READ_BYTES = 24
const SUPPORTED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

export type SupportedImageMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'

export function detectImageMimeByMagic(bytes: Uint8Array): SupportedImageMime | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png'
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg'
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'image/gif'
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp'
  }
  return null
}

function validateHeaderDimensions(bytes: Uint8Array, mime: SupportedImageMime): void {
  if (
    mime === 'image/png' &&
    bytes.length >= 24 &&
    bytes[12] === 0x49 &&
    bytes[13] === 0x48 &&
    bytes[14] === 0x44 &&
    bytes[15] === 0x52
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const width = view.getUint32(16, false)
    const height = view.getUint32(20, false)
    if (!width || !height || width * height > MAX_IMAGE_PIXELS) {
      throw new Error('图片尺寸无效或超过 4000 万像素，请先缩小图片。')
    }
  } else if (mime === 'image/gif' && bytes.length >= 10) {
    const width = bytes[6]! | (bytes[7]! << 8)
    const height = bytes[8]! | (bytes[9]! << 8)
    if (!width || !height || width * height > MAX_IMAGE_PIXELS) {
      throw new Error('图片尺寸无效或超过 4000 万像素，请先缩小图片。')
    }
  }
}

async function readFileHeader(file: File, byteCount = MAGIC_READ_BYTES): Promise<Uint8Array> {
  const slice = typeof file.slice === 'function' ? file.slice(0, byteCount) : file
  if (typeof slice.arrayBuffer === 'function') {
    const buffer = await slice.arrayBuffer()
    return new Uint8Array(buffer)
  }
  if (typeof FileReader !== 'undefined' && slice instanceof Blob) {
    return new Promise<Uint8Array>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) {
          resolve(new Uint8Array(reader.result))
        } else {
          reject(new Error('无法读取图片文件头。'))
        }
      }
      reader.onerror = () => reject(new Error('无法读取图片文件头。'))
      reader.onabort = () => reject(new Error('图片读取已取消。'))
      reader.readAsArrayBuffer(slice)
    })
  }
  throw new Error('无法读取图片文件头，请检查文件是否有效。')
}

function loadAndValidateImage(
  file: File,
): Promise<{ img: HTMLImageElement; width: number; height: number; cleanup: () => void }> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    let settled = false
    const cleanup = () => URL.revokeObjectURL(url)
    const fail = (message: string) => {
      if (settled) return
      settled = true
      cleanup()
      reject(new Error(message))
    }

    img.onload = async () => {
      if (settled) return
      try {
        if (typeof img.decode === 'function') {
          await img.decode()
        }
        const width = img.naturalWidth || img.width
        const height = img.naturalHeight || img.height
        if (!width || !height || width * height > MAX_IMAGE_PIXELS) {
          fail('图片尺寸无效或超过 4000 万像素，请先缩小图片。')
          return
        }
        settled = true
        resolve({ img, width, height, cleanup })
      } catch {
        fail('无法解码图片，请检查文件是否损坏。')
      }
    }
    img.onerror = () => {
      fail('无法读取图片，请检查文件是否损坏。')
    }
    img.src = url
  })
}

async function compressImage(
  file: File,
  options: Required<ImageInsertOptions>,
): Promise<{ dataUrl: string; width: number; height: number }> {
  const loaded = await loadAndValidateImage(file)
  try {
    let { width, height } = loaded
    // Scale down if too large
    if (width > options.maxWidth) {
      height = Math.max(1, Math.round((height * options.maxWidth) / width))
      width = options.maxWidth
    }
    if (height > options.maxHeight) {
      width = Math.max(1, Math.round((width * options.maxHeight) / height))
      height = options.maxHeight
    }

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      throw new Error('浏览器无法处理图片，请尝试其他浏览器。')
    }
    ctx.drawImage(loaded.img, 0, 0, width, height)

    const dataUrl = canvas.toDataURL(options.format, options.quality)
    if (!dataUrl.startsWith('data:image/')) throw new Error('图片压缩失败，请先缩小图片。')
    return { dataUrl, width, height }
  } finally {
    loaded.cleanup()
  }
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(new Error('无法读取图片文件。'))
    reader.onabort = () => reject(new Error('图片读取已取消。'))
    reader.readAsDataURL(file)
  })
}

export async function processImageFile(
  file: File,
  options: ImageInsertOptions = {},
): Promise<{ markdown: string; originalSize: number; compressedSize: number }> {
  if (!SUPPORTED_IMAGE_TYPES.has(file.type)) {
    throw new Error('暂仅支持 PNG、JPEG、WebP 和 GIF 图片。')
  }
  if (file.size > MAX_IMAGE_BYTES) throw new Error('图片超过 10 MB，请先压缩后再插入。')

  const headerBytes = await readFileHeader(file, MAGIC_READ_BYTES)
  const detectedMime = detectImageMimeByMagic(headerBytes)
  if (!detectedMime) {
    throw new Error('图片文件头无效，仅支持真实的 PNG、JPEG、WebP 和 GIF 图片。')
  }
  if (detectedMime !== file.type) {
    throw new Error('图片文件内容与声明的类型不匹配，请检查图片格式。')
  }
  validateHeaderDimensions(headerBytes, detectedMime)

  const opts = {
    ...DEFAULT_OPTIONS,
    // Preserve transparency by default; GIF is kept unchanged to preserve animation.
    format:
      detectedMime === 'image/png' || detectedMime === 'image/webp'
        ? detectedMime
        : DEFAULT_OPTIONS.format,
    ...options,
  } satisfies Required<ImageInsertOptions>
  if (
    !Number.isInteger(opts.maxWidth) ||
    opts.maxWidth < 1 ||
    !Number.isInteger(opts.maxHeight) ||
    opts.maxHeight < 1 ||
    !Number.isFinite(opts.quality) ||
    opts.quality < 0 ||
    opts.quality > 1
  )
    throw new Error('图片压缩参数无效。')
  const originalSize = file.size

  // Only compress if the image is large or not already a small format
  const shouldCompress =
    detectedMime !== 'image/gif' && (file.size > 200 * 1024 || detectedMime === 'image/png')

  let dataUrl: string
  let compressedSize: number

  if (shouldCompress) {
    const result = await compressImage(file, opts)
    dataUrl = result.dataUrl
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
    compressedSize =
      Math.floor((base64.length * 3) / 4) -
      (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0)
  } else {
    // Even small JPEG/WebP and GIF files must pass real image decode + pixel cap checks.
    const verified = await loadAndValidateImage(file)
    verified.cleanup()
    dataUrl = await fileToDataUrl(file)
    if (!dataUrl.startsWith(`data:${detectedMime};base64,`)) {
      throw new Error('图片编码格式异常，请检查图片文件。')
    }
    compressedSize = originalSize
  }

  const alt = file.name
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]/g, ' ')
    .replace(/[[\]\\\r\n]/g, ' ')
  const markdown = `![${alt}](${dataUrl})`

  return { markdown, originalSize, compressedSize }
}

export function getImageFilesFromClipboard(event: ClipboardEvent): File[] {
  const files: File[] = []
  const items = event.clipboardData?.items
  if (!items) return files

  for (const item of items) {
    if (item.type.startsWith('image/')) {
      const file = item.getAsFile()
      if (file) files.push(file)
    }
  }
  return files
}

export function getImageFilesFromDragDrop(event: DragEvent): File[] {
  const files: File[] = []
  const items = event.dataTransfer?.items
  if (!items) return files

  for (const item of items) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const file = item.getAsFile()
      if (file) files.push(file)
    }
  }
  return files
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
