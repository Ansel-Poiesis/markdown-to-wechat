// Create a separate local web build. The installed client and Pages output are untouched.
import { build } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { resolve } from 'node:path'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { Script } from 'node:vm'

const outDir = process.argv[2]
if (!outDir) throw new Error('请指定一个全新的输出目录')
await mkdir(outDir)
await build({
  configFile: false,
  base: './',
  plugins: [vue(), tailwindcss()],
  resolve: { alias: { '@': resolve('src') } },
  build: {
    outDir,
    emptyOutDir: false,
    modulePreload: false,
    cssCodeSplit: false,
    rolldownOptions: { output: { codeSplitting: false, format: 'iife' } },
  },
})
// file: pages cannot fetch module graphs. Only use a self-contained script
// after checking it parses as a classic script. Keep the original CSP in place.
const input = resolve(outDir, 'index.html')
const text = await readFile(input, 'utf8')
const script = text.match(/<script type="module" crossorigin src="\.\/(assets\/[^"]+\.js)"/)?.[1]
if (!script || text.includes('modulepreload')) throw new Error('打包结果含外部模块，请使用开发预览')
const source = await readFile(resolve(outDir, script), 'utf8')
new Script(source)
const html = text.replace('type="module"', 'defer').replaceAll(' crossorigin', '')

await writeFile(input, html)
await rename(input, resolve(outDir, '微信排版.html'))
