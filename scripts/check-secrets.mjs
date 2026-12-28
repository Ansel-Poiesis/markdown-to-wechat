import { readdir, readFile } from 'node:fs/promises'
import { extname, join, relative, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const root = process.cwd()
const roots = ['src', 'electron', 'scripts', 'docs', 'dist', '.github']
const explicitRootFiles = ['index.html', 'vite.config.ts', 'package.json']
const textExtensions = new Set([
  '.cjs',
  '.css',
  '.html',
  '.js',
  '.json',
  '.md',
  '.mjs',
  '.ts',
  '.vue',
  '.yaml',
  '.yml',
])

const skPrefix = ['s', 'k'].join('')
const tpPrefix = ['t', 'p'].join('')
const ghpPrefix = ['gh', 'p_'].join('')
const ghPatPrefix = ['github', '_pat_'].join('')
const awsPrefix = ['AK', 'IA'].join('')
const pemBegin = ['-----', 'BEGIN'].join('')
const pemEnd = ['PRIVATE', 'KEY-----'].join(' ')
const viteSecretPrefix = ['VITE', '_', '(?:MIMO|XIAOMI)', '_API_KEY'].join('')
const envSecretAssignment = ['(?:MIMO|XIAOMI)', '_API_KEY'].join('')
const winUsers = ['Users'].join('')

export const rules = [
  { name: 'project API credential', pattern: new RegExp(`${skPrefix}-[A-Za-z0-9_-]{24,}`) },
  { name: 'Token Plan credential', pattern: new RegExp(`${tpPrefix}-[A-Za-z0-9_-]{24,}`) },
  { name: 'GitHub classic personal access token', pattern: new RegExp(`\\b${ghpPrefix}[A-Za-z0-9]{20,}\\b`) },
  { name: 'GitHub fine-grained personal access token', pattern: new RegExp(`\\b${ghPatPrefix}[A-Za-z0-9_]{22,}\\b`) },
  { name: 'AWS Access Key ID', pattern: new RegExp(`\\b${awsPrefix}[0-9A-Z]{16}\\b`) },
  { name: 'private key PEM header', pattern: new RegExp(`${pemBegin} [A-Z0-9 ]*${pemEnd}`) },
  { name: 'forbidden Vite secret variable', pattern: new RegExp(viteSecretPrefix) },
  {
    name: 'hardcoded MIMO/XIAOMI API key',
    pattern: new RegExp(
      `\\b${envSecretAssignment}\\s*[:=]\\s*['"]?(?!your[-_]|mock[-_]|test[-_]|example|placeholder|\\$\\{|<)[A-Za-z0-9._-]{16,}['"]?`,
      'i',
    ),
  },
  {
    name: 'hardcoded Authorization Bearer token',
    pattern:
      /Authorization['"]?\s*:\s*['"]?Bearer\s+(?!<|\$\{|\{\{|your[-_]|mock[-_]|test[-_]|example|token\b)[A-Za-z0-9._~+/=-]{16,}/i,
  },
  {
    name: 'personal Windows absolute user path',
    pattern: new RegExp(
      `[A-Za-z]:[\\\\/]+${winUsers}[\\\\/]+(?!(?:Public|Default|Administrator|Runner|runneradmin|your[-_a-z]*|<[^>]+>)\\b)[A-Za-z0-9._-]+[\\\\/]`,
      'i',
    ),
  },
  {
    name: 'personal macOS absolute user path',
    pattern: new RegExp(
      `(?:^|[\\s"'\`(])\\/${winUsers}\\/(?!(?:Shared|your[-_a-z]*|<[^>]+>)\\b)[A-Za-z0-9._-]+\\/`,
    ),
  },
]

export function scanContent(content) {
  const hits = []
  for (const rule of rules) {
    if (rule.pattern.test(content)) hits.push(rule.name)
  }
  return hits
}

async function collect(path) {
  const entries = await readdir(path, { withFileTypes: true }).catch(() => [])
  const files = []
  for (const entry of entries) {
    const next = join(path, entry.name)
    if (entry.isDirectory()) files.push(...(await collect(next)))
    else if (textExtensions.has(extname(entry.name))) files.push(next)
  }
  return files
}

async function collectRootMarkdown(baseDir) {
  const entries = await readdir(baseDir, { withFileTypes: true }).catch(() => [])
  return entries
    .filter((entry) => entry.isFile() && extname(entry.name).toLowerCase() === '.md')
    .map((entry) => join(baseDir, entry.name))
}

async function main() {
  const files = [
    ...explicitRootFiles.map((file) => join(root, file)),
    ...(await collectRootMarkdown(root)),
  ]
  for (const directory of roots) files.push(...(await collect(join(root, directory))))

  const uniqueFiles = [...new Set(files)]
  const findings = []
  for (const file of uniqueFiles) {
    const content = await readFile(file, 'utf8').catch(() => '')
    for (const ruleName of scanContent(content)) {
      findings.push(`${relative(root, file)}: ${ruleName}`)
    }
  }

  if (findings.length) {
    console.error('Sensitive values, forbidden client variables, or personal local paths were found:')
    for (const finding of findings) console.error(`- ${finding}`)
    process.exit(1)
  }

  console.log(`Secret scan passed (${uniqueFiles.length} text files).`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main()
}
