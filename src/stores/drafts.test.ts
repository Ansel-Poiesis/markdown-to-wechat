import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useDraftStore } from '@/stores/drafts'
import { useEditorStore, type WorkspaceBackup } from '@/stores/editor'

describe('draft store', () => {
  beforeEach(() => {
    // Web Locks serialize callbacks even when independent windows request together.
    let tail: Promise<unknown> = Promise.resolve()
    vi.stubGlobal('navigator', {
      locks: {
        request: (_: string, run: () => unknown) => {
          const next = tail.then(run)
          tail = next.catch(() => {})
          return next
        },
      },
    })
    const data = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
    })
    setActivePinia(createPinia())
  })

  afterEach(() => vi.unstubAllGlobals())

  it('persists clearing the active draft', async () => {
    const store = useDraftStore()
    store.loadDrafts()
    await store.createDraft('原文')
    await store.updateActiveDraft('')

    expect(store.activeDraft?.content).toBe('')
    expect(JSON.parse(localStorage.getItem('wechat-md-drafts')!)[0].content).toBe('')
  })

  it('creates the welcome text as a regular persisted draft on first open', async () => {
    const store = useDraftStore()
    const welcome = '# 欢迎仪式\n\n这是首次打开的欢迎文本。'

    expect(await store.initializeWorkspace('', welcome)).toBe(welcome)
    expect(store.activeDraft?.name).toBe('欢迎仪式')
    expect(store.activeDraft?.content).toBe(welcome)
    expect(JSON.parse(localStorage.getItem('wechat-md-drafts')!)).toHaveLength(1)
  })

  it('auto-saves edits and restores the active draft after reloading', async () => {
    const store = useDraftStore()
    await store.initializeWorkspace('', '# 欢迎仪式')
    await store.updateActiveDraft('# 正在写的新文章\n\n已经保存。')

    setActivePinia(createPinia())
    const restoredStore = useDraftStore()
    const restored = await restoredStore.initializeWorkspace('', '# 不应覆盖已有内容')

    expect(restored).toContain('正在写的新文章')
    expect(restoredStore.activeDraft?.name).toBe('正在写的新文章')
    expect(restoredStore.activeDraft?.content).toContain('已经保存。')
  })

  it('migrates the former welcome heading without replacing edited body content', async () => {
    const id = 7
    localStorage.setItem(
      'wechat-md-drafts',
      JSON.stringify([
        {
          id,
          name: '欢迎仪式：把 Markdown 变成公众号文章',
          content: '# 欢迎仪式：把 Markdown 变成公众号文章\n\n保留这段已经编辑的正文。',
          createdAt: '2026-07-20T00:00:00.000Z',
          updatedAt: '2026-07-21T00:00:00.000Z',
        },
      ]),
    )
    localStorage.setItem('wechat-md-active-draft-id', String(id))

    const store = useDraftStore()
    const restored = await store.initializeWorkspace('', '# 新欢迎稿')

    expect(restored).toBe('# 把 Markdown 变成公众号文章\n\n保留这段已经编辑的正文。')
    expect(store.activeDraft?.name).toBe('把 Markdown 变成公众号文章')
    expect(JSON.parse(localStorage.getItem('wechat-md-drafts')!)[0].content).toBe(restored)
  })

  it('migrates the legacy editor workspace before saving it as a draft', async () => {
    const store = useDraftStore()
    const restored = await store.initializeWorkspace(
      '# 欢迎仪式：把 Markdown 变成公众号文章\n\n旧编辑区正文。',
      '# 新欢迎稿',
    )

    expect(restored).toBe('# 把 Markdown 变成公众号文章\n\n旧编辑区正文。')
    expect(store.activeDraft?.content).toBe(restored)
  })

  it('promotes an existing editor workspace to a normal draft without replacing it', async () => {
    const store = useDraftStore()
    const existing = '# 旧工作区文章\n\n继续写作。'

    expect(await store.initializeWorkspace(existing, '# 欢迎仪式')).toBe(existing)
    expect(store.activeDraft?.name).toBe('旧工作区文章')
    expect(store.activeDraft?.content).toBe(existing)
  })

  it('keeps the active draft first while sorting the remaining drafts by update time', async () => {
    const store = useDraftStore()
    store.loadDrafts()
    const oldest = (await store.createDraft('# 最早草稿'))!
    const middle = (await store.createDraft('# 中间草稿'))!
    const latest = (await store.createDraft('# 最新草稿'))!

    oldest.updatedAt = '2026-07-19T00:00:00.000Z'
    middle.updatedAt = '2026-07-20T00:00:00.000Z'
    latest.updatedAt = '2026-07-21T00:00:00.000Z'
    await store.setActiveDraft(oldest.id)

    expect(store.sortedDrafts.map((draft) => draft.id)).toEqual([oldest.id, latest.id, middle.id])
  })

  it('restores the active draft at the top after reloading', async () => {
    const store = useDraftStore()
    store.loadDrafts()
    const active = (await store.createDraft('# 要继续写的草稿'))!
    const newer = (await store.createDraft('# 稍后创建的草稿'))!
    await store.setActiveDraft(active.id)

    expect(newer.id).not.toBe(active.id)

    setActivePinia(createPinia())
    const restoredStore = useDraftStore()
    restoredStore.loadDrafts()

    expect(restoredStore.activeDraftId).toBe(active.id)
    expect(restoredStore.sortedDrafts[0]?.id).toBe(active.id)
  })

  it('reports local storage write failures instead of claiming the draft was saved', async () => {
    const store = useDraftStore()
    store.loadDrafts()
    await store.createDraft('# 初稿')
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })

    const saved = await store.updateActiveDraft('# 无法持久化的改动')

    expect(saved).toBe(false)
    expect(store.persistenceError).toContain('草稿未能写入本地存储')
  })

  it('retries the same content after a failed save instead of claiming success without writing', async () => {
    const store = useDraftStore()
    store.loadDrafts()
    await store.createDraft('# 初稿')
    const write = vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })
    expect(await store.updateActiveDraft('# 尚未落盘')).toBe(false)
    expect(await store.updateActiveDraft('# 尚未落盘')).toBe(true)
    expect(write).toHaveBeenCalled()
    expect(store.persistenceError).toBeNull()
    expect(JSON.parse(localStorage.getItem('wechat-md-drafts')!)[0].content).toBe('# 尚未落盘')
  })

  it.each(['{"broken":', '{"unexpected":"shape"}', '[{"id":1,"content":"原稿"}]'])(
    'preserves malformed archives instead of silently replacing them: %s',
    async (original) => {
      localStorage.setItem('wechat-md-drafts', original)
      localStorage.setItem('wechat-md-active-draft-id', '7')
      const store = useDraftStore()
      await store.initializeWorkspace('# 编辑区备份', '# 欢迎稿')
      await store.updateActiveDraft('# 本次修改')
      await store.saveDrafts()
      expect(localStorage.getItem('wechat-md-drafts')).toBe(original)
      expect(localStorage.getItem('wechat-md-active-draft-id')).toBe('7')
      expect(store.persistenceError).toContain('已保留原存储且暂停覆盖')
      expect(store.activeDraft?.content).toBe('# 本次修改')
    },
  )

  it('does not hide an unsaved archive when switching active drafts', async () => {
    const store = useDraftStore()
    store.loadDrafts()
    const original = (await store.createDraft('# 原草稿'))!
    await store.createDraft('# 新草稿')
    const originalWrite = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key === 'wechat-md-drafts') throw new DOMException('Quota exceeded', 'QuotaExceededError')
      originalWrite(key, value)
    })
    await store.updateActiveDraft('# 尚未保存的修改')
    await store.setActiveDraft(original.id)
    expect(store.persistenceError).toContain('草稿未能写入本地存储')
  })

  it.each(['wechat-md-drafts', 'wechat-md-active-draft-id'])(
    'retains the current identity, editor and backup when the target write fails at %s',
    async (keyToFail) => {
      const drafts = useDraftStore()
      drafts.loadDrafts()
      const other = (await drafts.createDraft('其他稿件'))!
      const current = (await drafts.createDraft('当前稿件'))!
      const editor = useEditorStore()
      editor.setContent('当前稿件')
      const recovery = localStorage.getItem('wechat-md-workspace-backup')
      const write = localStorage.setItem.bind(localStorage)
      vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
        if (key === keyToFail) throw new Error('quota')
        write(key, value)
      })
      expect(await editor.saveBeforeSwitch()).toBe(true)
      const archive = localStorage.getItem('wechat-md-drafts')
      expect(await drafts.createDraft()).toBeNull()
      expect(localStorage.getItem('wechat-md-drafts')).toBe(archive)
      expect(await drafts.setActiveDraft(other.id)).toBe(false)
      expect(drafts.activeDraftId).toBe(current.id)
      expect(localStorage.getItem('wechat-md-active-draft-id')).toBe(String(current.id))
      expect(editor.content).toBe('当前稿件')
      expect(localStorage.getItem('wechat-md-workspace-backup')).toBe(recovery)
      editor.setContent('尚未归档的修改')
      expect(await editor.saveBeforeSwitch()).toBe(false)
      expect(editor.recovery?.content).toBe('尚未归档的修改')
    },
  )

  it('recovers a newer identified backup after archive quota failure and a full store reload', async () => {
    const drafts = useDraftStore()
    await drafts.initializeWorkspace('', '# 已保存原稿')
    const editor = useEditorStore()
    editor.setContent('# 已保存原稿')
    const originalWrite = localStorage.setItem.bind(localStorage)
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key === 'wechat-md-drafts') throw new DOMException('Quota exceeded', 'QuotaExceededError')
      originalWrite(key, value)
    })
    editor.setContent('# 配额失败后仍须恢复的修改')
    expect(await drafts.updateActiveDraft(editor.content)).toBe(false)
    expect(JSON.parse(localStorage.getItem('wechat-md-drafts')!)[0].content).toBe('# 已保存原稿')

    setActivePinia(createPinia())
    const restoredEditor = useEditorStore()
    const restoredDrafts = useDraftStore()
    expect(
      await restoredDrafts.initializeWorkspace(
        restoredEditor.content,
        '# 欢迎稿',
        restoredEditor.recovery,
      ),
    ).toBe('# 配额失败后仍须恢复的修改')
    expect(restoredDrafts.activeDraft?.content).toBe('# 配额失败后仍须恢复的修改')
    expect(restoredDrafts.persistenceError).not.toBeNull()
    write.mockRestore()
    expect(await restoredDrafts.saveDrafts()).toBe(true)
    expect(JSON.parse(localStorage.getItem('wechat-md-drafts')!)[0].content).toBe(
      '# 配额失败后仍须恢复的修改',
    )
  })

  it('restores only the identified draft without overwriting another selected draft', async () => {
    const store = useDraftStore()
    store.loadDrafts()
    const original = (await store.createDraft('# 需要恢复的旧稿'))!
    const other = (await store.createDraft('# 不应被覆盖的稿件'))!
    const backup: WorkspaceBackup = {
      version: 1,
      draftId: original.id,
      content: '# 需要恢复的新稿',
      updatedAt: new Date(Date.parse(original.updatedAt) + 1000).toISOString(),
    }
    expect(await store.initializeWorkspace(backup.content, '# 欢迎稿', backup)).toBe(backup.content)
    expect(store.drafts.find((draft) => draft.id === other.id)?.content).toBe('# 不应被覆盖的稿件')
    expect(store.activeDraftId).toBe(original.id)
  })

  it('does not use an older recovery snapshot or an unidentified legacy string to replace an archived draft', async () => {
    const store = useDraftStore()
    store.loadDrafts()
    const current = (await store.createDraft('# 新版归档'))!
    const backup: WorkspaceBackup = {
      version: 1,
      draftId: current.id,
      content: '# 陈旧备份',
      updatedAt: new Date(Date.parse(current.updatedAt) - 1000).toISOString(),
    }
    expect(await store.initializeWorkspace(backup.content, '# 欢迎稿', backup)).toBe('# 新版归档')
    expect(await store.initializeWorkspace('# 不知所属的旧备份', '# 欢迎稿')).toBe('# 新版归档')
  })

  it('preserves a new draft whose archive write never succeeded as a separate recovered draft', async () => {
    const store = useDraftStore()
    store.loadDrafts()
    const existing = (await store.createDraft('# 原有稿件'))!
    const backup: WorkspaceBackup = {
      version: 1,
      draftId: existing.id + 5,
      content: '# 未入档新稿',
      updatedAt: new Date().toISOString(),
    }
    expect(await store.initializeWorkspace(backup.content, '# 欢迎稿', backup)).toBe(backup.content)
    expect(store.drafts.find((draft) => draft.id === existing.id)?.content).toBe('# 原有稿件')
    expect(store.activeDraft?.name).toBe('恢复：未入档新稿')
  })

  it('serializes simultaneous writes from separate windows without losing either draft', async () => {
    const a = useDraftStore(createPinia())
    const b = useDraftStore(createPinia())
    const [first, second] = await Promise.all([a.createDraft('A0'), b.createDraft('B0')])
    expect(first?.id).not.toBe(second?.id)
    await Promise.all([a.updateActiveDraft('A1'), b.updateActiveDraft('B1')])
    const fresh = useDraftStore(createPinia())
    fresh.loadDrafts()
    expect(fresh.drafts.map((row) => row.content).sort()).toEqual(['A1', 'B1'])
    a.onStorage({ key: 'wechat-md-drafts' } as StorageEvent)
    expect(a.drafts.find((row) => row.id === second?.id)?.content).toBe('B1')
    expect(a.activeDraftId).toBe(first?.id)
  })

  it('pins the opened base across storage events and keeps later keystrokes in the same conflict copy', async () => {
    const a = useDraftStore(createPinia())
    const original = (await a.createDraft('原稿'))!
    const b = useDraftStore(createPinia())
    b.loadDrafts()
    await a.updateActiveDraft('A1')
    b.onStorage({ key: 'wechat-md-drafts' } as StorageEvent)
    expect(b.activeBaseUpdatedAt).toBe(original.updatedAt)
    expect(b.activeDraft?.content).toBe('原稿')
    await Promise.all([b.updateActiveDraft('B1'), b.updateActiveDraft('B2')])
    expect(b.activeDraftId).not.toBe(original.id)
    expect(b.activeDraft?.name).toContain('冲突副本')
    expect(b.drafts.map((row) => row.content).sort()).toEqual(['A1', 'B2'])
    expect(b.conflictNotice).toContain('冲突')
  })

  it('rejects a stale delete, persists a tombstone and saves later edits to a different id', async () => {
    const a = useDraftStore(createPinia())
    const original = (await a.createDraft('共同原稿'))!
    const b = useDraftStore(createPinia())
    b.loadDrafts()
    await a.updateActiveDraft('更新后的原稿')
    expect(await b.deleteDraft(original.id, original)).toBe(false)
    expect(b.drafts[0]?.content).toBe('更新后的原稿')
    expect(await a.deleteDraft(original.id)).toBe(true)
    b.onStorage({ key: 'wechat-md-drafts' } as StorageEvent)
    expect(b.drafts).toHaveLength(0)
    expect(await b.updateActiveDraft('删除前尚未提交的修改')).toBe(true)
    expect(b.activeDraft?.id).not.toBe(original.id)
    expect(b.activeDraft?.content).toBe('删除前尚未提交的修改')
    const archive = JSON.parse(localStorage.getItem('wechat-md-drafts')!)
    expect(
      JSON.parse(localStorage.getItem('wechat-md-draft-tombstones')!).map(
        (row: { id: number }) => row.id,
      ),
    ).toEqual([original.id])
    expect(Array.isArray(archive)).toBe(true)
    expect(archive).toHaveLength(1)
  })

  it('leaves a remotely deleted draft deleted when an unchanged tab reloads with its old backup', async () => {
    const a = useDraftStore(createPinia())
    const original = (await a.createDraft('已删除原稿'))!
    await a.deleteDraft(original.id)
    const fresh = useDraftStore(createPinia())
    expect(
      await fresh.initializeWorkspace(original.content, '# 欢迎稿', {
        version: 1,
        draftId: original.id,
        content: original.content,
        baseUpdatedAt: original.updatedAt,
        updatedAt: original.updatedAt,
      }),
    ).toBe('')
    expect(fresh.drafts).toHaveLength(0)
  })

  it('keeps a remote deletion when a stale tab saves another draft before its storage event', async () => {
    const first = useDraftStore(createPinia())
    const removed = (await first.createDraft('A0'))!
    const remaining = (await first.createDraft('B0'))!
    const second = useDraftStore(createPinia())
    second.loadDrafts()
    await first.deleteDraft(removed.id)
    expect(second.drafts).toHaveLength(2)
    expect(await second.updateActiveDraft('B1')).toBe(true)
    const archive = JSON.parse(localStorage.getItem('wechat-md-drafts')!)
    expect(archive).toEqual([expect.objectContaining({ id: remaining.id, content: 'B1' })])
  })

  it('finishes a pending first edit before switching without duplicating the new draft', async () => {
    const pinia = createPinia()
    const drafts = useDraftStore(pinia)
    const editor = useEditorStore(pinia)
    editor.setContent('刚输入的原稿')
    const autoSave = drafts.updateActiveDraft(editor.content)
    expect(await editor.saveBeforeSwitch()).toBe(true)
    expect(await autoSave).toBe(true)
    expect(drafts.drafts).toHaveLength(1)
    expect(drafts.activeDraft?.content).toBe(editor.content)
  })

  it('forks an uncommitted backup when its archived base was concurrently edited', async () => {
    const a = useDraftStore(createPinia())
    const original = (await a.createDraft('共同原稿'))!
    await a.updateActiveDraft('已归档版本')
    const fresh = useDraftStore(createPinia())
    expect(
      await fresh.initializeWorkspace('备份版本', '', {
        version: 1,
        draftId: original.id,
        content: '备份版本',
        baseUpdatedAt: original.updatedAt,
        updatedAt: new Date(Date.parse(original.updatedAt) + 5).toISOString(),
      }),
    ).toBe('备份版本')
    expect(fresh.drafts.map((row) => row.content).sort()).toEqual(['备份版本', '已归档版本'])
    expect(fresh.activeDraftId).not.toBe(original.id)
  })

  it('keeps a committed backup from overwriting a newer remote revision', async () => {
    const a = useDraftStore(createPinia())
    const original = (await a.createDraft('已保存备份'))!
    await a.updateActiveDraft('远端更新')
    const fresh = useDraftStore(createPinia())
    expect(
      await fresh.initializeWorkspace(original.content, '', {
        version: 1,
        draftId: original.id,
        content: original.content,
        baseUpdatedAt: original.updatedAt,
        updatedAt: original.updatedAt,
      }),
    ).toBe('远端更新')
    expect(fresh.drafts).toHaveLength(1)
  })

  it('reports unavailable locking and preserves the archive and edit buffer', async () => {
    const a = useDraftStore(createPinia())
    const original = (await a.createDraft('原稿'))!
    vi.stubGlobal('navigator', {})
    expect(await a.updateActiveDraft('未保存')).toBe(false)
    expect(a.persistenceError).toContain('跨窗口草稿锁')
    expect(a.activeDraft?.content).toBe('未保存')
    const fresh = useDraftStore(createPinia())
    fresh.loadDrafts()
    expect(fresh.activeDraft).toEqual(original)
  })

  it('keeps legacy readers compatible and honors a tombstone if a deletion is interrupted', async () => {
    const store = useDraftStore(createPinia())
    const original = (await store.createDraft('第一版'))!
    await store.updateActiveDraft('第二版')
    const oldArray = JSON.parse(localStorage.getItem('wechat-md-drafts')!)
    expect(Array.isArray(oldArray)).toBe(true)
    expect(oldArray[0].content).toBe('第二版')
    localStorage.setItem(
      'wechat-md-draft-tombstones',
      JSON.stringify([{ id: original.id, deletedAt: new Date().toISOString() }]),
    )
    const fresh = useDraftStore(createPinia())
    fresh.loadDrafts()
    expect(fresh.drafts).toHaveLength(0)
    const next = await fresh.createDraft('新稿')
    expect(next?.id).not.toBe(original.id)
    expect(JSON.parse(localStorage.getItem('wechat-md-drafts')!)).toEqual([next])
  })

  it('restores tombstones and pointers if the legacy array cannot be written during deletion', async () => {
    const a = useDraftStore(createPinia())
    const original = (await a.createDraft('原稿'))!
    const write = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation((key, text) => {
      if (key === 'wechat-md-drafts') throw new Error('quota')
      write(key, text)
    })
    expect(await a.deleteDraft(original.id)).toBe(false)
    expect(a.activeDraftId).toBe(original.id)
    expect(localStorage.getItem('wechat-md-draft-tombstones')).toBeNull()
    expect(localStorage.getItem('wechat-md-active-draft-id')).toBe(String(original.id))
    const fresh = useDraftStore(createPinia())
    fresh.loadDrafts()
    expect(fresh.activeDraft).toEqual(original)
  })

  it('restores the detached editor after deletion without silently creating a replacement draft', async () => {
    const store = useDraftStore(createPinia())
    const original = (await store.createDraft('已删除原稿'))!
    await store.deleteDraft(original.id)
    await store.createDraft('另一个窗口正在编辑')
    const fresh = useDraftStore(createPinia())
    expect(
      await fresh.initializeWorkspace(original.content, '', {
        version: 1,
        draftId: null,
        content: original.content,
        updatedAt: original.updatedAt,
      }),
    ).toBe(original.content)
    expect(fresh.activeDraftId).toBeNull()
    expect(fresh.drafts.map((row) => row.content)).toEqual(['另一个窗口正在编辑'])
  })

  it('never associates an uncommitted new buffer with a later draft of the same numeric id', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(12345)
    try {
      const a = useDraftStore(createPinia())
      const fail = vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => {
        throw new Error('quota')
      })
      expect(await a.updateActiveDraft('尚未写入的原稿')).toBe(false)
      expect(a.activeDraft?.content).toBe('尚未写入的原稿')
      expect(a.activeDraftId).toBeNull()
      const backup: WorkspaceBackup = {
        version: 1,
        draftId: a.activeDraftId,
        content: '尚未写入的原稿',
        updatedAt: new Date().toISOString(),
      }
      fail.mockRestore()
      const b = useDraftStore(createPinia())
      expect((await b.createDraft('其他窗口的原稿'))?.id).toBe(12345)
      const fresh = useDraftStore(createPinia())
      expect(await fresh.initializeWorkspace('', '', backup)).toBe(backup.content)
      expect(fresh.drafts.map((row) => row.content)).toEqual(['其他窗口的原稿'])
    } finally {
      vi.spyOn(Date, 'now').mockRestore()
    }
  })

  it('bounds title inference for adversarial long lines without truncating the stored article', async () => {
    const store = useDraftStore()
    store.loadDrafts()
    const source = '['.repeat(200_000)
    const start = performance.now()
    const draft = (await store.createDraft(source))!
    expect(performance.now() - start).toBeLessThan(500)
    expect(draft.content).toBe(source)
    expect(draft.name).toBe('未命名草稿')
  })
})
