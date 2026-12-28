// Create a separate local web build. The installed client and Pages output are untouched.
import { build } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { resolve } from 'node:path'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { Script } from 'node:vm'

function offlineStaticComponentsPlugin() {
  const objectAsyncRe =
    /const\s+(\w+)\s*=\s*defineAsyncComponent\(\s*\{[\s\S]*?loader:\s*\(\)\s*=>\s*import\(\s*(['"][^'"]+['"])\s*\)[\s\S]*?\}\s*\)/g
  const simpleAsyncRe =
    /const\s+(\w+)\s*=\s*defineAsyncComponent\(\s*\(\)\s*=>\s*import\(\s*(['"][^'"]+['"])\s*\)\s*\)/g

  return {
    name: 'offline-static-components',
    enforce: 'pre',
    transform(code, id) {
      const normalized = id.replaceAll('\\', '/')
      if (!normalized.endsWith('/src/App.vue')) return null

      const hoistedImports = []
      let transformed = code.replace(objectAsyncRe, (_match, name, specifier) => {
        hoistedImports.push(`import ${name} from ${specifier}`)
        return ''
      })
      transformed = transformed.replace(simpleAsyncRe, (_match, name, specifier) => {
        hoistedImports.push(`import ${name} from ${specifier}`)
        return ''
      })
      if (!hoistedImports.length) return null

      return transformed.replace(
        /<script\s+setup\b[^>]*>/,
        (opening) => `${opening}\n${hoistedImports.join('\n')}`,
      )
    },
  }
}

const outDir = process.argv[2]
if (!outDir) throw new Error('请指定一个全新的输出目录')
const resolvedOutDir = resolve(outDir)
await mkdir(resolvedOutDir)

const importMetaWarnings = []
await build({
  configFile: false,
  // Point envDir to the fresh empty output directory so .env.production/.env.local never leak into the offline bundle.
  envDir: resolvedOutDir,
  base: './',
  define: {
    'import.meta.env.VITE_FEEDBACK_ENDPOINT': JSON.stringify(''),
    'import.meta.url': JSON.stringify(''),
  },
  plugins: [offlineStaticComponentsPlugin(), vue(), tailwindcss()],
  resolve: { alias: { '@': resolve('src') } },
  build: {
    outDir: resolvedOutDir,
    emptyOutDir: false,
    modulePreload: false,
    cssCodeSplit: false,
    chunkSizeWarningLimit: 2000,
    rolldownOptions: {
      output: { codeSplitting: false, format: 'iife' },
      onwarn(warning, defaultHandler) {
        if (warning.code === 'EMPTY_IMPORT_META') {
          importMetaWarnings.push(warning.message)
        }
        defaultHandler(warning)
      },
    },
  },
})

if (importMetaWarnings.length) {
  throw new Error(`离线包出现 ${importMetaWarnings.length} 条 EMPTY_IMPORT_META 告警，中止输出`)
}

// file: pages cannot fetch module graphs. Only use a self-contained script
// after checking it parses as a classic script. Keep the original CSP in place
// except https://formsubmit.co, which offline builds disable.
function stripFormsubmitFromCsp(html) {
  return html.replace(/<meta\b[^>]*>/gi, (metaTag) => {
    if (!/http-equiv=["']Content-Security-Policy["']/i.test(metaTag)) return metaTag
    return metaTag.replace(/\bcontent=(?:"([^"]*)"|'([^']*)')/i, (_match, dq, sq) => {
      const quote = dq !== undefined ? '"' : "'"
      const content = dq ?? sq ?? ''
      const cleaned = content
        .replace(/\s*https:\/\/formsubmit\.co\b/gi, '')
        .replace(/\s{2,}/g, ' ')
        .trim()
      return `content=${quote}${cleaned}${quote}`
    })
  })
}

const input = resolve(resolvedOutDir, 'index.html')
const text = await readFile(input, 'utf8')
const script = text.match(/<script type="module" crossorigin src="\.\/(assets\/[^"]+\.js)"/)?.[1]
if (!script || text.includes('modulepreload')) throw new Error('打包结果含外部模块，请使用开发预览')
const source = await readFile(resolve(resolvedOutDir, script), 'utf8')
new Script(source)
if (/formsubmit\.co\/ajax\//i.test(source)) {
  throw new Error('离线包意外携带了生产反馈端点，已中止输出')
}
const html = stripFormsubmitFromCsp(text)
  .replace('type="module"', 'defer')
  .replaceAll(' crossorigin', '')
if (/formsubmit\.co/i.test(html)) {
  throw new Error('离线 HTML CSP 仍残留 formsubmit.co，已中止输出')
}

await writeFile(input, html)
await rename(input, resolve(resolvedOutDir, '微信排版.html'))
