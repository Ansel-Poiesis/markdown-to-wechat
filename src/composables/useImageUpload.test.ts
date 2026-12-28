import { afterEach, describe, expect, it, vi } from 'vitest'
import * as imageUpload from '@/composables/useImageUpload'
import { detectImageMimeByMagic, processImageFile } from '@/composables/useImageUpload'

function makePngBytes(width = 400, height = 300): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(24)
  // PNG signature
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  // IHDR length = 13 + 'IHDR'
  bytes.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8)
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width, false)
  view.setUint32(20, height, false)
  return bytes
}

function makeGifBytes(width = 320, height = 240): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(16)
  bytes.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0) // GIF89a
  bytes[6] = width & 0xff
  bytes[7] = (width >> 8) & 0xff
  bytes[8] = height & 0xff
  bytes[9] = (height >> 8) & 0xff
  return bytes
}

function makeJpegBytes(): Uint8Array<ArrayBuffer> {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])
}

function makeWebpBytes(): Uint8Array<ArrayBuffer> {
  return new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x20, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
  ])
}

function stubImageBrowser(width = 400, height = 300, options: { failLoad?: boolean } = {}) {
  vi.stubGlobal(
    'Image',
    class {
      width = width
      height = height
      naturalWidth = width
      naturalHeight = height
      onload = () => {}
      onerror = () => {}
      decode = vi.fn(async () => undefined)
      set src(_value: string) {
        queueMicrotask(() => {
          if (options.failLoad) this.onerror()
          else this.onload()
        })
      }
    },
  )
  const encode = vi.fn((format: string) => `data:${format};base64,YQ==`)
  vi.stubGlobal('document', {
    createElement: () => ({ getContext: () => ({ drawImage: vi.fn() }), toDataURL: encode }),
  })
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  return encode
}

describe('image ingestion failure and format boundaries', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('keeps PNG encoding for transparent images and sanitizes Markdown delimiters in filenames', async () => {
    const encode = stubImageBrowser()
    const result = await processImageFile(
      new File([makePngBytes()], 'a]b[c.png', { type: 'image/png' }),
    )
    expect(encode).toHaveBeenCalledWith('image/png', 0.85)
    expect(result.markdown).toBe('![a b c](data:image/png;base64,YQ==)')
    expect(result.compressedSize).toBe(1)
  })

  it('rejects canvas encoding failures instead of leaving image processing pending', async () => {
    const encode = stubImageBrowser()
    encode.mockImplementation(() => {
      throw new Error('Canvas failed')
    })
    await expect(
      processImageFile(new File([makePngBytes()], 'a.png', { type: 'image/png' })),
    ).rejects.toThrow('Canvas failed')
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test')
  })

  it('preserves GIF animation instead of flattening a large GIF through canvas while verifying decode', async () => {
    stubImageBrowser(320, 240)
    vi.stubGlobal(
      'FileReader',
      class {
        result = 'data:image/gif;base64,YQ=='
        onload = () => {}
        readAsDataURL() {
          queueMicrotask(() => this.onload())
        }
      },
    )
    const gifHeader = makeGifBytes(320, 240)
    const gifPayload = new Uint8Array(300 * 1024)
    gifPayload.set(gifHeader, 0)
    const file = new File([gifPayload], '动画.gif', { type: 'image/gif' })
    expect((await processImageFile(file)).markdown).toContain('data:image/gif;base64,YQ==')
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test')
  })

  it('rejects unsupported file types and oversized files before decoding them', async () => {
    await expect(
      processImageFile(new File(['svg'], 'a.svg', { type: 'image/svg+xml' })),
    ).rejects.toThrow('暂仅支持')
    await expect(
      processImageFile({ size: 11 * 1024 * 1024, type: 'image/png' } as File),
    ).rejects.toThrow('超过 10 MB')
  })

  it('rejects spoofed HTML/script files disguised with valid image MIME types and mismatched headers', async () => {
    const htmlPayload = '<html><script>alert(1)</script></html>'
    for (const mime of ['image/gif', 'image/jpeg', 'image/png', 'image/webp'] as const) {
      await expect(
        processImageFile(new File([htmlPayload], 'evil.gif', { type: mime })),
      ).rejects.toThrow('文件头无效')
    }
    await expect(
      processImageFile(new File([makePngBytes()], 'spoofed.gif', { type: 'image/gif' })),
    ).rejects.toThrow('不匹配')
    expect(detectImageMimeByMagic(makeJpegBytes())).toBe('image/jpeg')
    expect(detectImageMimeByMagic(makeWebpBytes())).toBe('image/webp')
  })

  it('rejects pixel-bomb headers and undecodable small JPEG/WebP/GIF files', async () => {
    // Rejects pixel-bomb PNG IHDR before touching Image decoder
    await expect(
      processImageFile(
        new File([makePngBytes(4_294_967_295, 4_294_967_295)], 'bomb.png', { type: 'image/png' }),
      ),
    ).rejects.toThrow('超过 4000 万像素')

    // Rejects undecodable small <=200KB JPEG
    stubImageBrowser(400, 300, { failLoad: true })
    await expect(
      processImageFile(new File([makeJpegBytes()], 'broken.jpg', { type: 'image/jpeg' })),
    ).rejects.toThrow('无法读取图片')

    // Rejects small WebP whose decoded pixels exceed 40M
    stubImageBrowser(10_000, 10_000)
    await expect(
      processImageFile(new File([makeWebpBytes()], 'huge.webp', { type: 'image/webp' })),
    ).rejects.toThrow('超过 4000 万像素')
  })

  it('rejects excessive decoded dimensions and invalid resize parameters', async () => {
    stubImageBrowser(10_000, 10_000)
    const file = new File([makePngBytes(400, 300)], 'a.png', { type: 'image/png' })
    await expect(processImageFile(file)).rejects.toThrow('超过 4000 万像素')
    await expect(processImageFile(file, { maxWidth: 0 })).rejects.toThrow('参数无效')
    expect('createImageHandler' in imageUpload).toBe(false)
  })
})
