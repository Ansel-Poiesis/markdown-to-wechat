import { spawnSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { renderWechatMarkdown } from '../src/services/wechatRenderer'
import { embedLocalImages } from './embed-local-images'
import { UnsafePathError } from './lib/path-guard'

const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX2UAAAAASUVORK5CYII='
const cli = fileURLToPath(import.meta.resolve('tsx/cli'))

describe('local image export', () => {
  let dir: string, input: string, output: string, photo: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'wechat-embed-'))
    mkdirSync(join(dir, '稿', '配图'), { recursive: true })
    input = join(dir, '稿', '原文.md')
    output = join(dir, '试读.json')
    photo = join(dir, '稿', '配图', '两 盏灯.png')
    writeFileSync(photo, Buffer.from(png, 'base64'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  function run(...args: string[]) {
    return spawnSync(
      process.execPath,
      [
        cli,
        '--tsconfig',
        'tsconfig.node.json',
        'scripts/render-wechat.ts',
        '--format',
        'json',
        '--embed-images',
        '--output',
        output,
        ...args,
      ],
      { encoding: 'utf8', windowsHide: true, timeout: 15_000, input: '' },
    )
  }

  it('embeds the referenced bytes, leaves text and remote URLs intact, and revalidates', () => {
    const md =
      '![甲](./配图/两%20盏灯.png)\n\n' +
      '![乙](https://example.invalid/x.jpg)\n\n' +
      '~~~\n![代码](missing.png)\n~~~'
    writeFileSync(input, md)
    const rendered = run('-i', input)
    expect(rendered.status, rendered.stderr).toBe(0)
    const result = JSON.parse(readFileSync(output, 'utf8'))
    expect(result.valid).toBe(true)
    expect(result.issues).toEqual([])
    expect(result.html).toContain('data:image/png;base64,' + png)
    expect(result.html).toContain('src="https://example.invalid/x.jpg"')
    expect(result.html).toContain('missing.png')
    expect(readFileSync(input, 'utf8')).toBe(md)
  })

  it('keeps an existing output on missing input or missing images', () => {
    writeFileSync(output, 'old')
    writeFileSync(input, '![](配图/不存在.png)')
    expect(run().status).toBe(1)
    expect(run('-i', input).status).toBe(1)
    expect(readFileSync(output, 'utf8')).toBe('old')
  })

  it('blocks escaped parent, absolute, redirected, and output paths', async () => {
    const outside = join(dir, 'elsewhere')
    mkdirSync(outside)
    writeFileSync(join(outside, 'x.png'), Buffer.from(png, 'base64'))
    symlinkSync(
      outside,
      join(dir, '稿', 'junction'),
      process.platform === 'win32' ? 'junction' : 'dir',
    )
    for (const src of [
      '../elsewhere/x.png',
      '%2e%2e/elsewhere/x.png',
      '/elsewhere/x.png',
      'junction/x.png',
    ]) {
      await expect(
        embedLocalImages(renderWechatMarkdown('![](' + src + ')'), input),
      ).rejects.toThrow(/目录|符号链接/)
    }
    await expect(
      embedLocalImages(renderWechatMarkdown('![](配图/两%20盏灯.png)'), input, photo),
    ).rejects.toThrow('同一文件')

    // Junction, UNC, and Windows device output paths must be blocked at entry before stat()
    const junctionOutput = join(dir, '稿', 'junction', 'escaped.html')
    await expect(
      embedLocalImages(renderWechatMarkdown('![](配图/两%20盏灯.png)'), input, junctionOutput),
    ).rejects.toThrow(UnsafePathError)
    await expect(
      embedLocalImages(
        renderWechatMarkdown('![](配图/两%20盏灯.png)'),
        input,
        '\\\\attacker\\share\\out.html',
      ),
    ).rejects.toThrow(UnsafePathError)
    await expect(
      embedLocalImages(renderWechatMarkdown('![](配图/两%20盏灯.png)'), input, 'CON .html'),
    ).rejects.toThrow(UnsafePathError)
  })

  it('rejects text masquerading as an image and checks the limit before reading the file', async () => {
    const rendered = renderWechatMarkdown('![](配图/两%20盏灯.png)')
    writeFileSync(photo, 'not an image')
    await expect(embedLocalImages(rendered, input)).rejects.toThrow('格式')
    truncateSync(photo, 10 * 1024 * 1024 + 1)
    await expect(embedLocalImages(rendered, input)).rejects.toThrow('10 MiB')
  })

  it('preserves safety errors and never promotes empty unsafe HTML to success', async () => {
    const base = renderWechatMarkdown('# 测试')
    const unsafe = {
      ...base,
      html: '',
      valid: false,
      issues: [{ level: 'danger' as const, text: '最终 HTML 含有不安全的属性值' }],
    }
    const embedded = await embedLocalImages(unsafe, input)
    expect(embedded.valid).toBe(false)
    expect(embedded.html).toBe('')
    expect(embedded.issues).toEqual(unsafe.issues)
  })

  it('wraps malformed URL encoding, blocks bomb PNG / animated WebP / fake GIF, and caps embedded HTML size', async () => {
    await expect(
      embedLocalImages(renderWechatMarkdown('![](配图/img%ZZ.png)'), input),
    ).rejects.toThrow('URL 编码无效')

    // 4G x 4G bomb PNG with no IDAT
    const bombPng = Buffer.alloc(64)
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bombPng, 0)
    bombPng.writeUInt32BE(13, 8)
    bombPng.write('IHDR', 12)
    bombPng.writeUInt32BE(0xffffffff, 16)
    bombPng.writeUInt32BE(0xffffffff, 20)
    bombPng.write('IEND', 56)
    writeFileSync(photo, bombPng)
    await expect(
      embedLocalImages(renderWechatMarkdown('![](配图/两%20盏灯.png)'), input),
    ).rejects.toThrow('格式')

    // Animated WebP
    const animWebpPath = join(dir, '稿', '配图', 'anim.webp')
    const animWebp = Buffer.alloc(30)
    animWebp.write('RIFF', 0)
    animWebp.writeUInt32LE(22, 4)
    animWebp.write('WEBPVP8X', 8)
    animWebp.writeUInt32LE(10, 16)
    animWebp[20] = 0x02
    writeFileSync(animWebpPath, animWebp)
    await expect(
      embedLocalImages(renderWechatMarkdown('![](配图/anim.webp)'), input),
    ).rejects.toThrow('静态 WebP')

    // 39-byte fake GIF carrying <script>
    const fakeGifPath = join(dir, '稿', '配图', 'fake.gif')
    writeFileSync(
      fakeGifPath,
      Buffer.concat([
        Buffer.from('GIF89a'),
        Buffer.from([1, 0, 1, 0, 0, 0, 0]),
        Buffer.from('<script>alert(1)</script>'),
        Buffer.from([0x3b]),
      ]),
    )
    await expect(
      embedLocalImages(renderWechatMarkdown('![](配图/fake.gif)'), input),
    ).rejects.toThrow('格式')

    // Valid GIF accepted
    const okGifPath = join(dir, '稿', '配图', 'ok.gif')
    writeFileSync(
      okGifPath,
      Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'),
    )
    const gifRes = await embedLocalImages(renderWechatMarkdown('![](配图/ok.gif)'), input)
    expect(gifRes.valid).toBe(true)
    expect(gifRes.html).toContain('data:image/gif;base64,')

    // Duplicate image deduplication + HTML total size budget cap
    writeFileSync(photo, Buffer.from(png, 'base64'))
    const repeated = renderWechatMarkdown(
      '![](配图/两%20盏灯.png)\n\n![](配图/两%20盏灯.png)\n\n![](配图/两%20盏灯.png)',
    )
    const okRepeated = await embedLocalImages(repeated, input)
    expect(okRepeated.valid).toBe(true)
    await expect(embedLocalImages(repeated, input, undefined, { maxHtmlChars: 200 })).rejects.toThrow(
      '体积上限',
    )
  })
})
