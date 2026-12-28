import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type { Draft } from '@/types'
import type { WorkspaceBackup } from '@/stores/editor'

import {
  ARCHIVE_KEY,
  TOMBSTONES_KEY,
  allocateId,
  nextRevision,
  readArchive,
  readSelection,
  writeArchive,
  type DraftArchive,
} from './draftArchive'

const AUTO_DRAFT_NAME = '自动草稿'
const UNTITLED_DRAFT_NAME = '未命名草稿'
const LEGACY_WELCOME_HEADING = '# 欢迎仪式：把 Markdown 变成公众号文章'
const WELCOME_HEADING = '# 把 Markdown 变成公众号文章'

function stripMarkdownInline(value: string): string {
  return value
    .slice(0, 512)
    .replace(/!?\[([^[\]\r\n]*)]\([^()[\]\r\n]+\)/g, '$1')
    .replace(/[`*_~>#|[\]()]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function inferDraftName(content: string): string {
  // Naming must stay cheap even for multi-megabyte or adversarial articles.
  // This bounds only the title heuristic; the actual draft content is never truncated.
  const lines = content.slice(0, 8192).split(/\r?\n/, 64)
  const heading = lines
    .map((line) => line.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/)?.[1])
    .find((value): value is string => Boolean(value?.trim()))

  const fallback = lines.find((line) => {
    const trimmed = line.trim()
    return (
      trimmed &&
      !trimmed.startsWith('```') &&
      !/^[-*_]{3,}$/.test(trimmed) &&
      !/^!\[[^[\]\r\n]*]\([^()[\]\r\n]+\)/.test(trimmed)
    )
  })

  const name = stripMarkdownInline(heading || fallback || '')
  if (!name) return UNTITLED_DRAFT_NAME
  return name.length > 28 ? `${name.slice(0, 28)}...` : name
}

function shouldAutoRenameDraft(draft: Draft): boolean {
  return (
    draft.name === AUTO_DRAFT_NAME ||
    draft.name === UNTITLED_DRAFT_NAME ||
    draft.name === inferDraftName(draft.content)
  )
}

function migrateLegacyWelcomeHeading(content: string): string {
  if (!content.startsWith(LEGACY_WELCOME_HEADING)) return content
  const boundary = content.charAt(LEGACY_WELCOME_HEADING.length)
  if (boundary && boundary !== '\n' && boundary !== '\r') return content
  return `${WELCOME_HEADING}${content.slice(LEGACY_WELCOME_HEADING.length)}`
}

const readError =
  '本地草稿无法完整读取，已保留原存储且暂停覆盖。请先备份当前原稿，再检查存储权限或恢复草稿数据后刷新。'
const writeError = '草稿未能写入本地存储，请先复制原稿备份，再检查浏览器存储空间或权限。'

export type DraftLockDegradedReason = null | 'file-protocol' | 'opaque-origin' | 'locks-unavailable'

// Single-tab in-memory FIFO lock used only when offline file:// or an opaque origin
// prevents navigator.locks from acquiring an origin-scoped Web Lock.
let localLockTail: Promise<unknown> = Promise.resolve()

function enqueueLocalLock<T>(task: () => T): Promise<T> {
  const next = localLockTail.then(task)
  localLockTail = next.then(
    () => undefined,
    () => undefined,
  )
  return next
}

function isFileProtocol(): boolean {
  const protocol =
    (typeof window !== 'undefined' ? window.location?.protocol : undefined) ??
    globalThis.location?.protocol
  return protocol === 'file:'
}

function isLockSecurityError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === 'object' &&
      'name' in error &&
      (error as { name?: unknown }).name === 'SecurityError',
  )
}

function makeDraft(archive: DraftArchive, content: string, name?: string): Draft {
  const now = nextRevision()
  return {
    id: allocateId(archive),
    name: name || inferDraftName(content),
    content,
    createdAt: now,
    updatedAt: now,
  }
}

function applyEdit(base: Draft, content: string): Draft {
  return {
    ...base,
    content,
    name: shouldAutoRenameDraft(base) ? inferDraftName(content) : base.name,
    updatedAt: nextRevision(base.updatedAt),
  }
}

function migrateHeading(draft: Draft): Draft {
  const content = migrateLegacyWelcomeHeading(draft.content)
  return content === draft.content
    ? draft
    : { ...applyEdit(draft, content), updatedAt: draft.updatedAt }
}

export const useDraftStore = defineStore('drafts', () => {
  const drafts = ref<Draft[]>([])
  const loaded = ref(false)
  const persistenceError = ref<string | null>(null)
  const lockDegradedReason = ref<DraftLockDegradedReason>(null)
  const conflictNotice = ref('')
  const hasPendingDraftUpdate = ref(false)
  // One binding per editor selection. A queued keystroke keeps its binding even if
  // the UI changes selection. Successive keystrokes follow a fork made by that binding.
  const binding = ref<{ base: Draft | null; unsaved: Draft | null }>({ base: null, unsaved: null })
  const activeDraft = computed(() => binding.value.unsaved ?? binding.value.base)
  // A failed first save has no durable identity. Its in-memory placeholder must
  // never identify a later, unrelated draft in an editor recovery envelope.
  const activeDraftId = computed(() => binding.value.base?.id ?? null)
  const activeBaseUpdatedAt = computed(() => binding.value.base?.updatedAt)
  const sortedDrafts = computed(() =>
    [...drafts.value].sort((a, b) => {
      if (a.id === activeDraftId.value) return -1
      if (b.id === activeDraftId.value) return 1
      return Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
    }),
  )
  let readBlocked = false
  let latestEdit = 0
  let opaqueFailedLocksRef: unknown = null
  let pendingUpdate: {
    content: string
    name?: string
    timer: ReturnType<typeof setTimeout> | null
    resolvers: Array<(saved: boolean) => void>
  } | null = null

  function read(): DraftArchive | null {
    if (!readBlocked) {
      try {
        return readArchive()
      } catch {
        readBlocked = true
      }
    }
    persistenceError.value = readError
    return null
  }

  function select(draft: Draft | null) {
    binding.value = { base: draft, unsaved: null }
  }

  function retryArchiveRead(): boolean {
    try {
      const archive = readArchive()
      readBlocked = false
      drafts.value = archive.drafts
      if (!binding.value.base && !binding.value.unsaved) {
        try {
          select(readSelection(archive.drafts))
        } catch {
          readBlocked = true
          persistenceError.value = readError
          return false
        }
      }
      if (persistenceError.value === readError) {
        persistenceError.value = null
      }
      return true
    } catch {
      readBlocked = true
      persistenceError.value = readError
      return false
    }
  }

  function loadDrafts() {
    if (loaded.value) return
    loaded.value = true
    const archive = read()
    if (!archive) return
    drafts.value = archive.drafts
    try {
      select(readSelection(archive.drafts))
    } catch {
      readBlocked = true
      persistenceError.value = readError
    }
  }

  function onStorage(event: StorageEvent) {
    if (event.key !== null && event.key !== ARCHIVE_KEY && event.key !== TOMBSTONES_KEY) return
    if (event.storageArea && event.storageArea !== localStorage) return
    if (readBlocked) {
      retryArchiveRead()
      return
    }
    const archive = read()
    if (archive) drafts.value = archive.drafts
    // The editor still displays the revision it actually opened. Only an explicit
    // selection or this editor's own successful save advances its base.
  }

  async function runSerialized<T>(run: (archive: DraftArchive) => T, failure: T): Promise<T> {
    try {
      return await enqueueLocalLock(() => {
        const archive = read()
        if (!archive) return failure
        return run(archive)
      })
    } catch {
      persistenceError.value = writeError
      return failure
    }
  }

  async function transaction<T>(run: (archive: DraftArchive) => T, failure: T): Promise<T> {
    loadDrafts()
    if (readBlocked) return failure
    const fileProtocol = isFileProtocol()
    if (fileProtocol) {
      lockDegradedReason.value = 'file-protocol'
      return runSerialized(run, failure)
    }
    const locks = globalThis.navigator?.locks
    if (!locks) {
      lockDegradedReason.value = 'locks-unavailable'
      persistenceError.value =
        '当前环境缺少跨窗口草稿锁，已暂停写入归档。请复制原稿备份，使用 HTTPS 或桌面版继续保存。'
      return failure
    }
    if (locks === opaqueFailedLocksRef) {
      lockDegradedReason.value = 'opaque-origin'
      return runSerialized(run, failure)
    }
    let enteredCallback = false
    try {
      const result = await locks.request(ARCHIVE_KEY, () => {
        enteredCallback = true
        const archive = read()
        if (!archive) return failure
        return run(archive)
      })
      lockDegradedReason.value = null
      return result
    } catch (error) {
      if (!enteredCallback && isLockSecurityError(error)) {
        opaqueFailedLocksRef = locks
        lockDegradedReason.value = 'opaque-origin'
        return runSerialized(run, failure)
      }
      persistenceError.value = writeError
      return failure
    }
  }

  function commit(archive: DraftArchive, activeId?: number | null, deleted = false) {
    writeArchive(archive, activeId, deleted)
    drafts.value = archive.drafts
    persistenceError.value = null
  }

  function fork(archive: DraftArchive, content: string, name: string) {
    const draft = makeDraft(archive, content, '冲突副本：' + name)
    archive.drafts.unshift(draft)
    return draft
  }

  function takePendingResolvers(): Array<(saved: boolean) => void> {
    if (!pendingUpdate) return []
    const current = pendingUpdate
    if (current.timer !== null) clearTimeout(current.timer)
    pendingUpdate = null
    hasPendingDraftUpdate.value = false
    return current.resolvers
  }

  function scheduleUpdateActiveDraft(
    content: string,
    delayMs = 350,
    name?: string,
  ): Promise<boolean> {
    if (delayMs <= 0) {
      const resolvers = takePendingResolvers()
      return updateActiveDraft(content, name).then((saved) => {
        for (const resolve of resolvers) resolve(saved)
        return saved
      })
    }
    return new Promise<boolean>((resolve) => {
      if (pendingUpdate) {
        if (pendingUpdate.timer !== null) clearTimeout(pendingUpdate.timer)
        pendingUpdate.content = content
        if (name !== undefined) pendingUpdate.name = name
        pendingUpdate.resolvers.push(resolve)
      } else {
        pendingUpdate = {
          content,
          name,
          timer: null,
          resolvers: [resolve],
        }
        hasPendingDraftUpdate.value = true
      }
      pendingUpdate.timer = setTimeout(() => {
        void flushPendingDraftUpdate()
      }, delayMs)
    })
  }

  async function flushPendingDraftUpdate(): Promise<boolean> {
    if (!pendingUpdate) return !persistenceError.value
    const current = pendingUpdate
    if (current.timer !== null) clearTimeout(current.timer)
    pendingUpdate = null
    hasPendingDraftUpdate.value = false
    const saved = await updateActiveDraft(current.content, current.name)
    for (const resolve of current.resolvers) resolve(saved)
    return saved
  }

  async function createDraft(content = '', name?: string) {
    if (pendingUpdate && !(await flushPendingDraftUpdate())) return null
    return transaction<Draft | null>((archive) => {
      const draft = makeDraft(archive, content, name)
      archive.drafts.unshift(draft)
      commit(archive, draft.id)
      select(draft)
      return draft
    }, null)
  }

  function saveCurrentAsDraft(content: string) {
    return createDraft(content, inferDraftName(content))
  }

  async function setActiveDraft(id: number | null) {
    if (pendingUpdate && !(await flushPendingDraftUpdate())) return false
    return transaction((archive) => {
      if (binding.value.unsaved) return false
      const target = archive.drafts.find((row) => row.id === id) ?? null
      if (id !== null && !target) {
        drafts.value = archive.drafts
        persistenceError.value = '该草稿已在其他窗口删除，请重新选择稿件。'
        return false
      }
      commit(archive, id)
      select(target)
      return true
    }, false)
  }

  // Called under the archive lock. Each mutation touches only its named draft.
  function saveEdit(archive: DraftArchive, base: Draft | null, content: string, name?: string) {
    const current = base && archive.drafts.find((row) => row.id === base.id)
    if (!base) {
      const draft = makeDraft(archive, content, name)
      archive.drafts.unshift(draft)
      return { draft, conflict: false }
    }
    if (current?.content === content) return { draft: current, conflict: false }
    if (!current || current.updatedAt !== base.updatedAt) {
      return { draft: fork(archive, content, base.name), conflict: true }
    }
    const draft = applyEdit(current, content)
    archive.drafts[archive.drafts.indexOf(current)] = draft
    return { draft, conflict: false }
  }

  function announceFork(draft: Draft) {
    conflictNotice.value =
      '另一个窗口修改或删除了这篇草稿，本次修改已保存到「' + draft.name + '」。'
  }

  async function updateActiveDraft(content: string, name?: string): Promise<boolean> {
    const supersededResolvers = takePendingResolvers()
    loadDrafts()
    const target = binding.value
    const edit = ++latestEdit
    const saved = await transaction((archive) => {
      if (
        !target.unsaved &&
        (target.base ? target.base.content === content : !name && !content.trim())
      )
        return true
      const { draft, conflict } = saveEdit(
        archive,
        target.base,
        content,
        name ?? target.unsaved?.name,
      )
      commit(archive, binding.value === target ? draft.id : undefined)
      target.base = draft
      target.unsaved = null
      if (conflict) announceFork(draft)
      return true
    }, false)
    if (!saved && binding.value === target && edit === latestEdit) {
      // Keep the uncommitted editor text visible without treating its timestamp as a revision.
      const prior = target.unsaved ?? target.base
      target.unsaved = prior
        ? applyEdit(prior, content)
        : makeDraft({ drafts: drafts.value, tombstones: [] }, content, name)
    }
    for (const resolve of supersededResolvers) resolve(saved)
    return saved
  }

  function saveDrafts() {
    if (pendingUpdate) return flushPendingDraftUpdate()
    return updateActiveDraft(activeDraft.value?.content ?? '')
  }

  async function updateDraft(id: number, content: string, expected?: Draft) {
    let supersededResolvers: Array<(saved: boolean) => void> = []
    if (pendingUpdate) {
      if (id === activeDraftId.value) {
        supersededResolvers = takePendingResolvers()
      } else if (!(await flushPendingDraftUpdate())) {
        return null
      }
    }
    const base =
      expected ??
      (id === activeDraftId.value ? binding.value.base : drafts.value.find((row) => row.id === id))
    if (!base) {
      for (const resolve of supersededResolvers) resolve(false)
      return null
    }
    const result = await transaction<Draft | null>((archive) => {
      const { draft, conflict } = saveEdit(archive, base, content)
      commit(archive, draft.id)
      select(draft)
      if (conflict) announceFork(draft)
      return draft
    }, null)
    for (const resolve of supersededResolvers) resolve(Boolean(result))
    return result
  }

  async function renameDraft(id: number, name: string, expected?: Draft) {
    let resolvedExpected = expected
    if (pendingUpdate) {
      const expectedWasCurrentBase =
        resolvedExpected !== undefined &&
        resolvedExpected.id === activeDraftId.value &&
        resolvedExpected.updatedAt === binding.value.base?.updatedAt
      const flushed = await flushPendingDraftUpdate()
      if (!flushed) return false
      if (expectedWasCurrentBase && binding.value.base?.id === id) {
        resolvedExpected = binding.value.base
      }
    }
    resolvedExpected ??= drafts.value.find((row) => row.id === id)
    return transaction((archive) => {
      const current = archive.drafts.find((row) => row.id === id)
      if (!resolvedExpected || !current || current.updatedAt !== resolvedExpected.updatedAt) {
        drafts.value = archive.drafts
        persistenceError.value = '另一个窗口已修改或删除这篇草稿，请核对最新版本后重新命名。'
        return false
      }
      const renamed = { ...current, name, updatedAt: nextRevision(current.updatedAt) }
      archive.drafts[archive.drafts.indexOf(current)] = renamed
      commit(archive)
      if (binding.value.base?.id === id && binding.value.base.updatedAt === current.updatedAt) {
        binding.value.base = renamed
      }
      return true
    }, false)
  }

  async function deleteDraft(id: number, expected?: Draft) {
    let resolvedExpected = expected
    if (pendingUpdate) {
      const expectedWasCurrentBase =
        resolvedExpected !== undefined &&
        resolvedExpected.id === activeDraftId.value &&
        resolvedExpected.updatedAt === binding.value.base?.updatedAt
      const flushed = await flushPendingDraftUpdate()
      if (!flushed && id !== activeDraftId.value) return false
      if (expectedWasCurrentBase && binding.value.base?.id === id) {
        resolvedExpected = binding.value.base
      }
    }
    resolvedExpected ??= drafts.value.find((row) => row.id === id)
    return transaction((archive) => {
      const current = archive.drafts.find((row) => row.id === id)
      if (!resolvedExpected || !current || current.updatedAt !== resolvedExpected.updatedAt) {
        drafts.value = archive.drafts
        persistenceError.value = '另一个窗口已修改或删除这篇草稿，请核对最新版本后重新确认删除。'
        return false
      }
      const deletingActive = id === activeDraftId.value
      archive.drafts.splice(archive.drafts.indexOf(current), 1)
      archive.tombstones.push({ id, deletedAt: nextRevision(current.updatedAt) })
      commit(archive, deletingActive ? null : undefined, true)
      if (deletingActive) select(null)
      return deletingActive
    }, false)
  }

  async function initializeWorkspace(
    editorContent: string,
    welcomeContent: string,
    backup?: WorkspaceBackup | null,
  ) {
    loadDrafts()
    if (drafts.value.some((row) => row.content.startsWith(LEGACY_WELCOME_HEADING))) {
      await transaction((archive) => {
        archive.drafts = archive.drafts.map(migrateHeading)
        commit(archive)
        select(archive.drafts.find((row) => row.id === activeDraftId.value) ?? null)
        return true
      }, false)
    }
    // A tab with a detached editor (for example immediately after a deletion)
    // can still have a recoverable buffer. Reopening it must not recreate its old draft.
    if (backup && backup.draftId === null) {
      select(null)
      return backup.content
    }
    if (backup?.draftId != null) {
      const archive = read()
      const matching = archive?.drafts.find((row) => row.id === backup.draftId)
      const unsaved = backup.baseUpdatedAt
        ? Date.parse(backup.updatedAt) > Date.parse(backup.baseUpdatedAt)
        : matching && Date.parse(backup.updatedAt) > Date.parse(matching.updatedAt)
      if (matching && backup.content !== matching.content && unsaved) {
        select({ ...matching, updatedAt: backup.baseUpdatedAt ?? matching.updatedAt })
        await updateActiveDraft(backup.content)
        return backup.content
      }
      if (!matching) {
        const deleted = archive?.tombstones.find((row) => row.id === backup.draftId)
        if (
          !deleted ||
          (backup.baseUpdatedAt
            ? unsaved
            : Date.parse(backup.updatedAt) > Date.parse(deleted.deletedAt))
        ) {
          select(null)
          await updateActiveDraft(backup.content, '恢复：' + inferDraftName(backup.content))
          return backup.content
        }
        if (activeDraft.value) return activeDraft.value.content
        return ''
      }
      if (
        activeDraftId.value !== matching.id ||
        activeDraft.value?.updatedAt !== matching.updatedAt
      ) {
        await setActiveDraft(matching.id)
      }
      return activeDraft.value?.content ?? matching.content
    }
    if (activeDraft.value) return activeDraft.value.content
    const migrated = migrateLegacyWelcomeHeading(editorContent)
    const content = migrated.trim() ? migrated : welcomeContent
    if (content.trim()) await updateActiveDraft(content)
    return content
  }

  return {
    drafts,
    activeDraftId,
    activeDraft,
    activeBaseUpdatedAt,
    sortedDrafts,
    loaded,
    persistenceError,
    lockDegradedReason,
    conflictNotice,
    hasPendingDraftUpdate,
    onStorage,
    retryArchiveRead,
    loadDrafts,
    saveDrafts,
    createDraft,
    saveCurrentAsDraft,
    initializeWorkspace,
    setActiveDraft,
    updateActiveDraft,
    scheduleUpdateActiveDraft,
    flushPendingDraftUpdate,
    updateDraft,
    renameDraft,
    deleteDraft,
  }
})
