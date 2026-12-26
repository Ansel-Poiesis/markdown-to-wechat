#!/usr/bin/env node

import { mkdir, open, readFile, rename, stat, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { capabilities, reviewArticle } from './article-review'
import { embedLocalImages } from './embed-local-images'
import type { DesignThemeKey, EndMarkMode, FontFamilyKey, TocMode } from '@/types'
import {
  renderWechatMarkdown,
  toHtmlDocument,
  type RenderWechatOptions,
} from '@/services/wechatRenderer'

type OutputFormat = 'fragment' | 'document' | 'json' | 'review'

const HELP = `公众号 Markdown 渲染器

用法：
  npm run --silent render -- -- --input article.md --output article.html [参数]
  Get-Content -Raw article.md | npm run --silent render -- -- --format json

参数：
      --capabilities          列出当前版本、主题与组件支持，不读取文章
      --profile <name>       wechat|generic，默认 wechat；generic 保留真实外链并输出通用 HTML
  -i, --input <path>          Markdown 文件；省略时读取 stdin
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
    const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
    process.stdout.write(JSON.stringify(capabilities(version), null, 2) + '\n')
    return
  }
  if (values['embed-images'] && !values.input) {
    throw new Error('--embed-images 需要 --input 指定原稿，无法从 stdin 确定配图目录')
  }
  const markdown = values.input
    ? await readFile(resolve(values.input), 'utf8')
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
  const format = parseFormat(values.format)
  const rendered = renderWechatMarkdown(markdown, options)
  const result = values['embed-images'] && values.input
    ? await embedLocalImages(rendered, values.input, values.output)
    : rendered
  if (values['embed-images'] && values.output && !result.valid) {
    process.stderr.write(result.issues.map((issue) => issue.text).join('\n') + '\n')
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

  if (values.output) {
    const outputPath = resolve(values.output)
    const target = await stat(outputPath, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
      return null
    })
    if (values.input) {
      const inputPath = resolve(values.input)
      const source = await stat(inputPath, { bigint: true })
      if (inputPath === outputPath || (target && target.dev === source.dev && target.ino === source.ino)) {
        throw new Error('输入与输出不能指向同一文件')
      }
    }
    const directory = dirname(outputPath)
    await mkdir(directory, { recursive: true })
    const temporary = resolve(directory, `.wechat-${randomUUID()}.tmp`)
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
      await unlink(temporary)
      throw error
    }
  } else {
    process.stdout.write(output)
  }

  if (!result.valid) process.exitCode = 2
}

async function readStandardInput(): Promise<string> {
  if (process.stdin.isTTY)
    throw new Error('请使用 --input 指定 Markdown 文件，或通过 stdin 输入内容')
  process.stdin.setEncoding('utf8')
  let markdown = ''
  for await (const chunk of process.stdin) markdown += chunk
  return markdown
}

function optionalNumber(name: string, value: string | undefined): number | undefined {
  if (value === undefined) return undefined
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) throw new Error(`${name} 必须是数字`)
  return parsed
}

function parseFormat(value: string | undefined): OutputFormat {
  const format = value ?? 'fragment'
  if (format === 'fragment' || format === 'document' || format === 'json' || format === 'review') return format
  throw new Error('format 必须是 fragment、document、json 或 review')
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  process.stderr.write(`渲染失败：${message}\n`)
  process.exitCode = 1
})
