#!/usr/bin/env node
// Exercise the built editor through Chromium input events. Reuse the viewport
// smoke's isolated loopback server and temporary browser; never a user profile.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { findBrowser, startServer, startBrowser, connectCdp, evaluate, waitFor, click } from './browser-smoke.mjs'

const output = resolve('browser-smoke/editor')
const initialText = '# 分块验证\n\n- 第一条'
const report = { generatedAt: new Date().toISOString(), cases: [], runtimeErrors: [] }
const userDataDir = mkdtempSync(join(tmpdir(), 'wechat-md-editor-'))
mkdirSync(output, { recursive: true })
const { server, port } = await startServer()
let instance
let cdp

async function key(key, modifiers = 0, text) {
  const code = key.length === 1 ? `Key${key.toUpperCase()}` : key
  const windowsVirtualKeyCode = key.length === 1 ? key.toUpperCase().charCodeAt(0) : key === 'Enter' ? 13 : 0
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode, modifiers, ...(text ? { text } : {}) })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode, modifiers })
  await delay(100)
}

async function editorText() {
  // The fixture fits entirely in the viewport. Reading each line avoids the
  // extra newline Chromium innerText inserts for CodeMirror's empty-line <br>.
  return evaluate(cdp, "[...document.querySelectorAll('.cm-content .cm-line')].map(el => el.textContent).join('\\n')")
}

try {
  instance = await startBrowser(findBrowser(), userDataDir)
  report.browser = instance.version.Browser
  cdp = await connectCdp(instance.socketUrl)
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  for (const viewport of [{ width: 1280, height: 900, mobile: false }, { width: 390, height: 844, mobile: true }]) {
    const checks = []
    const check = (name, passed) => {
      checks.push({ name, passed })
      if (!passed) throw new Error(`${viewport.width}px: ${name}`)
    }
    await cdp.send('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor: 1 })
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: viewport.mobile, maxTouchPoints: 1 })
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/` })
    await waitFor(cdp, "!!document.querySelector('.cm-content')")
    const loadedEditorChunks = await evaluate(cdp, "performance.getEntriesByType('resource').map(entry => entry.name.split('/').pop()).filter(name => /^(editor-core|EditorPane)-.*\\.js$/.test(name))")
    check('编辑器与独立核心均已加载', loadedEditorChunks.some((name) => name.startsWith('editor-core-')) && loadedEditorChunks.some((name) => name.startsWith('EditorPane-')))
    await click(cdp, '.cm-content', viewport.mobile)
    await key('a', 2)
    await cdp.send('Input.insertText', { text: initialText })
    await delay(150)
    check('输入同步文章预览', await editorText() === initialText && await evaluate(cdp, "document.querySelector('.preview-page').textContent.includes('分块验证')"))
    // Keep setup input out of the following user action's undo history group.
    await delay(600)
    await key('b', 2)
    check('Ctrl+B 插入加粗模板', (await editorText()).endsWith('**文本**'))
    await key('z', 2)
    check('Ctrl+Z 撤销格式操作', await editorText() === initialText)
    await key('Enter', 0, '\r')
    check('Enter 延续Markdown列表', await editorText() === `${initialText}\n- `)
    await cdp.send('Input.insertText', { text: '第二条' })
    const expected = `${initialText}\n- 第二条`
    await waitFor(cdp, `JSON.parse(localStorage.getItem('wechat-md-workspace-backup'))?.content === ${JSON.stringify(expected)}`)
    check('自动保存原稿', await editorText() === expected)
    if (viewport.mobile) {
      await click(cdp, '.header-more-actions__trigger', true)
      await click(cdp, '.header-more-actions__item:nth-child(2)', true)
    } else {
      await click(cdp, '.header-icon-button[aria-label="切换到夜间模式"]', false)
    }
    check('深色模式编辑器保留文稿', await evaluate(cdp, "document.documentElement.classList.contains('dark') && !!document.querySelector('.cm-editor')") && await editorText() === expected)
    if (viewport.mobile) {
      await click(cdp, '.mobile-nav__button:nth-child(2)', true)
      check('手机预览切换', await evaluate(cdp, "document.querySelector('.mobile-nav__button--active').textContent.trim() === '预览' && document.querySelector('.preview-page').textContent.includes('第二条')"))
      await click(cdp, '.mobile-nav__button:nth-child(1)', true)
      check('切回编辑保留文稿', await editorText() === expected)
    }
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(output, `${viewport.width}-editor.png`), Buffer.from(shot.data, 'base64'))
    await cdp.send('Page.reload')
    await waitFor(cdp, "!!document.querySelector('.cm-content')")
    check('刷新恢复原稿', await editorText() === expected)
    // Reset only this disposable browser's color preference for the next case.
    await evaluate(cdp, "localStorage.clear()")
    report.cases.push({ viewport, loadedEditorChunks, checks })
    console.log(`✓ ${viewport.width}px：${checks.length} editor checks`)
  }
  report.runtimeErrors = cdp.runtimeErrors
  if (report.runtimeErrors.length) throw new Error('编辑器运行时异常')
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error)
  console.error(report.error)
  process.exitCode = 1
} finally {
  writeFileSync(join(output, 'report.json'), JSON.stringify(report, null, 2), 'utf8')
  if (cdp) await cdp.send('Browser.close').catch(() => {})
  cdp?.close()
  instance?.child.kill()
  server.close()
  await delay(500)
  if (resolve(userDataDir).startsWith(resolve(tmpdir()) + sep)) {
    try { rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }) }
    catch { console.warn(`临时浏览器目录仍占用：${userDataDir}`) }
  }
}
