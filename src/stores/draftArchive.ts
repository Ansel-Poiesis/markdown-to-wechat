import type { Draft } from '@/types'

export const ARCHIVE_KEY = 'wechat-md-drafts'
export const TOMBSTONES_KEY = 'wechat-md-draft-tombstones'
export const TOMBSTONE_META_KEY = 'wechat-md-draft-tombstone-meta'
export const ACTIVE_KEY = 'wechat-md-active-draft-id'
export const MAX_TOMBSTONES = 500

export interface Tombstone {
  id: number
  deletedAt: string
}

export interface DraftArchive {
  drafts: Draft[]
  tombstones: Tombstone[]
  maxTombstoneId?: number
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

function readTombstoneMaxId(): number | undefined {
  const raw = localStorage.getItem(TOMBSTONE_META_KEY)
  if (raw === null) return undefined
  try {
    const parsed = JSON.parse(raw) as { maxId?: unknown } | null
    return parsed && validId(parsed.maxId) ? parsed.maxId : undefined
  } catch {
    return undefined
  }
}

export function pruneTombstones(
  tombstones: Tombstone[],
  maxCount = MAX_TOMBSTONES,
  previousMaxId?: number,
): { tombstones: Tombstone[]; pruned: boolean; maxId: number | undefined } {
  const deduped = new Map<number, Tombstone>()
  let maxId = previousMaxId
  for (const row of tombstones) {
    if (maxId === undefined || row.id > maxId) maxId = row.id
    const existing = deduped.get(row.id)
    if (!existing || Date.parse(row.deletedAt) >= Date.parse(existing.deletedAt)) {
      deduped.set(row.id, row)
    }
  }
  const unique = Array.from(deduped.values())
  if (unique.length <= maxCount) {
    return { tombstones: unique, pruned: false, maxId }
  }
  unique.sort((a, b) => Date.parse(b.deletedAt) - Date.parse(a.deletedAt) || b.id - a.id)
  const kept = unique.slice(0, maxCount)
  if (maxId !== undefined && !kept.some((row) => row.id === maxId)) {
    const maxEntry = deduped.get(maxId)
    if (maxEntry && kept.length > 0) kept[kept.length - 1] = maxEntry
  }
  return { tombstones: kept, pruned: true, maxId }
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
  const metaMaxId = readTombstoneMaxId()
  let maxTombstoneId = metaMaxId
  for (const row of deleted) {
    if (maxTombstoneId === undefined || row.id > maxTombstoneId) maxTombstoneId = row.id
  }
  // Deletions are persisted first. A process exit between writes can leave the
  // corresponding old row in the legacy array, but a tombstone always wins.
  return {
    drafts: rows.filter((row) => !deletedIds.has(row.id)),
    tombstones: deleted,
    maxTombstoneId,
  }
}

export function nextRevision(previous?: string): string {
  return new Date(Math.max(Date.now(), previous ? Date.parse(previous) + 1 : 0)).toISOString()
}

export function allocateId(archive: DraftArchive): number {
  let id = Date.now()
  for (const row of archive.drafts) id = Math.max(id, row.id + 1)
  for (const row of archive.tombstones) id = Math.max(id, row.id + 1)
  if (archive.maxTombstoneId !== undefined) id = Math.max(id, archive.maxTombstoneId + 1)
  if (!Number.isSafeInteger(id)) throw new Error('Draft id range exhausted')
  return id
}

// Persist both pointers before the archive. If either pointer or the archive fails,
// restore the pointers while still holding the exclusive origin lock.
export function writeArchive(archive: DraftArchive, activeId?: number | null, deleted = false) {
  const undo: (() => void)[] = []
  try {
    if (deleted) {
      const { tombstones, pruned, maxId } = pruneTombstones(
        archive.tombstones,
        MAX_TOMBSTONES,
        archive.maxTombstoneId,
      )
      archive.tombstones = tombstones
      archive.maxTombstoneId = maxId

      const previous = localStorage.getItem(TOMBSTONES_KEY)
      localStorage.setItem(TOMBSTONES_KEY, JSON.stringify(tombstones))
      undo.push(() => {
        if (previous === null) localStorage.removeItem(TOMBSTONES_KEY)
        else localStorage.setItem(TOMBSTONES_KEY, previous)
      })

      if (maxId !== undefined && (pruned || localStorage.getItem(TOMBSTONE_META_KEY) !== null)) {
        const previousMeta = localStorage.getItem(TOMBSTONE_META_KEY)
        localStorage.setItem(TOMBSTONE_META_KEY, JSON.stringify({ maxId }))
        undo.push(() => {
          if (previousMeta === null) localStorage.removeItem(TOMBSTONE_META_KEY)
          else localStorage.setItem(TOMBSTONE_META_KEY, previousMeta)
        })
      }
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
    for (const restore of undo.reverse()) {
      try {
        restore()
      } catch {
        // Keep unwinding remaining undo steps even if one storage restore throws.
      }
    }
    throw error
  }
}

export function readSelection(drafts: Draft[]): Draft | null {
  const local = typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(ACTIVE_KEY)
  const value = local ?? localStorage.getItem(ACTIVE_KEY)
  return value === null ? null : (drafts.find((draft) => draft.id === Number(value)) ?? null)
}
