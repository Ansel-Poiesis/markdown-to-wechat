#!/usr/bin/env node

import { mkdir, open, readFile, realpath, rename, stat, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { capabilities, reviewArticle } from './article-review'
import { embedLocalImages } from './embed-local-images'
import {
  assertNoSymlinkAncestors,
  assertSafeLocalPath,
  expectedRealpathForNewTarget,
  sameCanonicalPath,
  UnsafePathError,
} from './lib/path-guard'
import type { DesignThemeKey, EndMarkMode, FontFamilyKey, TocMode } from '@/types'
import {
  renderWechatMarkdown,
  toHtmlDocument,
  type RenderWechatOptions,
} from '@/services/wechatRenderer'

type OutputFormat = 'fragment' | 'document' | 'json' | 'review'

const INPUT_MAX_BYTES = 8 * 1024 * 1024

const HELP = `公众号 Markdown 渲染器

用法：
  npm run --silent render -- -- --input article.md --output article.html [参数]
  Get-Content -Raw article.md | npm run --silent render -- -- --format json

参数：
      --capabilities          列出当前版本、主题与组件支持，不读取文章
      --profile <name>       wechat|generic，默认 wechat；generic 保留真实外链并输出通用 HTML
  -i, --input <path>          Markdown 文件（最多 8 MiB）；省略时读取 stdin（最多 8 MiB）
  -o, --output <path>         输出文件；省略时写入 stdout
      --embed-images          嵌入原稿目录内相对引用的图片，需 --input。单张 10 MiB，合计 32 MiB
      --theme <name>          qiuhe|zhujian|songyan|yuebai|qingdai|zhuzhi|haitang|shupian|liujin|renwen|shuye|duizhao
      --code-theme <name>     paper|light|dark
      --font-family <name>    sans|serif|mono
      --font-size <number>    10-32
      --line-height <number>  1-3
      --page-margin <number>  0-48
      --accent <#RRGGBB>      强调色
      --text-color <#RRGGBB>  正文色
      --canvas <#RRGGBB>      画布色
      --toc <mode>            theme|show|hide
      --end-mark <mode>       theme|show|hide
      --end-mark-text <text>  自定义结尾标记
      --format <format>       fragment|document|json|review，review 只输出图位、强调与校验信息
      --title <text>          document 格式的网页标题
  -h, --help                  显示帮助
`

function detectRequestedFormat(rawArgs: string[]): OutputFormat | null {
  for (let i = 0; i < rawArgs.length; i += 1) {
    const arg = rawArgs[i]
    if (arg === '--format') {
      const value = rawArgs[i + 1]
      if (value === 'json' || value === 'review' || value === 'fragment' || value === 'document') {
        return value
      }
      return null
    }
    if (arg?.startsWith('--format=')) {
      const value = arg.slice('--format='.length)
      if (value === 'json' || value === 'review' || value === 'fragment' || value === 'document') {
        return value
      }
      return null
    }
  }
  return null
}

async function readBoundedFile(inputPath: string): Promise<string> {
  const resolved = resolve(assertSafeLocalPath(inputPath))
  assertNoSymlinkAncestors(resolved)
  const handle = await open(resolved, 'r')
  try {
    const info = await handle.stat()
    if (!info.isFile()) throw new Error('输入路径必须是普通文件')
    if (info.size > INPUT_MAX_BYTES) {
      throw new Error(`输入文件超出 ${INPUT_MAX_BYTES} 字节（8 MiB）上限`)
    }
    const buffer = Buffer.alloc(info.size + 1)
    let offset = 0
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, null)
      if (bytesRead === 0) break
      offset += bytesRead
      if (offset > INPUT_MAX_BYTES) {
        throw new Error(`输入文件超出 ${INPUT_MAX_BYTES} 字节（8 MiB）上限`)
      }
    }
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, offset))
    } catch (error) {
      if (error instanceof TypeError) throw new Error('输入文件不是有效的 UTF-8 编码')
      throw error
    }
  } finally {
    await handle.close()
  }
}

async function readStandardInput(): Promise<string> {
  if (process.stdin.isTTY)
    throw new Error('请使用 --input 指定 Markdown 文件，或通过 stdin 输入内容')
  const chunks: Buffer[] = []
  let totalBytes = 0
  for await (const rawChunk of process.stdin) {
    const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(String(rawChunk), 'utf8')
    totalBytes += chunk.byteLength
    if (totalBytes > INPUT_MAX_BYTES) {
      process.stdin.destroy()
      throw new Error(`标准输入超出 ${INPUT_MAX_BYTES} 字节（8 MiB）上限`)
    }
    chunks.push(chunk)
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, totalBytes))
  } catch (error) {
    if (error instanceof TypeError) throw new Error('标准输入不是有效的 UTF-8 编码')
    throw error
  }
}

async function main() {
  const args = process.argv.slice(2)
  if (args[0] === '--') args.shift()
  const { values } = parseArgs({
    args,
    options: {
      input: { type: 'string', short: 'i' },
      output: { type: 'string', short: 'o' },
      'embed-images': { type: 'boolean' },
      profile: { type: 'string' },
      theme: { type: 'string' },
      'code-theme': { type: 'string' },
      'font-family': { type: 'string' },
      'font-size': { type: 'string' },
      'line-height': { type: 'string' },
      'page-margin': { type: 'string' },
      accent: { type: 'string' },
      'text-color': { type: 'string' },
      canvas: { type: 'string' },
      toc: { type: 'string' },
      'end-mark': { type: 'string' },
      'end-mark-text': { type: 'string' },
      format: { type: 'string' },
      title: { type: 'string' },
      capabilities: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
    strict: true,
  })

  if (values.help) {
    process.stdout.write(HELP)
    return
  }

  if (values.capabilities) {
    const { version } = JSON.parse(
      await readFile(new URL('../package.json', import.meta.url), 'utf8'),
    )
    process.stdout.write(JSON.stringify(capabilities(version), null, 2) + '\n')
    return
  }
  if (values['embed-images'] && !values.input) {
    throw new Error('--embed-images 需要 --input 指定原稿，无法从 stdin 确定配图目录')
  }
  const format = parseFormat(values.format)
  let outputPath: string | undefined
  if (values.output) {
    outputPath = resolve(assertSafeLocalPath(values.output))
    assertNoSymlinkAncestors(outputPath)
  }
  const markdown = values.input
    ? await readBoundedFile(values.input)
    : await readStandardInput()
  const options: RenderWechatOptions = {
    profile: values.profile as 'wechat' | 'generic' | undefined,
    theme: values.theme as DesignThemeKey | undefined,
    codeTheme: values['code-theme'],
    fontFamily: values['font-family'] as FontFamilyKey | undefined,
    fontSize: optionalNumber('font-size', values['font-size']),
    lineHeight: optionalNumber('line-height', values['line-height']),
    pageMargin: optionalNumber('page-margin', values['page-margin']),
    accent: values.accent,
    textColor: values['text-color'],
    canvas: values.canvas,
    toc: values.toc as TocMode | undefined,
    endMark: values['end-mark'] as EndMarkMode | undefined,
    endMarkText: values['end-mark-text'],
  }
  const rendered = renderWechatMarkdown(markdown, options)
  const result =
    values['embed-images'] && values.input
      ? await embedLocalImages(rendered, values.input, outputPath)
      : rendered

  // Never write or overwrite an existing --output file with empty/broken HTML when validation fails.
  if (!result.valid && format !== 'json' && format !== 'review') {
    const issuesText = result.issues.map((issue) => issue.text).join('\n')
    if (issuesText) process.stderr.write(`${issuesText}\n`)
    process.exitCode = 2
    return
  }

  const output =
    format === 'review'
      ? JSON.stringify(reviewArticle(markdown, result), null, 2) + '\n'
      : format === 'json'
        ? `${JSON.stringify(result, null, 2)}\n`
        : format === 'document'
          ? toHtmlDocument(result.html, values.title, result.options.profile)
          : result.html

  if (outputPath) {
    assertNoSymlinkAncestors(outputPath)
    const target = await stat(outputPath, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
      return null
    })
    if (values.input) {
      const inputPath = resolve(values.input)
      const source = await stat(inputPath, { bigint: true })
      if (
        inputPath === outputPath ||
        (target && target.dev === source.dev && target.ino === source.ino)
      ) {
        throw new Error('输入与输出不能指向同一文件')
      }
    }
    const directory = dirname(outputPath)
    const expectedRealDir = expectedRealpathForNewTarget(directory)
    await mkdir(directory, { recursive: true })
    assertNoSymlinkAncestors(directory)
    const actualRealDir = await realpath(directory)
    if (!sameCanonicalPath(actualRealDir, expectedRealDir)) {
      throw new UnsafePathError('输出目录真实路径与预期不符，拒绝写入')
    }
    const temporary = resolve(actualRealDir, `.wechat-${randomUUID()}.tmp`)
    const handle = await open(temporary, 'wx', target ? Number(target.mode & 0o777n) : 0o666)
    try {
      try {
        await handle.writeFile(output, 'utf8')
        await handle.sync()
      } finally {
        await handle.close()
      }
      await rename(temporary, outputPath)
    } catch (error) {
      await unlink(temporary).catch(() => undefined)
      throw error
    }
  } else {
    process.stdout.write(output)
  }

  if (!result.valid) process.exitCode = 2
}

function optionalNumber(name: string, value: string | undefined): number | undefined {
  if (value === undefined) return undefined
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) throw new Error(`${name} 必须是数字`)
  return parsed
}

function parseFormat(value: string | undefined): OutputFormat {
  const format = value ?? 'fragment'
  if (format === 'fragment' || format === 'document' || format === 'json' || format === 'review')
    return format
  throw new Error('format 必须是 fragment、document、json 或 review')
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  const code = error instanceof UnsafePathError ? error.code : 'RENDER_FAILED'
  const requestedFormat = detectRequestedFormat(process.argv.slice(2))
  if (requestedFormat === 'json' || requestedFormat === 'review') {
    process.stdout.write(
      `${JSON.stringify({ ok: false, format: requestedFormat, error: { code, message }, exitCode: 1 }, null, 2)}\n`,
    )
  } else {
    process.stderr.write(`渲染失败：${message}\n`)
  }
  process.exitCode = 1
})
