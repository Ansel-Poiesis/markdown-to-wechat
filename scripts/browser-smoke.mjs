#!/usr/bin/env node
/**
 * 浏览器端 UI 冒烟与关键视口截图回归。
 *
 * 用法：
 *   npm run smoke:browser
 *
 * 行为：
 *   - 启动本地静态服务（无第三方依赖），提供 dist/。
 *   - 通过 Chrome DevTools Protocol 设置真实 CSS viewport 与移动触摸模拟。
 *   - 全部主题 × 桌面/手机视口，检查导航、主题切换、触摸尺寸与横向溢出。
 *   - 额外覆盖 320/375/768/1024/1920 宽度和手机深色导航。
 *   - 输出截图、DOM、JSON 回执与源码/构建 SHA-256 到 browser-smoke/。
 *   - 这是 Chromium 模拟，不是物理手机或微信公众号后台验收。
 *   - 需要带原生 WebSocket 的 Node.js 22+，不安装新依赖。
 *
 * 退出码：0 全部通过，1 任一视口失败或环境不满足。
 */

import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DIST = join(ROOT, 'dist')
const OUT_DIR = join(ROOT, 'browser-smoke')
const WELCOME_MARKER = '把 Markdown 变成公众号文章'

const VIEWPORTS = [
  { name: 'desktop-1280x900', width: 1280, height: 900, mobile: false },
  { name: 'mobile-390x844', width: 390, height: 844, mobile: true },
]
const THEMES = ['qiuhe', 'zhujian', 'songyan', 'yuebai', 'qingdai', 'zhuzhi', 'haitang', 'shupian', 'liujin', 'renwen', 'shuye', 'duizhao']
const EXTRA_VIEWPORTS = [
  { name: 'mobile-320x568', width: 320, height: 568, mobile: true },
  { name: 'mobile-375x812', width: 375, height: 812, mobile: true },
  { name: 'tablet-768x1024', width: 768, height: 1024, mobile: true },
  { name: 'desktop-1024x768', width: 1024, height: 768, mobile: false },
  { name: 'desktop-1920x1080', width: 1920, height: 1080, mobile: false },
]

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
}

function ensureBuild() {
  console.log('先构建当前源码，避免冒烟检查到旧 dist/ ...')
  const result = spawnSync(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), 'build'], {
    cwd: ROOT, stdio: 'inherit', windowsHide: true,
  })
  if (result.status !== 0) throw new Error('Vite 构建失败')
}

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean)
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  throw new Error('未找到 Chrome/Edge，可通过 CHROME_PATH 环境变量指定浏览器路径')
}

async function startServer() {
  const server = createServer((req, res) => {
    let urlPath
    try {
      urlPath = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname)
    } catch {
      res.writeHead(400).end('Invalid path')
      return
    }
    let filePath = join(DIST, urlPath === '/' ? 'index.html' : urlPath)
    if (!filePath.startsWith(DIST + sep) || !existsSync(filePath) || !statSync(filePath).isFile()) {
      filePath = join(DIST, 'index.html')
    }
    res.setHeader('Content-Type', MIME[extname(filePath)] ?? 'application/octet-stream')
    res.end(readFileSync(filePath))
  })
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('无法取得服务端口')
  return { server, port: address.port }
}

async function startBrowser(browser, userDataDir) {
  const child = spawn(browser, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--hide-scrollbars', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`, 'about:blank',
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
  let errorOutput = ''
  child.stderr.on('data', (chunk) => { errorOutput += chunk })
  let launchError
  child.on('error', (error) => { launchError = error })
  try {
    const portFile = join(userDataDir, 'DevToolsActivePort')
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (launchError) throw launchError
      if (child.exitCode !== null) throw new Error(errorOutput.slice(-1000))
      if (existsSync(portFile)) {
        const port = Number(readFileSync(portFile, 'utf8').split('\n')[0])
        const endpoint = `http://127.0.0.1:${port}`
        const version = await (await fetch(`${endpoint}/json/version`)).json()
        const target = await (await fetch(`${endpoint}/json/new?about:blank`, { method: 'PUT' })).json()
        return { child, version, socketUrl: target.webSocketDebuggerUrl }
      }
      await delay(100)
    }
    throw new Error('10 秒内未能取得浏览器调试端口')
  } catch (error) {
    child.kill()
    throw error
  }
}

async function connectCdp(url) {
  const socket = new WebSocket(url)
  await new Promise((resolveOpen, rejectOpen) => {
    socket.addEventListener('open', resolveOpen, { once: true })
    socket.addEventListener('error', rejectOpen, { once: true })
  })
  let nextId = 0
  const pending = new Map()
  const runtimeErrors = []
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data)
    if (message.method === 'Runtime.exceptionThrown') {
      runtimeErrors.push(message.params.exceptionDetails)
    }
    const request = pending.get(message.id)
    if (!request) return
    pending.delete(message.id)
    clearTimeout(request.timer)
    if (message.error) request.reject(new Error(JSON.stringify(message.error)))
    else request.resolve(message.result)
  })
  return {
    runtimeErrors,
    send(method, params = {}) {
      return new Promise((resolveRequest, rejectRequest) => {
        const id = ++nextId
        const timer = setTimeout(() => {
          pending.delete(id)
          rejectRequest(new Error(`CDP 超时：${method}`))
        }, 15_000)
        pending.set(id, { resolve: resolveRequest, reject: rejectRequest, timer })
        socket.send(JSON.stringify({ id, method, params }))
      })
    },
    close() { socket.close() },
  }
}

async function evaluate(cdp, expression) {
  const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails))
  return result.result.value
}

async function waitFor(cdp, expression) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await evaluate(cdp, expression)) return
    await delay(100)
  }
  throw new Error(`页面状态未就绪：${expression}`)
}

async function click(cdp, selector, mobile) {
  const point = await evaluate(cdp, `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error('未找到控件');
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`)
  if (mobile) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  } else {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 })
  }
  await delay(100)
}

async function screenshot(cdp, name) {
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(OUT_DIR, `${name}.png`), Buffer.from(shot.data, 'base64'))
  writeFileSync(join(OUT_DIR, `${name}.html`), await evaluate(cdp, 'document.documentElement.outerHTML'), 'utf8')
}

async function measure(cdp) {
  return evaluate(cdp, `(() => {
    const visible = el => el.getClientRects().length > 0;
    const rect = el => {
      const r = el.getBoundingClientRect();
      return { label: el.getAttribute('aria-label') || el.textContent.trim(), width: r.width, height: r.height };
    };
    const active = document.querySelector('.mobile-nav__button--active');
    const preview = document.querySelector('.preview-scroll');
    return {
      viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio, touchPoints: navigator.maxTouchPoints },
      documentWidth: document.documentElement.scrollWidth,
      mobileNav: !!active,
      navTargets: [...document.querySelectorAll('.mobile-nav__button')].map(rect),
      headerTargets: [...document.querySelectorAll('.app-header button, .app-header summary')].filter(visible).map(rect),
      selected: active?.textContent.trim(),
      currentCount: document.querySelectorAll('.mobile-nav [aria-current="page"]').length,
      indicator: active ? getComputedStyle(active, '::before').backgroundColor : null,
      previewOverflow: preview && visible(preview) ? preview.scrollWidth - preview.clientWidth : null,
      previewText: document.querySelector('.preview-page')?.textContent.includes(${JSON.stringify(WELCOME_MARKER)}),
      theme: document.querySelector('.theme-card[aria-pressed="true"]')?.className,
      dark: document.documentElement.classList.contains('dark')
    };
  })()`)
}

function assertions(viewport, metrics, theme) {
  const failures = []
  const check = (label, pass) => { if (!pass) failures.push(label) }
  check('真实 CSS viewport', metrics.viewport.width === viewport.width && metrics.viewport.height === viewport.height)
  check('页面无横向溢出', metrics.documentWidth <= viewport.width + 1)
  check('预览无横向溢出', metrics.previewOverflow !== null && metrics.previewOverflow <= 1)
  check('欢迎文章已渲染', metrics.previewText)
  check('主题已生效', metrics.theme?.includes(`theme-card--${theme}`))
  check('响应式布局正确', metrics.mobileNav === (viewport.width < 1180))
  if (viewport.width < 1180) {
    check('三处移动导航均达44px', metrics.navTargets.length === 3 && metrics.navTargets.every((r) => r.width >= 44 && r.height >= 44))
    check('唯一选中项为预览', metrics.currentCount === 1 && metrics.selected === '预览')
    check('选中标记可见', metrics.indicator !== 'rgba(0, 0, 0, 0)' && metrics.indicator !== 'transparent')
  }
  if (viewport.width < 640) {
    check('顶栏触摸目标均达44px', metrics.headerTargets.every((r) => r.width >= 44 && r.height >= 44))
    check('更多操作具有可访问名称', metrics.headerTargets.some((r) => r.label === '更多操作'))
  }
  return failures
}

async function openViewport(cdp, url, viewport) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: viewport.mobile,
  })
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: viewport.mobile, maxTouchPoints: 1 })
  await cdp.send('Page.navigate', { url })
  await waitFor(cdp, `!!document.querySelector('.cm-editor') && !!document.querySelector('.theme-card')`)
  await evaluate(cdp, 'document.fonts.ready.then(() => true)')
}

async function selectTheme(cdp, viewport, theme) {
  if (viewport.width < 1180) await click(cdp, '.mobile-nav__button:nth-child(3)', viewport.mobile)
  await click(cdp, `.theme-card--${theme}`, viewport.mobile)
  await waitFor(cdp, `document.querySelector('.theme-card--${theme}')?.getAttribute('aria-pressed') === 'true'`)
  if (viewport.width < 1180) await click(cdp, '.mobile-nav__button:nth-child(2)', viewport.mobile)
  await delay(300)
}

function fingerprints(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = join(directory, entry.name)
    return entry.isDirectory() ? fingerprints(file) : [{
      path: file.slice(ROOT.length + 1).replaceAll('\\', '/'),
      sha256: createHash('sha256').update(readFileSync(file)).digest('hex'),
    }]
  })
}

async function main() {
  if (typeof WebSocket === 'undefined') throw new Error('CDP 冒烟需要带原生 WebSocket 的 Node.js 22+')
  ensureBuild()
  const browser = findBrowser()
  mkdirSync(OUT_DIR, { recursive: true })
  const { server, port } = await startServer()
  const url = `http://127.0.0.1:${port}/`
  const userDataDir = mkdtempSync(join(tmpdir(), 'wechat-md-smoke-'))
  let cdp
  let instance
  const report = {
    generatedAt: new Date().toISOString(), node: process.version,
    sourceCommit: spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8', windowsHide: true }).stdout.trim(),
    mode: 'Chromium CDP CSS viewport + touch emulation; not physical-device acceptance',
    cases: [], interactions: [], runtimeErrors: [],
    files: [...fingerprints(join(ROOT, 'src')), ...fingerprints(DIST), ...fingerprints(join(ROOT, 'scripts'))],
  }

  try {
    instance = await startBrowser(browser, userDataDir)
    report.browser = instance.version
    cdp = await connectCdp(instance.socketUrl)
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    for (const viewport of [...VIEWPORTS, ...EXTRA_VIEWPORTS]) {
      await openViewport(cdp, url, viewport)
      for (const theme of VIEWPORTS.includes(viewport) ? THEMES : ['qiuhe']) {
        await selectTheme(cdp, viewport, theme)
        const name = `${viewport.name}-${theme}`
        const metrics = await measure(cdp)
        const failures = assertions(viewport, metrics, theme)
        await screenshot(cdp, name)
        report.cases.push({ name, ...metrics, failures })
        console.log(`${failures.length ? '✗' : '✓'} ${name}${failures.length ? `：${failures.join('；')}` : ''}`)
      }
      if (viewport.width < 640) {
        await click(cdp, '.header-more-actions__trigger', true)
        await waitFor(cdp, "!!document.querySelector('.header-more-actions[open]')")
        const menu = await evaluate(cdp, `({
          label: document.querySelector('.header-more-actions__trigger').getAttribute('aria-label'),
          items: [...document.querySelectorAll('.header-more-actions__item')].map(el => ({
            text: el.textContent.trim(), height: el.getBoundingClientRect().height,
            right: el.getBoundingClientRect().right
          }))
        })`)
        const menuPassed = menu.label === '更多操作' && menu.items.length === 3 && menu.items.every((item) => item.height >= 44 && item.right <= viewport.width)
        report.interactions.push({ name: `${viewport.name}-more-menu`, passed: menuPassed, ...menu })
        await screenshot(cdp, `${viewport.name}-more-menu`)
        await click(cdp, '.header-more-actions__item:nth-child(2)', true)
        await waitFor(cdp, "document.documentElement.classList.contains('dark')")
        const darkMetrics = await measure(cdp)
        report.interactions.push({ name: `${viewport.name}-dark-toggle`, passed: darkMetrics.dark && darkMetrics.indicator !== 'rgba(0, 0, 0, 0)', metrics: darkMetrics })
        await screenshot(cdp, `${viewport.name}-dark`)
        await click(cdp, '.header-more-actions__trigger', true)
        await click(cdp, '.header-more-actions__item:nth-child(2)', true)
        await click(cdp, '.header-more-actions__trigger', true)
        await evaluate(cdp, "document.querySelector('.header-more-actions__item').focus()")
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
        report.interactions.push({ name: `${viewport.name}-escape-focus`, passed: await evaluate(cdp, "!document.querySelector('.header-more-actions').open && document.activeElement === document.querySelector('.header-more-actions__trigger')") })
      }
    }
    report.runtimeErrors = cdp.runtimeErrors
  } finally {
    writeFileSync(join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2), 'utf8')
    cdp?.close()
    instance?.child.kill()
    server.close()
    await delay(500)
    const cleanupPath = resolve(userDataDir)
    if (cleanupPath.startsWith(resolve(tmpdir()) + sep) && basename(cleanupPath).startsWith('wechat-md-smoke-')) {
      try { rmSync(cleanupPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }) }
      catch { console.warn(`浏览器配置目录仍占用，留待人工清理：${cleanupPath}`) }
    }
  }

  const expectedCases = VIEWPORTS.length * THEMES.length + EXTRA_VIEWPORTS.length
  const allPassed = report.cases.length === expectedCases && report.cases.every((item) => !item.failures.length)
    && report.interactions.length === 9 && report.interactions.every((item) => item.passed)
    && !report.runtimeErrors.length
  console.log(`\n${report.cases.length} 个主题/视口组合，${report.interactions.length} 个交互检查。证据：${OUT_DIR}`)
  if (!allPassed) process.exitCode = 1
}

export { findBrowser, startServer, startBrowser, connectCdp, evaluate, waitFor, click }

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`冒烟失败：${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  })
}
