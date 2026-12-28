import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useEditorStore } from '@/stores/editor'

describe('editor backup persistence', () => {
  beforeEach(() => {
    const data = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: vi.fn((key: string) => data.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => data.set(key, value)),
    })
    setActivePinia(createPinia())
  })
  afterEach(() => vi.unstubAllGlobals())

  it('persists changes synchronously, including clearing the original', () => {
    const store = useEditorStore()
    store.setContent('待保存原稿')
    expect(JSON.parse(localStorage.getItem('wechat-md-workspace-backup') || '{}').content).toBe(
      '待保存原稿',
    )
    store.setContent('')
    expect(JSON.parse(localStorage.getItem('wechat-md-workspace-backup') || '{}').content).toBe('')
    expect(store.persistenceError).toBeNull()
  })

  it('keeps unsaved edits in memory and reports quota failures until a real retry succeeds', () => {
    const store = useEditorStore()
    const write = vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })
    store.setContent('不能丢的修改')
    expect(store.content).toBe('不能丢的修改')
    expect(store.saveState).toBe('保存失败')
    store.markSaved()
    expect(store.saveState).toBe('保存失败')
    expect(store.saveDraft()).toBe(true)
    expect(write).toHaveBeenCalledTimes(2)
    expect(store.persistenceError).toBeNull()
    expect(JSON.parse(localStorage.getItem('wechat-md-workspace-backup') || '{}').content).toBe(
      '不能丢的修改',
    )
  })

  it('does not overwrite an unreadable backup with initialized content', () => {
    vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new DOMException('Access denied', 'SecurityError')
    })
    const store = useEditorStore()
    store.setContent('临时工作区')
    expect(store.saveDraft()).toBe(false)
    expect(localStorage.setItem).not.toHaveBeenCalled()
    expect(store.persistenceError).toContain('无法读取编辑区备份')
  })

  it('preserves malformed recovery data and reads legacy plain drafts when no recovery envelope exists', () => {
    localStorage.setItem('wechat-md-draft', '# 旧版本原稿')
    expect(useEditorStore().content).toBe('# 旧版本原稿')
    localStorage.setItem('wechat-md-workspace-backup', '{broken')
    setActivePinia(createPinia())
    const store = useEditorStore()
    store.setContent('# 临时修改')
    expect(localStorage.getItem('wechat-md-workspace-backup')).toBe('{broken')
    expect(localStorage.getItem('wechat-md-draft')).toBe('# 旧版本原稿')
    expect(store.persistenceError).not.toBeNull()
  })

  it('restores each tab after interleaved writes while maintaining the shared v1 backup', () => {
    function tabStorage() {
      const data = new Map<string, string>()
      return {
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => data.set(key, value),
      }
    }
    function openTab(storage: ReturnType<typeof tabStorage>) {
      vi.stubGlobal('sessionStorage', storage)
      return useEditorStore(createPinia())
    }
    const firstTab = tabStorage()
    const secondTab = tabStorage()
    const legacy = { version: 1, draftId: 1, content: '旧备份', updatedAt: '2026-01-01T00:00:00Z' }
    const key = 'wechat-md-workspace-backup'
    localStorage.setItem(key, JSON.stringify(legacy))
    const a = openTab(firstTab)
    const b = openTab(secondTab)
    expect(a.recovery).toEqual(legacy)
    a.setContent('标签页 A')
    b.setContent('标签页 B')
    expect(openTab(firstTab).content).toBe('标签页 A')
    expect(openTab(secondTab).content).toBe('标签页 B')
    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({
      version: 1,
      content: '标签页 B',
    })
  })

  it('avoids sessionStorage/localStorage split-brain on QuotaExceededError', () => {
    const sessionData = new Map<string, string>()
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => sessionData.get(key) ?? null,
      setItem: (key: string, value: string) => sessionData.set(key, value),
      removeItem: (key: string) => sessionData.delete(key),
    })
    const store = useEditorStore()
    store.setContent('初始已落盘内容')
    const stableLocal = localStorage.getItem('wechat-md-workspace-backup')
    const stableSession = sessionData.get('wechat-md-workspace-backup')

    vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })
    store.setContent('写爆 localStorage 的内容')
    expect(store.saveState).toBe('保存失败')
    expect(localStorage.getItem('wechat-md-workspace-backup')).toBe(stableLocal)
    expect(sessionData.get('wechat-md-workspace-backup')).toBe(stableSession)

    // Conversely, if sessionStorage throws after localStorage writes, localStorage rolls back.
    vi.spyOn(sessionStorage, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('Session quota exceeded', 'QuotaExceededError')
    })
    store.setContent('写爆 sessionStorage 的内容')
    expect(store.saveState).toBe('保存失败')
    expect(localStorage.getItem('wechat-md-workspace-backup')).toBe(stableLocal)
    expect(sessionData.get('wechat-md-workspace-backup')).toBe(stableSession)
  })

  it('coalesces writes with scheduleSaveDraft and flushes synchronously via flushDraft', () => {
    vi.useFakeTimers()
    try {
      const store = useEditorStore()
      const setItemSpy = vi.spyOn(localStorage, 'setItem')
      setItemSpy.mockClear()

      store.setContent('击键 1', { deferSave: true, delayMs: 250 })
      store.setContent('击键 2', { deferSave: true, delayMs: 250 })
      expect(store.saveState).toBe('保存中...')
      expect(setItemSpy).not.toHaveBeenCalled()

      vi.advanceTimersByTime(250)
      expect(setItemSpy).toHaveBeenCalledTimes(1)
      expect(JSON.parse(localStorage.getItem('wechat-md-workspace-backup')!).content).toBe('击键 2')

      store.setContent('待立即刷新', { deferSave: true, delayMs: 250 })
      expect(setItemSpy).toHaveBeenCalledTimes(1)
      expect(store.flushDraft()).toBe(true)
      expect(setItemSpy).toHaveBeenCalledTimes(2)
      expect(JSON.parse(localStorage.getItem('wechat-md-workspace-backup')!).content).toBe(
        '待立即刷新',
      )
    } finally {
      vi.useRealTimers()
    }
  })
})
