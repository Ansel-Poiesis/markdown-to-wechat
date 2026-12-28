import { lstatSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'

const MAX_PATH_LENGTH = 4096
const WINDOWS_RESERVED_DEVICE_RE =
  /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9\u00b9\u00b2\u00b3])$/i

export class UnsafePathError extends Error {
  public readonly code = 'UNSAFE_PATH'

  constructor(message: string) {
    super(message)
    this.name = 'UnsafePathError'
  }
}

/**
 * Validate a local filesystem path before any FS operation.
 * Blocks mixed-slash UNC (`\/`, `/\`, `\\`, `//`, `\\?\`), URL schemes,
 * NTFS Alternate Data Streams, NUL/control characters, and Windows reserved device names.
 */
export function assertSafeLocalPath(rawPath: string): string {
  if (typeof rawPath !== 'string' || !rawPath || rawPath.length > MAX_PATH_LENGTH) {
    throw new UnsafePathError('仅接受长度在 1–4096 字符以内的普通本地路径')
  }
  for (let index = 0; index < rawPath.length; index += 1) {
    const code = rawPath.charCodeAt(index)
    if (code < 32 || code === 0x7f) {
      throw new UnsafePathError('本地路径不能含 NUL 或控制字符')
    }
  }

  // Normalize forward slashes to backslashes first so mixed-slash UNC prefixes
  // like `\/host\share`, `/\host\share`, `\\?\C:\...`, `//host/share` are caught uniformly.
  const normalized = rawPath.replaceAll('/', '\\')
  if (normalized.startsWith('\\\\') || /[<>"|?*]/.test(normalized)) {
    throw new UnsafePathError('仅接受普通本地路径，不接受网络、设备、通配符或扩展前缀路径')
  }

  // Only allow a single colon as a standard Windows drive root (`C:\`),
  // rejecting bare drive letters (`C:`), drive-relative `C:foo`, URL schemes (`file://`, `http:`), and NTFS ADS (`a.md:stream`).
  const withoutDrive = normalized.replace(/^[A-Za-z]:\\/, '')
  if (withoutDrive.includes(':')) {
    throw new UnsafePathError('本地路径不能包含 URL 协议、驱动器相对路径或 NTFS 备用数据流 (ADS)')
  }

  const segments = withoutDrive.split('\\')
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') continue
    if (/[. ]$/.test(segment)) {
      throw new UnsafePathError(`路径包含非规范尾随字符：${segment}`)
    }
    const stem = (segment.split('.', 1)[0] ?? '').trimEnd()
    if (WINDOWS_RESERVED_DEVICE_RE.test(stem)) {
      throw new UnsafePathError(`路径包含 Windows 保留设备名：${segment}`)
    }
  }

  return rawPath
}

/**
 * Validate a strictly relative local path (no leading slash, no drive prefix, no `..` traversal).
 */
export function assertSafeRelativePath(rawPath: string): string {
  assertSafeLocalPath(rawPath)
  if (isAbsolute(rawPath) || /^[\\/]|^[A-Za-z]:/.test(rawPath)) {
    throw new UnsafePathError('仅接受相对路径，不接受绝对路径或驱动器路径')
  }
  const segments = rawPath.replaceAll('/', '\\').split('\\')
  if (segments.includes('..')) {
    throw new UnsafePathError('相对路径不允许包含 .. 越界跳转')
  }
  return rawPath
}

/**
 * Walk every existing ancestor from drive/filesystem root down to targetPath,
 * rejecting any symlink or Windows NTFS Junction along the way.
 */
export function assertNoSymlinkAncestors(targetPath: string): void {
  const resolved = resolve(targetPath)
  const { root } = parse(resolved)
  const tail = resolved.slice(root.length)
  const segments = tail.split(/[\\/]+/).filter(Boolean)

  let current = root
  for (const segment of segments) {
    current = join(current, segment)
    try {
      const stat = lstatSync(current)
      if (stat.isSymbolicLink()) {
        throw new UnsafePathError(`路径经过符号链接或目录联接：${current}`)
      }
    } catch (error) {
      if (error instanceof UnsafePathError) throw error
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        break
      }
      throw error
    }
  }
}

/**
 * Resolve the OS-native canonical realpath (matching `fs.promises.realpath`, including
 * expanding Windows 8.3 short path segments like `RUNNER~1` -> `runneradmin`).
 */
export function canonicalRealpathSync(targetPath: string): string {
  return realpathSync.native(targetPath)
}

function isStrictlyInside(base: string, target: string): boolean {
  const rel = relative(base, target)
  return rel !== '' && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
}

/**
 * Verify that candidatePath is strictly inside baseRoot both lexically and after realpath resolution.
 * Returns the canonical realpath of candidatePath.
 */
export function assertInsideRoot(baseRoot: string, candidatePath: string): string {
  const resolvedBase = resolve(baseRoot)
  const resolvedCandidate = resolve(candidatePath)
  if (!isStrictlyInside(resolvedBase, resolvedCandidate)) {
    throw new UnsafePathError('目标路径超出允许的根目录范围')
  }

  assertNoSymlinkAncestors(resolvedBase)
  assertNoSymlinkAncestors(resolvedCandidate)

  const realBase = canonicalRealpathSync(resolvedBase)
  const realCandidate = canonicalRealpathSync(resolvedCandidate)
  if (!isStrictlyInside(realBase, realCandidate)) {
    throw new UnsafePathError('目标真实路径超出允许的根目录范围')
  }
  return realCandidate
}

/**
 * Compute the expected realpath for a target path that may not exist yet by resolving its
 * deepest existing ancestor (which must not traverse any symlink/junction).
 */
export function expectedRealpathForNewTarget(targetPath: string): string {
  const resolved = resolve(targetPath)
  assertNoSymlinkAncestors(resolved)

  let existing = resolved
  while (true) {
    try {
      lstatSync(existing)
      break
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error
      const parent = dirname(existing)
      if (parent === existing) break
      existing = parent
    }
  }

  const realExisting = canonicalRealpathSync(existing)
  const suffix = relative(existing, resolved)
  return suffix ? join(realExisting, suffix) : realExisting
}

export function sameCanonicalPath(a: string, b: string): boolean {
  const left = resolve(a)
  const right = resolve(b)
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right
}
