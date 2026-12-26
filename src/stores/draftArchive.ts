import type { Draft } from '@/types'

export const ARCHIVE_KEY = 'wechat-md-drafts'
export const TOMBSTONES_KEY = 'wechat-md-draft-tombstones'
export const ACTIVE_KEY = 'wechat-md-active-draft-id'

export interface Tombstone {
  id: number
  deletedAt: string
}

export interface DraftArchive {
  drafts: Draft[]
  tombstones: Tombstone[]
}

function validId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function validDate(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
}

function isDraft(value: unknown): value is Draft {
  const draft = value as Partial<Draft> | null
  return (
    !!draft &&
    validId(draft.id) &&
    typeof draft.name === 'string' &&
    typeof draft.content === 'string' &&
    validDate(draft.createdAt) &&
    validDate(draft.updatedAt)
  )
}

function isTombstone(value: unknown): value is Tombstone {
  const row = value as Partial<Tombstone> | null
  return !!row && validId(row.id) && validDate(row.deletedAt)
}

export function readArchive(): DraftArchive {
  const raw = localStorage.getItem(ARCHIVE_KEY)
  const rows: unknown = raw === null ? [] : JSON.parse(raw)
  const rawDeleted = localStorage.getItem(TOMBSTONES_KEY)
  const deleted: unknown = rawDeleted === null ? [] : JSON.parse(rawDeleted)
  if (
    !Array.isArray(rows) ||
    !rows.every(isDraft) ||
    !Array.isArray(deleted) ||
    !deleted.every(isTombstone)
  )
    throw new Error('Invalid draft archive')
  const ids = new Set(rows.map((row) => row.id))
  const deletedIds = new Set(deleted.map((row) => row.id))
  if (ids.size !== rows.length || deletedIds.size !== deleted.length)
    throw new Error('Duplicate draft id')
  // Deletions are persisted first. A process exit between writes can leave the
  // corresponding old row in the legacy array, but a tombstone always wins.
  return { drafts: rows.filter((row) => !deletedIds.has(row.id)), tombstones: deleted }
}

export function nextRevision(previous?: string): string {
  return new Date(Math.max(Date.now(), previous ? Date.parse(previous) + 1 : 0)).toISOString()
}

export function allocateId(archive: DraftArchive): number {
  let id = Date.now()
  for (const row of archive.drafts) id = Math.max(id, row.id + 1)
  for (const row of archive.tombstones) id = Math.max(id, row.id + 1)
  if (!Number.isSafeInteger(id)) throw new Error('Draft id range exhausted')
  return id
}

// Persist both pointers before the archive. If either pointer or the archive fails,
// restore the pointers while still holding the exclusive origin lock.
export function writeArchive(archive: DraftArchive, activeId?: number | null, deleted = false) {
  const undo: (() => void)[] = []
  try {
    if (deleted) {
      const previous = localStorage.getItem(TOMBSTONES_KEY)
      localStorage.setItem(TOMBSTONES_KEY, JSON.stringify(archive.tombstones))
      undo.push(() => {
        if (previous === null) localStorage.removeItem(TOMBSTONES_KEY)
        else localStorage.setItem(TOMBSTONES_KEY, previous)
      })
    }
    if (activeId !== undefined) {
      const stores = [localStorage]
      if (typeof sessionStorage !== 'undefined') stores.push(sessionStorage)
      for (const storage of stores) {
        const previous = storage.getItem(ACTIVE_KEY)
        if (activeId === null) storage.removeItem(ACTIVE_KEY)
        else storage.setItem(ACTIVE_KEY, String(activeId))
        undo.push(() => {
          if (previous === null) storage.removeItem(ACTIVE_KEY)
          else storage.setItem(ACTIVE_KEY, previous)
        })
      }
    }
    localStorage.setItem(ARCHIVE_KEY, JSON.stringify(archive.drafts))
  } catch (error) {
    for (const restore of undo.reverse()) restore()
    throw error
  }
}

export function readSelection(drafts: Draft[]): Draft | null {
  const local = typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(ACTIVE_KEY)
  const value = local ?? localStorage.getItem(ACTIVE_KEY)
  return value === null ? null : (drafts.find((draft) => draft.id === Number(value)) ?? null)
}
