import { ref, computed, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { useDraftStore } from '@/stores/drafts'

const STORAGE_KEY = 'wechat-md-draft'
const RECOVERY_KEY = 'wechat-md-workspace-backup'

export interface WorkspaceBackup {
  version: 1
  draftId: number | null
  content: string
  updatedAt: string
  baseUpdatedAt?: string
}

function isWorkspaceBackup(value: unknown): value is WorkspaceBackup {
  const candidate = value as Partial<WorkspaceBackup> | null
  return Boolean(
    candidate &&
    candidate.version === 1 &&
    (candidate.draftId === null ||
      (Number.isSafeInteger(candidate.draftId) && Number(candidate.draftId) >= 0)) &&
    typeof candidate.content === 'string' &&
    typeof candidate.updatedAt === 'string' &&
    (candidate.baseUpdatedAt === undefined ||
      (typeof candidate.baseUpdatedAt === 'string' &&
        Number.isFinite(Date.parse(candidate.baseUpdatedAt)))) &&
    Number.isFinite(Date.parse(candidate.updatedAt)),
  )
}

function parseRecovery(raw: string): WorkspaceBackup | null {
  try {
    const parsed: unknown = JSON.parse(raw)
    return isWorkspaceBackup(parsed) ? parsed : null
  } catch {
    return null
  }
}

export const useEditorStore = defineStore('editor', () => {
  const content = ref('')
  const persistenceError = ref<string | null>(null)
  const saveState = ref('已自动保存')
  const editorView = shallowRef<unknown>(null)
  const recovery = ref<WorkspaceBackup | null>(null)
  const switching = ref(false)
  const drafts = useDraftStore()
  let readFailed = false
  let tabStorage: Storage | undefined
  let saveTimer: ReturnType<typeof setTimeout> | null = null

  try {
    tabStorage = typeof sessionStorage !== 'undefined' ? sessionStorage : undefined
    const tabRaw = tabStorage?.getItem(RECOVERY_KEY) ?? null
    const sharedRaw = localStorage.getItem(RECOVERY_KEY)
    const restored =
      (tabRaw !== null ? parseRecovery(tabRaw) : null) ??
      (sharedRaw !== null ? parseRecovery(sharedRaw) : null)
    if (restored) {
      recovery.value = restored
      content.value = restored.content
    } else if (tabRaw !== null || sharedRaw !== null) {
      throw new Error('Invalid workspace backup')
    } else {
      content.value = localStorage.getItem(STORAGE_KEY) ?? ''
    }
  } catch {
    readFailed = true
    persistenceError.value =
      '无法读取编辑区备份；请检查浏览器存储权限后刷新。当前修改请先另行备份。'
    saveState.value = '保存失败'
  }

  const setContent = (value: string, options?: { deferSave?: boolean; delayMs?: number }) => {
    content.value = value
    if (options?.deferSave) {
      scheduleSaveDraft(options.delayMs)
    } else {
      saveDraft()
    }
  }

  async function withDraftSwitch(action: () => Promise<void>): Promise<void> {
    if (switching.value) return
    switching.value = true
    try {
      await action()
    } finally {
      switching.value = false
    }
  }

  async function saveBeforeSwitch(): Promise<boolean> {
    if ((saveTimer !== null || persistenceError.value) && !flushDraft()) return false
    return drafts.updateActiveDraft(content.value)
  }

  const markSaving = () => {
    saveState.value = '保存中...'
  }

  const markSaved = () => {
    saveState.value = persistenceError.value ? '保存失败' : '已自动保存'
  }

  function scheduleSaveDraft(delayMs = 250): void {
    if (readFailed) return
    if (saveTimer !== null) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    if (delayMs <= 0) {
      saveDraft()
      return
    }
    markSaving()
    saveTimer = setTimeout(() => {
      saveTimer = null
      saveDraft()
    }, delayMs)
  }

  function flushDraft(): boolean {
    if (saveTimer !== null) {
      clearTimeout(saveTimer)
      saveTimer = null
      return saveDraft()
    }
    if (readFailed) return false
    if (
      persistenceError.value ||
      recovery.value === null ||
      recovery.value.content !== content.value ||
      recovery.value.draftId !== drafts.activeDraftId
    ) {
      return saveDraft()
    }
    return true
  }

  function saveDraft(): boolean {
    if (saveTimer !== null) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    // Never overwrite an unreadable backup with an empty initial workspace.
    if (readFailed) return false
    markSaving()
    try {
      // Content and identity are written together, independently of the larger draft archive.
      const baseUpdatedAt = drafts.activeBaseUpdatedAt ?? undefined
      const archived =
        baseUpdatedAt &&
        drafts.activeDraft?.content === content.value &&
        drafts.activeDraft.updatedAt === baseUpdatedAt &&
        !drafts.persistenceError
      const timestamp = archived
        ? Date.parse(baseUpdatedAt)
        : Math.max(
            Date.now(),
            Date.parse(recovery.value?.updatedAt || '') + 1 || 0,
            Date.parse(baseUpdatedAt || '') + 1 || 0,
          )
      const backup: WorkspaceBackup = {
        version: 1,
        draftId: drafts.activeDraftId,
        content: content.value,
        updatedAt: new Date(timestamp).toISOString(),
        baseUpdatedAt,
      }
      const serialized = JSON.stringify(backup)
      // Write durable shared localStorage first; only mirror to sessionStorage once
      // localStorage succeeds so QuotaExceededError cannot create split-brain state.
      const previousLocal = localStorage.getItem(RECOVERY_KEY)
      localStorage.setItem(RECOVERY_KEY, serialized)
      if (tabStorage) {
        try {
          tabStorage.setItem(RECOVERY_KEY, serialized)
        } catch (tabError) {
          try {
            if (previousLocal === null) {
              if (typeof localStorage.removeItem === 'function') {
                localStorage.removeItem(RECOVERY_KEY)
              }
            } else {
              localStorage.setItem(RECOVERY_KEY, previousLocal)
            }
          } catch {
            // Keep original tabStorage write error as the reported failure.
          }
          throw tabError
        }
      }
      recovery.value = backup
      persistenceError.value = null
      markSaved()
      return true
    } catch {
      persistenceError.value =
        '编辑区备份未能写入本地存储，请先复制原稿或导出，检查存储空间和权限。'
      saveState.value = '保存失败'
      return false
    }
  }

  return {
    content: computed(() => content.value || ''),
    saveState,
    persistenceError,
    recovery: computed(() => recovery.value),
    editorView,
    setContent,
    saveBeforeSwitch,
    switching,
    withDraftSwitch,
    markSaving,
    markSaved,
    saveDraft,
    scheduleSaveDraft,
    flushDraft,
  }
})
