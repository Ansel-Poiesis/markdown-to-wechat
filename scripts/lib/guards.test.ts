import {
  closeSync,
  existsSync,
  ftruncateSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { inspectImageHeader, InvalidImageError } from './image-guard'
import {
  assertInsideRoot,
  assertNoSymlinkAncestors,
  assertSafeLocalPath,
  assertSafeRelativePath,
  expectedRealpathForNewTarget,
  sameCanonicalPath,
  UnsafePathError,
} from './path-guard'
import { scanContent } from '../check-secrets.mjs'
import { MAX_FIXTURE_BYTES, readFixture, syncFeedbackMessages } from '../feedback-inbox'

const dir = mkdtempSync(join(tmpdir(), 'md2wechat-guards-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const validPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
  'base64',
)
const validGif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
const validJpeg = Buffer.from([
  0xff, 0xd8, 0xff, 0xc0, 0x00, 0x08, 0x08, 0x00, 0x02, 0x00, 0x03, 0x01, 0xff, 0xda, 0x00, 0x06,
  0x01, 0x01, 0x00, 0x00, 0x01, 0xff, 0xd9,
])

function makeStaticWebp(width = 3, height = 2): Buffer {
  const buf = Buffer.alloc(30)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(22, 4)
  buf.write('WEBPVP8 ', 8)
  buf.writeUInt32LE(10, 16)
  Buffer.from([0x9d, 0x01, 0x2a]).copy(buf, 23)
  buf.writeUInt16LE(width, 26)
  buf.writeUInt16LE(height, 28)
  return buf
}

describe('path-guard', () => {
  it.each([
    '\\\\server\\share\\a.md',
    '//server/share/a.md',
    '\\/server\\share\\a.md',
    '/\\server\\share\\a.md',
    '\\\\?\\C:\\temp\\a.md',
    'file:///C:/temp/a.md',
    'https://example.com/a.md',
    'safe.md:secret',
    'C:',
    'd:',
    'C:relative.md',
    'bad\u0000.md',
    'bad\n.md',
    'CON',
    'CON .md',
    'NUL .html',
    'dir/COM1   .txt',
    'CON .part.md',
    'PRN.txt',
    'AUX.md',
    'NUL.json',
    'CONIN$',
    'CONOUT$.md',
    'COM0.txt',
    'COM9.md',
    'LPT0.md',
    'LPT9.txt',
    'COM\u00b9.md',
    'COM\u00b2.txt',
    'COM\u00b3',
    'LPT\u00b9.md',
    'LPT\u00b2.md',
    'LPT\u00b3.md',
    'dir/trailing.',
    'dir/trailing ',
  ])('rejects unsafe local path: %s', (badPath) => {
    expect(() => assertSafeLocalPath(badPath)).toThrow(UnsafePathError)
  })

  it('rejects absolute and parent-traversal paths in assertSafeRelativePath', () => {
    expect(assertSafeRelativePath('sub/article.md')).toBe('sub/article.md')
    for (const bad of ['../secret.md', 'a/../../secret.md', '/etc/passwd', 'C:\\Windows\\win.ini']) {
      expect(() => assertSafeRelativePath(bad)).toThrow(UnsafePathError)
    }
  })

  it('detects nested symlink / Windows NTFS Junction ancestors for existing and new paths', () => {
    const workspace = join(dir, 'workspace')
    const outside = join(dir, 'outside')
    mkdirSync(workspace, { recursive: true })
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(outside, 'secret.md'), '# secret')
    const linkDir = join(workspace, 'link-dir')
    symlinkSync(outside, linkDir, process.platform === 'win32' ? 'junction' : 'dir')

    expect(() => assertNoSymlinkAncestors(join(linkDir, 'secret.md'))).toThrow(UnsafePathError)
    expect(() => expectedRealpathForNewTarget(join(linkDir, 'escaped', 'job'))).toThrow(
      UnsafePathError,
    )
    expect(() => assertInsideRoot(workspace, join(linkDir, 'secret.md'))).toThrow(UnsafePathError)

    const safeFile = join(workspace, 'safe.md')
    writeFileSync(safeFile, '# ok')
    expect(assertInsideRoot(workspace, safeFile)).toContain('safe.md')
  })

  it('allows normal Windows drive paths and non-reserved names with spaces before extension', () => {
    expect(assertSafeLocalPath('C:\\work\\article.md')).toBe('C:\\work\\article.md')
    expect(assertSafeLocalPath('C:\\work\\console .md')).toBe('C:\\work\\console .md')
    expect(assertSafeLocalPath('dir/my con.md')).toBe('dir/my con.md')
  })
})

describe('feedback-inbox path guard and 8 MiB fixture cap', () => {
  it('blocks unsafe/junction fixture and output paths and enforces the 8 MiB fixture cap', () => {
    const inboxRoot = join(dir, 'feedback-guard')
    const outside = join(inboxRoot, 'outside')
    mkdirSync(outside, { recursive: true })
    const validFixture = join(outside, 'ok.json')
    writeFileSync(validFixture, '[]', 'utf8')
    const linkDir = join(inboxRoot, 'link-inbox')
    symlinkSync(outside, linkDir, process.platform === 'win32' ? 'junction' : 'dir')

    expect(() => readFixture('CON .md')).toThrow(UnsafePathError)
    expect(() => readFixture('\\\\server\\share\\fixture.json')).toThrow(UnsafePathError)
    expect(() => readFixture(join(linkDir, 'ok.json'))).toThrow(UnsafePathError)
    expect(() => syncFeedbackMessages([], join(linkDir, 'out'), 'owner@example.com')).toThrow(
      UnsafePathError,
    )
    expect(() => syncFeedbackMessages([], 'C:', 'owner@example.com')).toThrow(UnsafePathError)

    const hugeFixture = join(inboxRoot, 'huge.json')
    const fd = openSync(hugeFixture, 'wx')
    try {
      ftruncateSync(fd, MAX_FIXTURE_BYTES + 1)
    } finally {
      closeSync(fd)
    }
    expect(() => readFixture(hugeFixture)).toThrow('8 MiB')
    expect(readFixture(validFixture)).toEqual([])
  })
})

describe('image-guard', () => {
  it('accepts valid PNG, JPEG (including tiny zero padding), static WebP, and optional GIF', () => {
    expect(inspectImageHeader(validPng)).toMatchObject({ format: 'png', width: 1, height: 1 })
    expect(inspectImageHeader(validJpeg)).toMatchObject({ format: 'jpeg', width: 3, height: 2 })
    const paddedJpeg = Buffer.concat([validJpeg, Buffer.from([0x00, 0x00, 0xff])])
    expect(inspectImageHeader(paddedJpeg)).toMatchObject({ format: 'jpeg', width: 3, height: 2 })
    expect(inspectImageHeader(makeStaticWebp(12, 8))).toMatchObject({
      format: 'webp',
      width: 12,
      height: 8,
    })
    expect(() => inspectImageHeader(validGif)).toThrow(InvalidImageError)
    expect(inspectImageHeader(validGif, { allowGif: true })).toMatchObject({
      format: 'gif',
      width: 1,
      height: 1,
    })
  })

  it('rejects bomb PNGs, 1-byte fake IDAT PNGs, JPEG polyglots, animated WebP, and fake GIFs', () => {
    // 1. Bomb PNG (4G x 4G, no IDAT)
    const bombPng = Buffer.alloc(64)
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bombPng, 0)
    bombPng.writeUInt32BE(13, 8)
    bombPng.write('IHDR', 12)
    bombPng.writeUInt32BE(0xffffffff, 16)
    bombPng.writeUInt32BE(0xffffffff, 20)
    bombPng[24] = 8
    bombPng[25] = 2
    bombPng.writeUInt32BE(0, 52)
    bombPng.write('IEND', 56)
    expect(() => inspectImageHeader(bombPng)).toThrow(InvalidImageError)

    // 2. PNG with 1-byte invalid zlib IDAT
    const fakeIdatPng = Buffer.concat([
      validPng.subarray(0, 33),
      Buffer.from([0, 0, 0, 1]),
      Buffer.from('IDAT'),
      Buffer.from([0x00]),
      Buffer.from([0, 0, 0, 0]),
      Buffer.from([0, 0, 0, 0]),
      Buffer.from('IEND'),
      Buffer.from([0, 0, 0, 0]),
    ])
    expect(() => inspectImageHeader(fakeIdatPng)).toThrow(InvalidImageError)

    // 3. JPEG with trailing script polyglot after EOI
    const trailingScriptJpeg = Buffer.concat([validJpeg, Buffer.from('<script>alert(1)</script>')])
    expect(() => inspectImageHeader(trailingScriptJpeg)).toThrow(InvalidImageError)

    // 4. JPEG with >16B trailing padding
    const hugePadJpeg = Buffer.concat([validJpeg, Buffer.alloc(32, 0x00)])
    expect(() => inspectImageHeader(hugePadJpeg)).toThrow(InvalidImageError)

    // 5. JPEG with raw <script> inside SOS scan
    const sosPolyglot = Buffer.from([
      0xff, 0xd8, 0xff, 0xc0, 0x00, 0x08, 0x08, 0x00, 0x02, 0x00, 0x03, 0x01, 0xff, 0xda, 0x00,
      0x06, 0x01, 0x01, 0x00, 0x00, ...Buffer.from('<script>alert(1)</script>'), 0xff, 0xd9,
    ])
    expect(() => inspectImageHeader(sosPolyglot)).toThrow(InvalidImageError)

    // 6. Animated WebP (VP8X with ANIM flag bit 0x02)
    const animWebp = Buffer.alloc(30)
    animWebp.write('RIFF', 0)
    animWebp.writeUInt32LE(22, 4)
    animWebp.write('WEBPVP8X', 8)
    animWebp.writeUInt32LE(10, 16)
    animWebp[20] = 0x02 // ANIM bit
    expect(() => inspectImageHeader(animWebp)).toThrow('静态 WebP')

    // 7. 39-byte fake GIF carrying <script>
    const fakeGif = Buffer.concat([
      Buffer.from('GIF89a'),
      Buffer.from([1, 0, 1, 0, 0, 0, 0]),
      Buffer.from('<script>alert(1)</script>'),
      Buffer.from([0x3b]),
    ])
    expect(() => inspectImageHeader(fakeGif, { allowGif: true })).toThrow(InvalidImageError)
  })
})

describe('check-secrets rules', () => {
  it('flags high-risk credentials and personal local paths while permitting placeholders', () => {
    const fakeGhp = ['gh', 'p_', 'A'.repeat(24)].join('')
    const fakePat = ['github', '_pat_', 'B'.repeat(24)].join('')
    const fakeAws = ['AK', 'IA', '1234567890ABCDEF'].join('')
    const fakePem = ['-----', 'BEGIN', ' RSA ', 'PRIVATE', ' KEY-----'].join('')
    const fakeWinPath = ['C:\\', 'Users', '\\alice\\project\\file.md'].join('')
    const fakeMacPath = ['/Users', '/alice/project/file.md'].join('')
    const fakeBearer = ['Authorization: ', 'Bearer ', 'x'.repeat(24)].join('')
    const fakeViteKey = ['VITE_', 'XIAOMI', '_API_KEY=1'].join('')
    const fakeXiaomiAssign = ['XIAOMI', '_API_KEY=', 'real_secret_token_9999'].join('')

    expect(scanContent(fakeGhp)).toContain('GitHub classic personal access token')
    expect(scanContent(fakePat)).toContain('GitHub fine-grained personal access token')
    expect(scanContent(fakeAws)).toContain('AWS Access Key ID')
    expect(scanContent(fakePem)).toContain('private key PEM header')
    expect(scanContent(fakeWinPath)).toContain('personal Windows absolute user path')
    expect(scanContent(fakeMacPath)).toContain('personal macOS absolute user path')
    expect(scanContent(fakeBearer)).toContain('hardcoded Authorization Bearer token')
    expect(scanContent(fakeViteKey)).toContain('forbidden Vite secret variable')
    expect(scanContent(fakeXiaomiAssign)).toContain('hardcoded MIMO/XIAOMI API key')

    // Clean code patterns must not false-positive
    expect(scanContent('process.env.MIMO_API_KEY || process.env.XIAOMI_API_KEY')).toEqual([])
    expect(scanContent('MIMO_API_KEY=your-key')).toEqual([])
    expect(scanContent('C:\\Users\\Public\\Documents\\file.md')).toEqual([])
  })
})

describe('canonical realpath consistency', () => {
  it('matches fs.promises.realpath including Windows 8.3 short paths', async () => {
    const actualTmp = await realpath(dir)
    expect(sameCanonicalPath(actualTmp, expectedRealpathForNewTarget(dir))).toBe(true)

    if (process.platform === 'win32' && existsSync('C:\\PROGRA~1')) {
      const actualProg = await realpath('C:\\PROGRA~1')
      const expectedProg = expectedRealpathForNewTarget('C:\\PROGRA~1')
      expect(sameCanonicalPath(actualProg, expectedProg)).toBe(true)
    }
  })
})
