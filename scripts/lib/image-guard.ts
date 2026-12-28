export const IMAGE_MAX_DIMENSION = 32_768
export const IMAGE_MAX_PIXELS = 100_000_000
const MAX_JPEG_TRAILING_PADDING = 16

export type ImageFormat = 'png' | 'jpeg' | 'webp' | 'gif'

export interface ImageHeader {
  format: ImageFormat
  width: number
  height: number
  extension: '.png' | '.jpg' | '.webp' | '.gif'
}

export interface InspectImageOptions {
  allowGif?: boolean
}

export class InvalidImageError extends Error {
  public readonly code = 'INVALID_IMAGE'

  constructor(message: string) {
    super(message)
    this.name = 'InvalidImageError'
  }
}

function isValidDimensions(width: number, height: number): boolean {
  return (
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    width >= 1 &&
    height >= 1 &&
    width <= IMAGE_MAX_DIMENSION &&
    height <= IMAGE_MAX_DIMENSION &&
    width * height <= IMAGE_MAX_PIXELS
  )
}

function hasRawScriptTag(buffer: Buffer, start: number, end: number): boolean {
  // Fast case-insensitive ASCII check for `<script` inside raw/untrusted byte spans.
  const limit = end - 7
  for (let i = start; i <= limit; i += 1) {
    if (buffer[i] !== 0x3c) continue // '<'
    const c1 = buffer[i + 1]! | 0x20
    const c2 = buffer[i + 2]! | 0x20
    const c3 = buffer[i + 3]! | 0x20
    const c4 = buffer[i + 4]! | 0x20
    const c5 = buffer[i + 5]! | 0x20
    const c6 = buffer[i + 6]! | 0x20
    if (c1 === 0x73 && c2 === 0x63 && c3 === 0x72 && c4 === 0x69 && c5 === 0x70 && c6 === 0x74) {
      return true
    }
  }
  return false
}

function inspectPng(buffer: Buffer): ImageHeader | undefined {
  if (
    buffer.length < 45 ||
    !buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  ) {
    return undefined
  }

  let position = 8
  let width = 0
  let height = 0
  let idatBytes = 0
  let zlibFirst: number | undefined
  let zlibSecond: number | undefined
  let finished = false

  while (position + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(position)
    if (length > buffer.length - position - 12) return undefined
    const type = buffer.toString('ascii', position + 4, position + 8)
    const dataOffset = position + 8

    if (position === 8) {
      if (type !== 'IHDR' || length !== 13) return undefined
      width = buffer.readUInt32BE(dataOffset)
      height = buffer.readUInt32BE(dataOffset + 4)
      const bitDepth = buffer[dataOffset + 8]!
      const colorType = buffer[dataOffset + 9]!
      const compression = buffer[dataOffset + 10]!
      const filter = buffer[dataOffset + 11]!
      const interlace = buffer[dataOffset + 12]!
      if (
        ![1, 2, 4, 8, 16].includes(bitDepth) ||
        ![0, 2, 3, 4, 6].includes(colorType) ||
        compression !== 0 ||
        filter !== 0 ||
        (interlace !== 0 && interlace !== 1)
      ) {
        return undefined
      }
    } else if (type === 'IDAT') {
      if (length > 0) {
        if (zlibFirst === undefined) {
          zlibFirst = buffer[dataOffset]
          if (length >= 2) zlibSecond = buffer[dataOffset + 1]
        } else if (zlibSecond === undefined) {
          zlibSecond = buffer[dataOffset]
        }
        idatBytes += length
      }
    }

    position += length + 12
    if (type === 'IEND') {
      finished = length === 0 && position === buffer.length
      break
    }
  }

  if (!finished || idatBytes < 6 || zlibFirst === undefined || zlibSecond === undefined) {
    return undefined
  }
  // Valid zlib stream header: CM = 8 (deflate) and (CMF * 256 + FLG) % 31 === 0.
  if ((zlibFirst & 0x0f) !== 8 || ((zlibFirst << 8) | zlibSecond) % 31 !== 0) {
    return undefined
  }

  return { format: 'png', extension: '.png', width, height }
}

function inspectJpeg(buffer: Buffer): ImageHeader | undefined {
  if (buffer.length < 16 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    return undefined
  }

  let position = 2
  let width = 0
  let height = 0
  let sawSof = false
  let sawScan = false
  let eoiEnd = -1

  while (position + 2 <= buffer.length) {
    if (buffer[position] !== 0xff) return undefined
    while (position < buffer.length && buffer[position] === 0xff) position += 1
    if (position >= buffer.length) return undefined

    const marker = buffer[position++]!
    if (marker === 0x00) return undefined
    if (marker === 0xd9) {
      eoiEnd = position
      break
    }
    // Standalone markers without length payload (TEM and RST0..RST7).
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue

    if (position + 2 > buffer.length) return undefined
    const length = buffer.readUInt16BE(position)
    if (length < 2 || position + length > buffer.length) return undefined

    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (length < 8) return undefined
      const precision = buffer[position + 2]!
      const sofHeight = buffer.readUInt16BE(position + 3)
      const sofWidth = buffer.readUInt16BE(position + 5)
      const components = buffer[position + 7]!
      if ((precision !== 8 && precision !== 12) || components < 1 || components > 4) {
        return undefined
      }
      width = sofWidth
      height = sofHeight
      sawSof = true
      position += length
      continue
    }

    if (marker === 0xda) {
      if (length < 6 || position + length >= buffer.length - 1) return undefined
      const scanStart = position + length
      position = scanStart
      sawScan = true

      // Scan entropy-coded bytes until the next real marker (non-stuffed, non-RST).
      let foundNextMarker = false
      while (position + 1 < buffer.length) {
        const nextFf = buffer.indexOf(0xff, position)
        if (nextFf < 0 || nextFf + 1 >= buffer.length) return undefined
        let afterFf = nextFf + 1
        while (afterFf < buffer.length && buffer[afterFf] === 0xff) afterFf += 1
        if (afterFf >= buffer.length) return undefined

        const nextMarker = buffer[afterFf]!
        if (nextMarker === 0x00 || (nextMarker >= 0xd0 && nextMarker <= 0xd7)) {
          position = afterFf + 1
          continue
        }
        if (hasRawScriptTag(buffer, scanStart, nextFf)) return undefined
        position = nextFf
        foundNextMarker = true
        break
      }
      if (!foundNextMarker) return undefined
      continue
    }

    position += length
  }

  if (!sawSof || !sawScan || eoiEnd < 0) return undefined

  // Allow at most a tiny benign trailing padding tail (0x00 / 0xFF); reject appended polyglot payloads.
  const trailing = buffer.length - eoiEnd
  if (trailing > MAX_JPEG_TRAILING_PADDING) return undefined
  for (let i = eoiEnd; i < buffer.length; i += 1) {
    const byte = buffer[i]!
    if (byte !== 0x00 && byte !== 0xff) return undefined
  }

  return { format: 'jpeg', extension: '.jpg', width, height }
}

function readUInt24LE(buffer: Buffer, offset: number): number {
  return buffer[offset]! | (buffer[offset + 1]! << 8) | (buffer[offset + 2]! << 16)
}

function inspectWebp(buffer: Buffer): ImageHeader | undefined {
  if (
    buffer.length < 26 ||
    buffer.toString('ascii', 0, 4) !== 'RIFF' ||
    buffer.toString('ascii', 8, 12) !== 'WEBP' ||
    buffer.readUInt32LE(4) + 8 !== buffer.length
  ) {
    return undefined
  }

  let position = 12
  let image: ImageHeader | undefined
  let vp8xCanvas: { width: number; height: number } | undefined

  while (position + 8 <= buffer.length) {
    const type = buffer.toString('ascii', position, position + 4)
    const length = buffer.readUInt32LE(position + 4)
    const data = position + 8
    if (length > buffer.length - data) return undefined

    if (type === 'ANIM' || type === 'ANMF') {
      throw new InvalidImageError('只接受静态 WebP 图片')
    }
    if (type === 'VP8X') {
      if (length !== 10) return undefined
      if ((buffer[data]! & 0x02) !== 0) {
        throw new InvalidImageError('只接受静态 WebP 图片')
      }
      const canvasWidth = readUInt24LE(buffer, data + 4) + 1
      const canvasHeight = readUInt24LE(buffer, data + 7) + 1
      if (!isValidDimensions(canvasWidth, canvasHeight)) return undefined
      vp8xCanvas = { width: canvasWidth, height: canvasHeight }
    } else if (type === 'VP8 ') {
      if (
        length < 10 ||
        (buffer[data]! & 0x01) !== 0 ||
        !buffer.subarray(data + 3, data + 6).equals(Buffer.from([0x9d, 0x01, 0x2a]))
      ) {
        return undefined
      }
      image = {
        format: 'webp',
        extension: '.webp',
        width: buffer.readUInt16LE(data + 6) & 0x3fff,
        height: buffer.readUInt16LE(data + 8) & 0x3fff,
      }
    } else if (type === 'VP8L') {
      if (length < 5 || buffer[data] !== 0x2f) return undefined
      const bits = buffer.readUInt32LE(data + 1)
      image = {
        format: 'webp',
        extension: '.webp',
        width: (bits & 0x3fff) + 1,
        height: ((bits >>> 14) & 0x3fff) + 1,
      }
    }

    position = data + length + (length % 2)
  }

  if (position !== buffer.length || !image) return undefined
  if (vp8xCanvas) {
    return {
      format: 'webp',
      extension: '.webp',
      width: Math.max(image.width, vp8xCanvas.width),
      height: Math.max(image.height, vp8xCanvas.height),
    }
  }
  return image
}

function inspectGif(buffer: Buffer): ImageHeader | undefined {
  if (buffer.length < 26) return undefined
  const header = buffer.toString('ascii', 0, 6)
  if (header !== 'GIF87a' && header !== 'GIF89a') return undefined

  const width = buffer.readUInt16LE(6)
  const height = buffer.readUInt16LE(8)
  if (!isValidDimensions(width, height)) return undefined

  const packed = buffer[10]!
  let position = 13
  if ((packed & 0x80) !== 0) {
    const gctBytes = 3 * (1 << ((packed & 0x07) + 1))
    position += gctBytes
    if (position >= buffer.length) return undefined
  }

  let sawImageDescriptor = false
  let sawTrailer = false

  while (position < buffer.length) {
    const introducer = buffer[position++]!
    if (introducer === 0x3b) {
      // Trailer must terminate the stream with no trailing polyglot payload.
      sawTrailer = position === buffer.length
      break
    }

    if (introducer === 0x2c) {
      if (position + 9 >= buffer.length) return undefined
      const imgWidth = buffer.readUInt16LE(position + 4)
      const imgHeight = buffer.readUInt16LE(position + 6)
      const imgPacked = buffer[position + 8]!
      if (!isValidDimensions(imgWidth, imgHeight)) return undefined
      position += 9
      if ((imgPacked & 0x80) !== 0) {
        const lctBytes = 3 * (1 << ((imgPacked & 0x07) + 1))
        position += lctBytes
        if (position >= buffer.length) return undefined
      }
      const lzwMinCodeSize = buffer[position++]!
      if (lzwMinCodeSize < 2 || lzwMinCodeSize > 8) return undefined

      let hasSubBlockData = false
      while (true) {
        if (position >= buffer.length) return undefined
        const subBlockLen = buffer[position++]!
        if (subBlockLen === 0) break
        if (position + subBlockLen > buffer.length) return undefined
        hasSubBlockData = true
        position += subBlockLen
      }
      if (!hasSubBlockData) return undefined
      sawImageDescriptor = true
      continue
    }

    if (introducer === 0x21) {
      if (position >= buffer.length) return undefined
      position += 1 // Extension label
      while (true) {
        if (position >= buffer.length) return undefined
        const subBlockLen = buffer[position++]!
        if (subBlockLen === 0) break
        if (position + subBlockLen > buffer.length) return undefined
        position += subBlockLen
      }
      continue
    }

    // Any unexpected byte (e.g. `<script>` inside a fake GIF) fails immediately.
    return undefined
  }

  if (!sawImageDescriptor || !sawTrailer) return undefined
  return { format: 'gif', extension: '.gif', width, height }
}

/**
 * Shared container/header security check for PNG, JPEG, static WebP, and optionally GIF.
 * Rejects pixel bombs, missing payload chunks, animated WebP, malformed trailers, and script polyglots.
 */
export function inspectImageHeader(buffer: Buffer, options: InspectImageOptions = {}): ImageHeader {
  const allowGif = options.allowGif === true
  const image =
    inspectPng(buffer) ??
    inspectJpeg(buffer) ??
    inspectWebp(buffer) ??
    (allowGif ? inspectGif(buffer) : undefined)

  if (!image || !isValidDimensions(image.width, image.height)) {
    const supported = allowGif ? 'PNG/JPEG/静态 WebP/GIF' : 'PNG/JPEG/静态 WebP'
    throw new InvalidImageError(
      `图片必须是有有效尺寸与基本容器结构的 ${supported}，最多 1 亿像素及单边 32768`,
    )
  }

  return image
}

export function extensionMatchesImageFormat(extension: string, format: ImageFormat): boolean {
  const normalized = extension.toLowerCase()
  if (format === 'png') return normalized === '.png'
  if (format === 'jpeg') return normalized === '.jpg' || normalized === '.jpeg'
  if (format === 'webp') return normalized === '.webp'
  if (format === 'gif') return normalized === '.gif'
  return false
}
