import { spawnSync } from 'node:child_process'
import { linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { renderWechatMarkdown } from '../src/services/wechatRenderer'

const cli = fileURLToPath(import.meta.resolve('tsx/cli'))
function run(args: string[], input = '# 测试\n\n正文') {
  return spawnSync(process.execPath, [cli, '--tsconfig', 'tsconfig.node.json', 'scripts/render-wechat.ts', ...args], {
    cwd: process.cwd(), input, encoding: 'utf8', timeout: 10_000,
    maxBuffer: 12 * 1024 * 1024, windowsHide: true,
  })
}

describe('render CLI process contract', () => {
  it('renders stdin with exactly the shared core output', () => {
    const markdown = '# 合同\n\n`**literal**` 与 [链接](https://example.com/?a=1&b=2)'
    const result = run(['--format', 'json'], markdown)
    expect(result.error).toBeUndefined()
    expect(result.status).toBe(0)
    expect(JSON.parse(result.stdout)).toEqual(renderWechatMarkdown(markdown))
  })

  it('returns the validation report with exit code 2 for invalid HTML', () => {
    const result = run(['--format', 'json'], '![示意图](./figure.png)')
    expect(result.status).toBe(2)
    expect(JSON.parse(result.stdout).valid).toBe(false)
  })

  it('rejects invalid parameters on stderr with no success output', () => {
    const result = run(['--font-size', 'NaN'])
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('font-size 必须是数字')
    expect(result.stdout).toBe('')
  })

  it('exports a generic document to a UTF-8 path and escapes the title', () => {
    const directory = mkdtempSync(join(tmpdir(), 'wechat-cli-test-'))
    if (!resolve(directory).startsWith(resolve(tmpdir()) + sep)) throw new Error('Invalid cleanup path')
    try {
      const output = join(directory, '中文文章.html')
      const result = run(['--profile', 'generic', '--format', 'document', '--title', '<标题>', '--output', output], '[链接](https://example.com)')
      expect(result.status).toBe(0)
      const html = readFileSync(output, 'utf8')
      expect(html).toContain('<title>&lt;标题&gt;</title>')
      expect(html).toContain('href="https://example.com"')
      expect(html).not.toContain('leaf=')
    } finally {
      // This test owns precisely this mkdtemp directory, never a caller-provided path.
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('rejects relative aliases and hard links without changing the input', () => {
    const root = mkdtempSync(join(tmpdir(), 'wechat-cli-test-'))
    try {
      const input = join(root, 'source.md')
      const alias = join(root, 'alias.md')
      writeFileSync(input, '# original')
      linkSync(input, alias)
      for (const output of [root + '/./source.md', alias]) {
        const result = run(['-i', input, '-o', output])
        expect(result.status).toBe(1)
        expect(result.stderr).toContain('同一文件')
        expect(readFileSync(input, 'utf8')).toBe('# original')
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('replaces an existing output atomically and cleans up a failed rename', () => {
    const root = mkdtempSync(join(tmpdir(), 'wechat-cli-test-'))
    try {
      const output = join(root, 'output')
      const previous = join(root, 'previous')
      writeFileSync(output, 'previous version')
      linkSync(output, previous)
      expect(run(['-o', output]).status).toBe(0)
      expect(readFileSync(previous, 'utf8')).toBe('previous version')
      expect(readFileSync(output, 'utf8')).toContain('正文')
      const savedOutput = readFileSync(output)
      expect(run(['--font-size', 'invalid', '-o', output]).status).toBe(1)
      expect(readFileSync(output)).toEqual(savedOutput)
      const blocked = join(root, 'blocked')
      mkdirSync(blocked)
      writeFileSync(join(blocked, 'existing'), 'preserved')
      expect(run(['-o', blocked]).status).toBe(1)
      expect(readFileSync(join(blocked, 'existing'), 'utf8')).toBe('preserved')
      expect(readdirSync(root).sort()).toEqual(['blocked', 'output', 'previous'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('fails safely on adversarial token expansion without emitting partial HTML', () => {
    const result = run([], '`x` '.repeat(25_000))
    expect(result.status).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('渲染失败')
  })
})

describe('editorial CLI', () => {
  it('returns current presets without taking a manuscript', () => {
    const report = run(['--capabilities'], '')
    expect(report.status).toBe(0)
    const catalog = JSON.parse(report.stdout)
    expect(catalog.version).toBe(JSON.parse(readFileSync('package.json', 'utf8')).version)
    expect(catalog.themes.map((t: {key:string})=>t.key)).toContain('renwen')
  })
  it('prints the reading order separately from the article', () => {
    const report = run(['--theme','renwen','--format','review'], '**正文**\n\n![插画](https://example.org/a.jpg "")')
    expect(report.status).toBe(0)
    const proof = JSON.parse(report.stdout)
    expect(proof).toMatchObject({valid:true,emphasis:['正文'],imageCount:1})
    expect(proof.html).toBeUndefined()
  })
})
