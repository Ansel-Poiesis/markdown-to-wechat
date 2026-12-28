import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { runInNewContext } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'

const directory = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(join(directory, 'main.cjs'), 'utf8')
const realRequire = createRequire(import.meta.url)
const stream = 'data: {"choices":[{"delta":{"content":"正文"},"finish_reason":"stop"}]}\n'
const request = {
  requestId: 'audit-123',
  content: '原文',
  model: 'mimo-v2.5',
  systemPrompt: '排版',
  maxCompletionTokens: 4000,
  temperature: 0.2,
  reasoningEffort: 'low',
}

function harness(body = stream, options = {}) {
  const handles = new Map()
  const events = new Map()
  const appEvents = new Map()
  const windowEvents = new Map()
  const loadedUrls = []
  const loadedFiles = []
  let devToolsOpened = false
  let quitCalled = false
  let restored = false
  let focused = false
  let permissionRequestHandler
  let permissionCheckHandler
  let headersReceivedHandler
  const openExternal = vi.fn(async () => undefined)
  const fetch = vi.fn(async () => new Response(body))

  const mockSession = {
    setPermissionRequestHandler: vi.fn((fn) => {
      permissionRequestHandler = fn
    }),
    setPermissionCheckHandler: vi.fn((fn) => {
      permissionCheckHandler = fn
    }),
    webRequest: {
      onHeadersReceived: vi.fn((fn) => {
        headersReceivedHandler = fn
      }),
    },
  }

  const webContents = {
    mainFrame: { url: pathToFileURL(join(directory, '../dist/index.html')).href },
    session: mockSession,
    getURL() {
      return this.mainFrame.url
    },
    isDestroyed: () => false,
    send: vi.fn(),
    openDevTools: vi.fn(() => {
      devToolsOpened = true
    }),
    setWindowOpenHandler: vi.fn(),
    on: (name, handler) => windowEvents.set(name, handler),
  }
  class BrowserWindow {
    webContents = webContents
    loadFile(file) {
      loadedFiles.push(file)
      webContents.mainFrame.url = pathToFileURL(file).href
    }
    loadURL(url) {
      loadedUrls.push(url)
      webContents.mainFrame.url = url
    }
    isDestroyed() {
      return false
    }
    isMinimized() {
      return true
    }
    restore() {
      restored = true
    }
    focus() {
      focused = true
    }
    on() {}
  }

  const singleLockReturn = options.singleInstanceLock ?? true
  const electron = {
    app: {
      isPackaged: options.isPackaged ?? true,
      requestSingleInstanceLock: vi.fn(() => singleLockReturn),
      quit: vi.fn(() => {
        quitCalled = true
      }),
      // oxlint-disable-next-line unicorn/no-thenable -- Synchronous Electron lifecycle mock.
      whenReady: () => ({ then: (callback) => callback() }),
      on: (name, handler) => appEvents.set(name, handler),
    },
    BrowserWindow,
    session: { defaultSession: mockSession },
    ipcMain: {
      handle: (name, handler) => handles.set(name, handler),
      on: (name, handler) => events.set(name, handler),
    },
    shell: { openExternal },
  }
  runInNewContext(source, {
    require: (name) => (name === 'electron' ? electron : realRequire(name)),
    __dirname: directory,
    process: { env: { MIMO_API_KEY: 'mock-key', ...options.env }, platform: 'win32' },
    URL,
    Date,
    AbortController,
    TextDecoder,
    DOMException,
    setTimeout,
    clearTimeout,
    fetch,
  })
  return {
    handles,
    events,
    appEvents,
    windowEvents,
    fetch,
    openExternal,
    webContents,
    mockSession,
    electron,
    get loadedUrls() {
      return loadedUrls
    },
    get loadedFiles() {
      return loadedFiles
    },
    get devToolsOpened() {
      return devToolsOpened
    },
    get quitCalled() {
      return quitCalled
    },
    get restored() {
      return restored
    },
    get focused() {
      return focused
    },
    get permissionRequestHandler() {
      return permissionRequestHandler
    },
    get permissionCheckHandler() {
      return permissionCheckHandler
    },
    get headersReceivedHandler() {
      return headersReceivedHandler
    },
    trusted: { sender: webContents, senderFrame: webContents.mainFrame },
  }
}

describe('Electron trust boundary red team (mock OS/network)', () => {
  afterEach(() => vi.useRealTimers())
  it('rejects IPC from an unrelated webContents', async () => {
    const app = harness()
    await expect(
      app.handles.get('mimo:format')(
        {
          sender: { isDestroyed: () => false, send() {} },
          senderFrame: { url: 'https://attacker.invalid' },
        },
        request,
      ),
    ).rejects.toThrow()
    expect(app.fetch).not.toHaveBeenCalled()
  })
  it('rejects privileged status requests from a subframe', () => {
    const app = harness()
    expect(() =>
      app.handles.get('mimo:status')({
        sender: app.webContents,
        senderFrame: { url: app.webContents.getURL() },
      }),
    ).toThrow()
  })
  it('rejects mailto recipient injection through query headers', async () => {
    const app = harness()
    await expect(
      app.handles.get('feedback:open-email')(
        app.trusted,
        'mailto:callansel@agent.qq.com?bcc=attacker@example.com&subject=hi&body=private',
      ),
    ).rejects.toThrow()
    expect(app.openExternal).not.toHaveBeenCalled()
  })
  it('allows only subject/body on the fixed feedback recipient and enforces cooldown', async () => {
    vi.useFakeTimers()
    const app = harness()
    const mailto = 'mailto:callansel@agent.qq.com?subject=feedback&body=hello'
    await app.handles.get('feedback:open-email')(app.trusted, mailto)
    expect(app.openExternal).toHaveBeenCalledTimes(1)

    await expect(app.handles.get('feedback:open-email')(app.trusted, mailto)).rejects.toThrow('频繁')
    expect(app.openExternal).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(5_001)
    await app.handles.get('feedback:open-email')(app.trusted, mailto)
    expect(app.openExternal).toHaveBeenCalledTimes(2)
  })
  it('ignores VITE_DEV_SERVER_URL in packaged mode and never grants IPC to injected origins', () => {
    const app = harness(stream, {
      isPackaged: true,
      env: { VITE_DEV_SERVER_URL: 'http://127.0.0.1:5173/' },
    })
    expect(app.loadedUrls).toEqual([])
    expect(app.loadedFiles).toHaveLength(1)
    expect(app.devToolsOpened).toBe(false)
    expect(() =>
      app.handles.get('mimo:status')({
        sender: app.webContents,
        senderFrame: { url: 'http://127.0.0.1:5173/' },
      }),
    ).toThrow()
  })
  it.each([
    'https://evil-attacker.test/',
    'http://192.168.1.20:5173/',
    'https://localhost:5173/',
    'http://user:pass@localhost:5173/',
    'file:///C:/evil.html',
    'not-a-url',
  ])('rejects non-loopback or non-http VITE_DEV_SERVER_URL in unpackaged mode: %s', (badUrl) => {
    const app = harness(stream, {
      isPackaged: false,
      env: { VITE_DEV_SERVER_URL: badUrl },
    })
    expect(app.loadedUrls).toEqual([])
    expect(app.loadedFiles).toHaveLength(1)
    expect(app.devToolsOpened).toBe(false)
    expect(() =>
      app.handles.get('mimo:status')({
        sender: app.webContents,
        senderFrame: { url: badUrl },
      }),
    ).toThrow()
  })
  it('allows loopback http VITE_DEV_SERVER_URL only when unpackaged', () => {
    const app = harness(stream, {
      isPackaged: false,
      env: { VITE_DEV_SERVER_URL: 'http://127.0.0.1:5173/' },
    })
    expect(app.loadedUrls).toEqual(['http://127.0.0.1:5173/'])
    expect(app.devToolsOpened).toBe(true)
    expect(app.handles.get('mimo:status')(app.trusted)).toEqual({ configured: true })
  })
  it('enforces single-instance lock and focuses main window on second-instance', () => {
    const blocked = harness(stream, { singleInstanceLock: false })
    expect(blocked.quitCalled).toBe(true)
    expect(blocked.loadedFiles).toEqual([])

    const primary = harness(stream, { singleInstanceLock: true })
    expect(primary.quitCalled).toBe(false)
    primary.appEvents.get('second-instance')()
    expect(primary.restored).toBe(true)
    expect(primary.focused).toBe(true)
  })
  it('registers setPermissionCheckHandler, real HTTP CSP onHeadersReceived, and web-contents-created guards', () => {
    const app = harness(stream, { isPackaged: true })
    expect(app.mockSession.setPermissionCheckHandler).toHaveBeenCalled()
    expect(app.permissionCheckHandler()).toBe(false)

    const permCallback = vi.fn()
    app.permissionRequestHandler({}, 'media', permCallback)
    expect(permCallback).toHaveBeenCalledWith(false)

    expect(app.mockSession.webRequest.onHeadersReceived).toHaveBeenCalled()
    let injectedHeaders
    app.headersReceivedHandler(
      { responseHeaders: { 'content-security-policy': ["default-src *"], 'X-Test': ['1'] } },
      ({ responseHeaders }) => {
        injectedHeaders = responseHeaders
      },
    )
    expect(injectedHeaders['content-security-policy']).toBeUndefined()
    expect(injectedHeaders['X-Test']).toEqual(['1'])
    const csp = injectedHeaders['Content-Security-Policy'][0]
    expect(csp).toContain("frame-ancestors 'none'")
    expect(csp).not.toContain('ws:')
    expect(csp).not.toContain('wss:')

    // Secondary webContents created via web-contents-created gets full guard suite
    const secondaryEvents = new Map()
    let secondaryOpenHandler
    const secondaryContents = {
      session: {
        setPermissionRequestHandler: vi.fn(),
        setPermissionCheckHandler: vi.fn(),
        webRequest: { onHeadersReceived: vi.fn() },
      },
      setWindowOpenHandler: vi.fn((fn) => {
        secondaryOpenHandler = fn
      }),
      on: (name, fn) => secondaryEvents.set(name, fn),
    }
    app.appEvents.get('web-contents-created')({}, secondaryContents)
    const preventWebview = vi.fn()
    secondaryEvents.get('will-attach-webview')({ preventDefault: preventWebview })
    expect(preventWebview).toHaveBeenCalledOnce()

    const preventNav = vi.fn()
    secondaryEvents.get('will-navigate')({ preventDefault: preventNav }, 'https://attacker.invalid/')
    expect(preventNav).toHaveBeenCalledOnce()

    // External window open allows https: only and denies plaintext http:
    expect(secondaryOpenHandler({ url: 'http://insecure.example/' })).toEqual({ action: 'deny' })
    expect(app.openExternal).not.toHaveBeenCalled()
    expect(secondaryOpenHandler({ url: 'https://docs.example/guide' })).toEqual({ action: 'deny' })
    expect(app.openExternal).toHaveBeenCalledWith('https://docs.example/guide')
  })
  it('bounds model cost parameters before calling the provider', async () => {
    const app = harness()
    await expect(
      app.handles.get('mimo:format')(app.trusted, { ...request, maxCompletionTokens: 1_000_000 }),
    ).rejects.toThrow()
    expect(app.fetch).not.toHaveBeenCalled()
  })
  it('rejects endpoint credentials and nonstandard ports', async () => {
    const app = harness()
    await expect(
      app.handles.get('mimo:format')(app.trusted, {
        ...request,
        endpoint: 'https://api.xiaomimimo.com:8443/v1/chat/completions',
      }),
    ).rejects.toThrow()
    expect(app.fetch).not.toHaveBeenCalled()
  })
  it('does not forward API credentials through redirects', async () => {
    const app = harness()
    expect(await app.handles.get('mimo:format')(app.trusted, request)).toBe('正文')
    expect(app.fetch).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ redirect: 'error', credentials: 'omit' }),
    )
  })
  it('coalesces a burst into count-only progress for the requesting renderer', async () => {
    vi.useFakeTimers()
    const app = harness(
      'data: {"choices":[{"delta":{"content":"正文"}}]}\n'.repeat(1000) + 'data: [DONE]\n',
    )
    expect(await app.handles.get('mimo:format')(app.trusted, request)).toBe('正文'.repeat(1000))
    expect(app.webContents.send.mock.calls).toEqual([
      ['mimo:progress', { requestId: request.requestId, characters: 2 }],
      ['mimo:progress', { requestId: request.requestId, characters: 2000 }],
    ])
  })
  it.each([true, false])(
    'removes the filtered preload progress listener after settlement (%s)',
    async (success) => {
      let api
      const ipcRenderer = {
        on: vi.fn(),
        removeListener: vi.fn(),
        invoke: vi.fn(async () => {
          const listener = ipcRenderer.on.mock.calls[0][1]
          listener({}, { requestId: 'other', characters: 10 })
          listener({}, { requestId: request.requestId, characters: 2 })
          if (!success) throw new Error('cancelled')
          return '正文'
        }),
      }
      runInNewContext(readFileSync(join(directory, 'preload.cjs'), 'utf8'), {
        process: { platform: 'win32' },
        require: () => ({
          ipcRenderer,
          contextBridge: { exposeInMainWorld: (_, value) => { api = value } },
        }),
      })
      const notify = vi.fn()
      const result = api.formatMimo(request, notify)
      if (success) await expect(result).resolves.toBe('正文')
      else await expect(result).rejects.toThrow('cancelled')
      expect(notify.mock.calls).toEqual([[2]])
      expect(ipcRenderer.removeListener.mock.calls).toEqual(ipcRenderer.on.mock.calls)
    },
  )
  it('rejects a malformed partial stream followed by DONE', async () => {
    const app = harness(
      'data: {"choices":[{"delta":{"content":"正文"}}]}\ndata: broken\ndata: [DONE]\n',
    )
    await expect(app.handles.get('mimo:format')(app.trusted, request)).rejects.toThrow()
  })
  it('times out a stalled request and accepts the next request after cleanup', async () => {
    vi.useFakeTimers()
    const app = harness()
    app.fetch.mockImplementationOnce(() => new Promise(() => {}))
    const result = expect(app.handles.get('mimo:format')(app.trusted, request)).rejects.toThrow(
      '超时',
    )
    await vi.advanceTimersByTimeAsync(120_001)
    await result
    expect(vi.getTimerCount()).toBe(0)
    expect(await app.handles.get('mimo:format')(app.trusted, request)).toBe('正文')
  })
  it('prevents concurrent spending and allows only the trusted frame to cancel', async () => {
    const app = harness()
    app.fetch.mockImplementationOnce(() => new Promise(() => {}))
    const pending = app.handles.get('mimo:format')(app.trusted, request)
    const rejected = expect(pending).rejects.toThrow('Aborted')
    await expect(
      app.handles.get('mimo:format')(app.trusted, { ...request, requestId: 'second' }),
    ).rejects.toThrow('进行中')
    const signal = app.fetch.mock.calls[0][1].signal
    app.events.get('mimo:cancel')(
      { sender: app.webContents, senderFrame: { url: app.webContents.getURL() } },
      request.requestId,
    )
    expect(signal.aborted).toBe(false)
    app.events.get('mimo:cancel')(app.trusted, request.requestId)
    await rejected
    expect(signal.aborted).toBe(true)
    expect(await app.handles.get('mimo:format')(app.trusted, request)).toBe('正文')
  })
  it('blocks top-level navigation and redirect away from the packaged renderer', () => {
    const app = harness()
    for (const type of ['will-navigate', 'will-redirect']) {
      const preventDefault = vi.fn()
      app.windowEvents.get(type)({ preventDefault }, 'https://attacker.invalid/')
      expect(preventDefault).toHaveBeenCalledOnce()
    }
  })
  it.each([
    'mailto:callansel@agent.qq.com?subject=ok%0D%0ABcc%3Aattacker%40example.com',
    'mailto:callansel@agent.qq.com?subject=one&subject=two',
    'mailto:attacker@example.com?body=private',
    'mailto:callansel@agent.qq.com?subject=ok%00injected&body=hi',
    'mailto:callansel@agent.qq.com?subject=ok&body=hi%00injected',
  ])('rejects alternate mail recipient/header ambiguity: %s', async (mailto) => {
    const app = harness()
    await expect(app.handles.get('feedback:open-email')(app.trusted, mailto)).rejects.toThrow()
    expect(app.openExternal).not.toHaveBeenCalled()
  })
  it('ignores malformed external URLs in setWindowOpenHandler and non-string endpoints', async () => {
    const app = harness()
    const handler = app.webContents.setWindowOpenHandler.mock.calls[0][0]
    expect(handler({ url: 'http://[malformed' })).toEqual({ action: 'deny' })
    expect(handler({ url: 'http://plain-http.example/' })).toEqual({ action: 'deny' })
    expect(app.openExternal).not.toHaveBeenCalled()
    await expect(
      app.handles.get('mimo:format')(app.trusted, {
        ...request,
        endpoint: { toString: () => 'https://api.xiaomimimo.com/v1/chat/completions' },
      }),
    ).rejects.toThrow()
    expect(app.fetch).not.toHaveBeenCalled()
  })
  it('guards preload formatMimo and cancelMimo against missing callbacks or non-object payloads', async () => {
    let api
    const listeners = []
    const ipcRenderer = {
      on: (_ch, fn) => listeners.push(fn),
      removeListener: (_ch, fn) => {
        const idx = listeners.indexOf(fn)
        if (idx >= 0) listeners.splice(idx, 1)
      },
      invoke: vi.fn(async () => {
        for (const fn of listeners) fn({}, { requestId: request.requestId, characters: 3 })
        return '正文'
      }),
      send: vi.fn(),
    }
    runInNewContext(readFileSync(join(directory, 'preload.cjs'), 'utf8'), {
      process: { platform: 'win32' },
      require: () => ({
        ipcRenderer,
        contextBridge: { exposeInMainWorld: (_, value) => { api = value } },
      }),
    })
    await expect(api.formatMimo(request, undefined)).resolves.toBe('正文')
    await expect(api.formatMimo(null, () => {})).resolves.toBe('正文')
    api.cancelMimo(123)
    expect(ipcRenderer.send).not.toHaveBeenCalled()
  })
})
