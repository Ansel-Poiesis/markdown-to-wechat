import { createHash } from 'node:crypto'
import {
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import {
  AgentContractError,
  discoverAgentCapabilities,
  isAgentTaskId,
  parseAgentRequest,
  validateAgentRequest,
  type AgentRenderRequest,
} from '../src/agent/contract'
import { renderAgentArticle } from '../src/agent/render'
import { reviewArticle } from './article-review'
import {
  inspectImageHeader as inspectImageHeaderCore,
  InvalidImageError,
  type ImageHeader as CoreImageHeader,
} from './lib/image-guard'
import {
  assertInsideRoot,
  assertNoSymlinkAncestors,
  assertSafeLocalPath,
  assertSafeRelativePath,
  canonicalRealpathSync,
  expectedRealpathForNewTarget,
  sameCanonicalPath,
  UnsafePathError,
} from './lib/path-guard'

const REQUEST_MAX_BYTES = 16 * 1024 * 1024
const SOURCE_MAX_BYTES = 8 * 1024 * 1024
const ARTIFACT_MAX_BYTES = 24 * 1024 * 1024
const IMAGE_MAX_BYTES = 50 * 1024 * 1024
const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'

class AgentCliError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly exitCode = 1,
  ) {
    super(message)
  }
}

function wrapPathGuard<T>(fn: () => T): T {
  try {
    return fn()
  } catch (error) {
    if (error instanceof UnsafePathError) {
      throw new AgentCliError(error.code, error.message, 1)
    }
    throw error
  }
}

function localPath(value: string): string {
  return wrapPathGuard(() => assertSafeLocalPath(value))
}

function decodeUtf8(buffer: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch (error) {
    if (error instanceof TypeError)
      throw new AgentCliError('INVALID_UTF8', '输入必须是有效 UTF-8 文件')
    throw error
  }
}

/** Allocate only after stat, then bounded reads: concurrent growth cannot bypass the cap. */
function readBounded(path: string, maximum: number): Buffer {
  wrapPathGuard(() => assertNoSymlinkAncestors(path))
  const entry = lstatSync(path)
  if (entry.isSymbolicLink() || !entry.isFile())
    throw new AgentCliError('UNSAFE_PATH', '只接受普通文件，不接受符号链接或设备')
  const fd = openSync(path, 'r')
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size > maximum)
      throw new AgentCliError('FILE_TOO_LARGE', `文件必须是最多 ${maximum} 字节的普通文件`)
    const buffer = Buffer.alloc(stat.size + 1)
    let length = 0
    while (length < buffer.length) {
      const count = readSync(fd, buffer, length, buffer.length - length, null)
      if (!count) break
      length += count
    }
    const after = fstatSync(fd)
    if (length !== stat.size || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs)
      throw new AgentCliError('FILE_CHANGED', '读取时文件发生变化，请重试')
    return buffer.subarray(0, length)
  } finally {
    closeSync(fd)
  }
}

function readUtf8(path: string, maximum: number): string {
  return decodeUtf8(readBounded(path, maximum))
}

function loadRequest(
  pathValue: string,
  options: { allowExternalInput?: boolean } = {},
): AgentRenderRequest {
  const path = resolve(localPath(pathValue))
  wrapPathGuard(() => assertNoSymlinkAncestors(path))
  if (extname(path).toLowerCase() !== '.json')
    throw new AgentCliError('INVALID_REQUEST_PATH', '请求文件必须是 .json')
  const request = parseAgentRequest(readUtf8(path, REQUEST_MAX_BYTES), 'cli')
  if (request.inputPath === undefined) return request

  const requestDir = dirname(path)
  const rawInputPath = localPath(request.inputPath)
  let input: string
  if (options.allowExternalInput) {
    input = resolve(requestDir, rawInputPath)
    wrapPathGuard(() => assertNoSymlinkAncestors(input))
  } else {
    wrapPathGuard(() => assertSafeRelativePath(rawInputPath))
    const candidate = resolve(requestDir, rawInputPath)
    input = wrapPathGuard(() => assertInsideRoot(requestDir, candidate))
  }

  if (!['.md', '.markdown', '.txt'].includes(extname(input).toLowerCase()))
    throw new AgentCliError('INVALID_SOURCE_PATH', 'inputPath 仅接受 .md / .markdown / .txt 文件')
  const { inputPath: _inputPath, ...rest } = request
  return validateAgentRequest({ ...rest, markdown: readUtf8(input, SOURCE_MAX_BYTES) }, 'browser')
}

interface Artifact {
  path: string
  sha256: string
  bytes: number
}

function createJob(request: AgentRenderRequest, outputRoot: string) {
  // Render before writing: input/expansion errors leave no misleading partial job.
  const result = renderAgentArticle(request)
  const review = reviewArticle(request.markdown!, result.rendered)
  const files: Record<string, string> = {
    'article.md': request.markdown!,
    'request.json': json(result.request),
    'article.fragment.html': result.rendered.html,
    'article.html': result.document,
    'render.json': json(result.rendered),
    'compatibility.json': json(result.compatibility),
    'review.json': json(review),
  }
  if (result.imagegen) {
    files['imagegen-task.json'] = json(result.imagegen)
    files['imagegen-prompt.txt'] = result.imagegen.prompt
  }
  const root = resolve(localPath(outputRoot))
  // Validate ALL existing ancestors BEFORE mkdirSync so a parent NTFS Junction cannot redirect creation.
  const expectedRealRoot = wrapPathGuard(() => expectedRealpathForNewTarget(root))
  mkdirSync(root, { recursive: true })
  wrapPathGuard(() => assertNoSymlinkAncestors(root))
  const actualRealRoot = canonicalRealpathSync(root)
  if (!sameCanonicalPath(actualRealRoot, expectedRealRoot)) {
    throw new AgentCliError('UNSAFE_PATH', 'output-root 真实路径与预期不符，拒绝写入')
  }
  const jobDir = join(actualRealRoot, request.taskId)
  try {
    mkdirSync(jobDir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST')
      throw new AgentCliError('JOB_EXISTS', '任务目录已存在；请使用新 taskId，不会覆盖原任务', 3)
    throw error
  }
  const artifacts: Artifact[] = []
  try {
    for (const [path, content] of Object.entries(files)) {
      writeFileSync(join(jobDir, path), content, { flag: 'wx', encoding: 'utf8' })
      artifacts.push({ path, sha256: sha256(content), bytes: Buffer.byteLength(content) })
    }
    const manifest = {
      schemaVersion: 1,
      taskId: request.taskId,
      output: request.output,
      status: result.status,
      createdAt: new Date().toISOString(),
      artifacts,
      compatibility: result.compatibility,
      humanReview: 'required',
      publication: 'not_started',
      integrityScope:
        'sha256 detects changed files; this local manifest is not a signed attestation',
    }
    writeFileSync(join(jobDir, 'manifest.json'), json(manifest), { flag: 'wx' })
    return {
      ok: result.status !== 'compatibility_failed',
      schemaVersion: 1,
      command: 'render',
      jobDir,
      manifest,
      exitCode: result.status === 'compatibility_failed' ? 2 : 0,
    }
  } catch (error) {
    throw new AgentCliError(
      'JOB_WRITE_FAILED',
      `任务写入失败，保留目录供检查且不会覆盖：${jobDir}；${error instanceof Error ? error.message : '未知 IO 错误'}`,
    )
  }
}

export type ImageHeader = Exclude<CoreImageHeader, { format: 'gif' }>

/** Header/container checks only. They do not prove complete decode, visual quality or OCR fidelity. */
export function inspectImageHeader(buffer: Buffer): ImageHeader {
  try {
    return inspectImageHeaderCore(buffer, { allowGif: false }) as ImageHeader
  } catch (error) {
    if (error instanceof InvalidImageError) {
      throw new AgentCliError(error.code, error.message, 4)
    }
    throw error
  }
}

function attachImage(jobValue: string, imageValue: string) {
  const jobDir = resolve(localPath(jobValue))
  wrapPathGuard(() => assertNoSymlinkAncestors(jobDir))
  const jobEntry = lstatSync(jobDir)
  if (!jobEntry.isDirectory() || jobEntry.isSymbolicLink())
    throw new AgentCliError('INVALID_JOB', '任务必须是普通目录', 3)
  const manifestBytes = readBounded(join(jobDir, 'manifest.json'), 1024 * 1024)
  const manifest = JSON.parse(decodeUtf8(manifestBytes)) as Record<string, unknown>
  const manifestKeys = [
    'schemaVersion',
    'taskId',
    'output',
    'status',
    'createdAt',
    'artifacts',
    'compatibility',
    'humanReview',
    'publication',
    'integrityScope',
  ]
  if (
    !manifest ||
    typeof manifest !== 'object' ||
    Array.isArray(manifest) ||
    Object.keys(manifest).some((key) => !manifestKeys.includes(key))
  )
    throw new AgentCliError('INVALID_JOB', '任务清单包含未知字段或无效结构', 3)
  if (
    !manifest ||
    manifest.schemaVersion !== 1 ||
    !isAgentTaskId(manifest.taskId) ||
    manifest.taskId !== basename(jobDir) ||
    manifest.output !== 'imagegen-long' ||
    manifest.status !== 'waiting_for_imagegen' ||
    manifest.publication !== 'not_started' ||
    manifest.humanReview !== 'required'
  ) {
    throw new AgentCliError('INVALID_JOB_STATE', '只可将真实图片接回 waiting_for_imagegen 任务', 3)
  }
  const requiredArtifacts = [
    'article.md',
    'request.json',
    'article.fragment.html',
    'article.html',
    'render.json',
    'compatibility.json',
    'imagegen-task.json',
    'imagegen-prompt.txt',
  ]
  const allowedArtifacts = new Set([...requiredArtifacts, 'review.json'])
  if (
    !Array.isArray(manifest.artifacts) ||
    manifest.artifacts.length < requiredArtifacts.length ||
    manifest.artifacts.length > allowedArtifacts.size
  )
    throw new AgentCliError('INTEGRITY_FAILED', '任务制品清单不完整', 4)

  const seen = new Set<string>()
  let verifiedRequestBytes: Buffer | undefined
  for (const item of manifest.artifacts as Artifact[]) {
    if (
      !item ||
      typeof item !== 'object' ||
      Object.keys(item).some((key) => !['path', 'sha256', 'bytes'].includes(key)) ||
      !allowedArtifacts.has(item.path) ||
      seen.has(item.path) ||
      !/^[a-f0-9]{64}$/.test(item.sha256) ||
      !Number.isSafeInteger(item.bytes) ||
      item.bytes < 0 ||
      item.bytes > ARTIFACT_MAX_BYTES
    ) {
      throw new AgentCliError('INTEGRITY_FAILED', '任务制品路径/哈希/字节数无效', 4)
    }
    seen.add(item.path)
    const buffer = readBounded(join(jobDir, item.path), ARTIFACT_MAX_BYTES)
    if (buffer.length !== item.bytes || sha256(buffer) !== item.sha256)
      throw new AgentCliError('INTEGRITY_FAILED', `任务制品已变化：${item.path}`, 4)
    if (item.path === 'request.json') verifiedRequestBytes = buffer
  }
  if (!requiredArtifacts.every((name) => seen.has(name)) || !verifiedRequestBytes) {
    throw new AgentCliError('INTEGRITY_FAILED', '任务制品清单缺少必需制品', 4)
  }
  // Reuse the already hash-verified request.json buffer directly (eliminates TOCTOU second read).
  const request = parseAgentRequest(decodeUtf8(verifiedRequestBytes))
  if (request.taskId !== manifest.taskId || request.output !== 'imagegen-long')
    throw new AgentCliError('INVALID_JOB_STATE', '任务合同与清单不一致', 3)
  const imagePath = resolve(localPath(imageValue))
  wrapPathGuard(() => assertNoSymlinkAncestors(imagePath))
  const buffer = readBounded(imagePath, IMAGE_MAX_BYTES)
  const header = inspectImageHeader(buffer)
  const attachmentDir = join(jobDir, 'image-attachment')
  try {
    mkdirSync(attachmentDir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST')
      throw new AgentCliError(
        'ATTACHMENT_EXISTS',
        '图片回执目录已存在；不会覆盖原图或已有/未完成的回执',
        3,
      )
    throw error
  }
  const filename = 'generated-image' + header.extension
  writeFileSync(join(attachmentDir, filename), buffer, { flag: 'wx' })
  const receipt = {
    schemaVersion: 1,
    taskId: request.taskId,
    status: 'needs_review',
    createdAt: new Date().toISOString(),
    manifestSha256: sha256(manifestBytes),
    image: { path: filename, sha256: sha256(buffer), bytes: buffer.length, ...header },
    validation: 'header_and_container_only; no complete image decode or OCR',
    providerProvenance: 'caller_supplied; file does not attest which generator produced it',
    humanReview: 'required',
    textFidelity: 'unverified',
    publication: 'not_started',
  }
  writeFileSync(join(attachmentDir, 'receipt.json'), json(receipt), { flag: 'wx' })
  return {
    ok: true,
    schemaVersion: 1,
    command: 'attach-image',
    jobDir,
    receiptPath: join(attachmentDir, 'receipt.json'),
    receipt,
    exitCode: 0,
  }
}

export function runAgentCli(args: string[]) {
  const parsed = parseArgs({
    args,
    allowPositionals: true,
    strict: true,
    tokens: true,
    options: {
      request: { type: 'string' },
      'output-root': { type: 'string' },
      'job-dir': { type: 'string' },
      image: { type: 'string' },
      'allow-external-input': { type: 'boolean' },
    },
  })
  const optionNames = parsed.tokens
    .filter((token) => token.kind === 'option')
    .map((token) => token.name)
  if (new Set(optionNames).size !== optionNames.length)
    throw new AgentCliError('INVALID_ARGUMENT', '同一参数不能重复提供')
  const command = parsed.positionals[0]
  if (parsed.positionals.length !== 1 || !command)
    throw new AgentCliError(
      'INVALID_COMMAND',
      '命令：discover | validate --request file.json [--allow-external-input] | render --request file.json --output-root jobs [--allow-external-input] | attach-image --job-dir job --image image.png',
    )
  const required: Record<string, string[]> = {
    discover: [],
    validate: ['request'],
    render: ['request', 'output-root'],
    'attach-image': ['job-dir', 'image'],
  }
  const optional: Record<string, string[]> = {
    discover: [],
    validate: ['allow-external-input'],
    render: ['allow-external-input'],
    'attach-image': [],
  }
  if (!Object.hasOwn(required, command)) throw new AgentCliError('INVALID_COMMAND', '未知命令')
  const allowed = new Set([...required[command]!, ...optional[command]!])
  for (const name of Object.keys(parsed.values))
    if (!allowed.has(name)) throw new AgentCliError('INVALID_ARGUMENT', `此命令不接受 --${name}`)
  for (const name of required[command]!)
    if (!parsed.values[name as keyof typeof parsed.values])
      throw new AgentCliError('MISSING_ARGUMENT', `缺少 --${name}`)
  if (command === 'discover')
    return { ok: true, command, ...discoverAgentCapabilities(), exitCode: 0 }
  if (command === 'attach-image')
    return attachImage(parsed.values['job-dir']!, parsed.values.image!)
  const request = loadRequest(parsed.values.request!, {
    allowExternalInput: Boolean(parsed.values['allow-external-input']),
  })
  if (command === 'validate')
    return {
      ok: true,
      schemaVersion: 1,
      command,
      taskId: request.taskId,
      status: 'validated',
      request,
      scope: 'schema and bounded input only; render and compatibility not checked',
      exitCode: 0,
    }
  return createJob(request, parsed.values['output-root']!)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = runAgentCli(process.argv.slice(2))
    process.stdout.write(json(result))
    process.exitCode = result.exitCode
  } catch (error) {
    const exitCode = error instanceof AgentCliError ? error.exitCode : 1
    const code =
      error instanceof AgentCliError ||
      error instanceof AgentContractError ||
      error instanceof UnsafePathError ||
      error instanceof InvalidImageError
        ? error.code
        : 'COMMAND_FAILED'
    process.stdout.write(
      json({
        ok: false,
        schemaVersion: 1,
        error: { code, message: error instanceof Error ? error.message : '命令执行失败' },
        exitCode,
      }),
    )
    process.exitCode = exitCode
  }
}
