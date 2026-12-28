<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount } from 'vue'
import { useEditorStore } from '@/stores/editor'
import { useDraftStore } from '@/stores/drafts'
import { useUiStore } from '@/stores/ui'
import type { Draft } from '@/types'
import { filterDrafts, getDraftPreview } from '@/utils/draftSearch'
import AppIcon from '@/components/ui/AppIcon.vue'

const editorStore = useEditorStore()
const draftStore = useDraftStore()
const ui = useUiStore()

const editing = ref<Draft | null>(null)
const editName = ref('')
const confirming = ref<Draft | null>(null)
const search = ref('')
const searchField = ref<HTMLInputElement>()
const visibleDrafts = computed(() => filterDrafts(draftStore.sortedDrafts, search.value))

function clearSearch() {
  search.value = ''
  searchField.value?.focus()
}

function showSuccess(message: string) {
  if (!draftStore.persistenceError && !editorStore.persistenceError) ui.showToast(message)
}

function getPreview(draft: Draft): string {
  return getDraftPreview(draft)
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  const diff = now.getTime() - d.getTime()
  if (diff < 60000) return '刚刚'
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours().toString().padStart(2, '0')}:${d
    .getMinutes()
    .toString()
    .padStart(2, '0')}`
}

function createDraft() {
  confirming.value = null
  return editorStore.withDraftSwitch(async () => {
    if (!(await editorStore.saveBeforeSwitch())) return
    const draft = await draftStore.createDraft('')
    if (!draft) return
    search.value = ''
    editorStore.setContent('')
    showSuccess(`已创建「${draft.name}」`)
  })
}

function saveCurrentAsDraft() {
  confirming.value = null
  return editorStore.withDraftSwitch(async () => {
    const content = editorStore.content
    if (!content.trim()) {
      ui.showToast('当前内容为空', 'error')
      return
    }
    if (!(await editorStore.saveBeforeSwitch())) return
    const draft = await draftStore.saveCurrentAsDraft(content)
    if (!draft) return
    search.value = ''
    editorStore.setContent(content)
    showSuccess(`已保存为「${draft.name}」`)
  })
}

function loadDraft(id: number) {
  confirming.value = null
  return editorStore.withDraftSwitch(async () => {
    if (!(await editorStore.saveBeforeSwitch()) || !(await draftStore.setActiveDraft(id))) return
    const draft = draftStore.activeDraft
    if (!draft) return
    editorStore.setContent(draft.content)
    showSuccess(`已加载「${draft.name}」`)
  })
}

function deleteDraft() {
  const expected = confirming.value
  if (!expected) return
  return editorStore.withDraftSwitch(async () => {
    const deletingActive = await draftStore.deleteDraft(expected.id, expected)
    confirming.value = null
    if (deletingActive) editorStore.saveDraft()
    showSuccess(deletingActive ? '已删除当前草稿，编辑内容仍保留' : '已删除草稿')
  })
}

function renameDraft(draft: Draft) {
  confirming.value = null
  editing.value = draft
  editName.value = draft.name
}

async function confirmRename() {
  const expected = editing.value
  editing.value = null
  if (expected && editName.value.trim()) {
    await draftStore.renameDraft(expected.id, editName.value.trim(), expected)
  }
}

function saveToDraft(id: number) {
  confirming.value = null
  const expected = draftStore.drafts.find((draft) => draft.id === id)
  if (!expected) return
  const wasActive = id === draftStore.activeDraftId
  return editorStore.withDraftSwitch(async () => {
    if (!(await editorStore.saveBeforeSwitch())) return
    const draft = wasActive
      ? draftStore.activeDraft
      : await draftStore.updateDraft(id, editorStore.content, expected)
    if (!draft) return
    editorStore.saveDraft()
    showSuccess(`已保存到「${draft.name}」`)
  })
}

function handleEscapeConfirm(event: KeyboardEvent) {
  if (event.key === 'Escape' && confirming.value) {
    event.preventDefault()
    event.stopPropagation()
    confirming.value = null
  }
}

onMounted(() => {
  draftStore.loadDrafts()
  document.addEventListener('keydown', handleEscapeConfirm, true)
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', handleEscapeConfirm, true)
})

defineExpose({ saveCurrentAsDraft, createDraft })
</script>

<template>
  <div class="flex flex-col gap-3">
    <p
      v-if="draftStore.persistenceError"
      role="alert"
      class="text-[13px] leading-relaxed text-danger"
    >
      {{ draftStore.persistenceError }}
    </p>
    <div class="flex items-center justify-between gap-2 mb-1">
      <h3 class="draft-panel-title">
        本地草稿
        <span role="status">{{ visibleDrafts.length }}</span>
      </h3>
      <div class="flex gap-1.5">
        <button
          type="button"
          title="保存当前为新草稿"
          aria-label="保存当前为新草稿"
          class="neu-icon-button draft-panel-command"
          @click="saveCurrentAsDraft"
        >
          <AppIcon name="save" :size="15" />
        </button>
        <button
          type="button"
          title="新建空白草稿"
          aria-label="新建空白草稿"
          class="neu-icon-button draft-panel-command"
          @click="createDraft"
        >
          <AppIcon name="plus" :size="15" />
        </button>
      </div>
    </div>

    <div
      v-if="!draftStore.sortedDrafts.length"
      class="text-center py-6 text-text-secondary text-[13px]"
    >
      <AppIcon name="fileText" :size="24" class="opacity-40 mb-2 mx-auto" />
      <p>输入内容后会自动保存草稿</p>
    </div>

    <input
      v-else
      ref="searchField"
      v-model="search"
      type="search"
      aria-label="搜索草稿标题或正文"
      placeholder="搜索标题或正文"
      class="draft-search"
      @input="confirming = null"
    />
    <div v-if="draftStore.sortedDrafts.length && !visibleDrafts.length" class="draft-no-match">
      <p role="status">没有匹配的草稿</p>
      <button type="button" @click="clearSearch">清空搜索词</button>
    </div>

    <div class="draft-list">
      <article
        v-for="draft in visibleDrafts"
        :key="draft.id"
        class="draft-card"
        :class="draftStore.activeDraftId === draft.id ? 'draft-card--active' : ''"
        @keydown.escape.stop="confirming = null"
      >
        <div v-if="editing?.id === draft.id" class="draft-card__editing">
          <input
            v-model="editName"
            aria-label="草稿名称"
            class="draft-card__rename-input"
            @keydown.enter.stop="confirmRename"
            @keydown.escape.stop="editing = null"
            @blur="confirmRename"
          />
          <p class="draft-card__preview">{{ getPreview(draft) }}</p>
        </div>

        <button
          v-else
          type="button"
          class="draft-card__select"
          :aria-label="`打开草稿：${draft.name}`"
          :aria-pressed="draftStore.activeDraftId === draft.id"
          @click="loadDraft(draft.id)"
        >
          <span class="draft-card__head">
            <span class="draft-card__title">{{ draft.name }}</span>
            <span v-if="draftStore.activeDraftId === draft.id" class="draft-current-label">
              当前
            </span>
            <span class="draft-card__time">{{ formatDate(draft.updatedAt) }}</span>
          </span>
          <span class="draft-card__preview">{{ getPreview(draft) }}</span>
        </button>

        <div class="draft-card__actions" role="group" :aria-label="`草稿操作：${draft.name}`">
          <template v-if="confirming?.id !== draft.id">
            <button
              type="button"
              title="保存当前内容到此草稿"
              :aria-label="`保存当前内容到草稿：${draft.name}`"
              class="draft-action-btn draft-action-btn--accent"
              @click="saveToDraft(draft.id)"
            >
              <AppIcon name="save" :size="15" />
            </button>
            <button
              type="button"
              title="重命名"
              :aria-label="`重命名草稿：${draft.name}`"
              class="draft-action-btn draft-action-btn--info"
              @click="renameDraft(draft)"
            >
              <AppIcon name="pencil" :size="15" />
            </button>
            <button
              type="button"
              title="删除"
              :aria-label="`删除草稿：${draft.name}`"
              class="draft-action-btn draft-action-btn--danger"
              @click="confirming = draft"
            >
              <AppIcon name="trash" :size="15" />
            </button>
          </template>
          <template v-else>
            <button
              type="button"
              :aria-label="`确认删除草稿：${draft.name}`"
              class="draft-confirm-btn draft-confirm-btn--danger"
              @click="deleteDraft()"
            >
              <AppIcon name="check" :size="14" />
              <span>确认删除</span>
            </button>
            <button
              type="button"
              :aria-label="`取消删除草稿：${draft.name}`"
              class="draft-confirm-btn"
              @click="confirming = null"
            >
              取消
            </button>
          </template>
        </div>
      </article>
    </div>
  </div>
</template>

<style scoped>
.draft-panel-title {
  margin: 0;
  color: var(--color-text);
  font-size: 15px;
  font-weight: 600;
}

.draft-panel-title span {
  margin-inline-start: 4px;
  color: var(--color-text-secondary);
  font-variant-numeric: tabular-nums;
}

.draft-search {
  width: 100%;
  min-height: 38px;
  padding: 8px 12px;
  color: var(--color-text);
  background: var(--color-editor);
  border: 1px solid var(--color-border);
  box-shadow: var(--shadow-inset-soft);
  border-radius: 8px;
  font-size: 14px;
}

.draft-search:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}

.draft-no-match {
  margin-top: 16px;
  text-align: center;
  color: var(--color-text-secondary);
  font-size: 13px;
}

.draft-no-match button {
  margin-top: 12px;
  min-height: 36px;
  padding: 0 14px;
  border-radius: 8px;
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  color: var(--color-accent);
  font-size: 13px;
  font-weight: 550;
  white-space: nowrap;
  box-shadow: var(--shadow-control);
}

.draft-panel-command {
  width: 34px;
  min-height: 34px;
  border-radius: 8px;
}

.draft-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 2px;
}

.draft-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--color-border-subtle);
  border-radius: 12px;
  background: transparent;
  transition:
    border-color 0.16s ease,
    background-color 0.16s ease;
}

.draft-card:hover,
.draft-card:focus-within {
  border-color: var(--color-border);
  background: var(--color-surface);
  box-shadow: var(--shadow-control);
}

.draft-card--active {
  border-color: var(--color-accent);
  background: var(--color-surface-pressed);
  box-shadow: var(--shadow-inset-soft);
}

.draft-card--active:hover,
.draft-card--active:focus-within {
  border-color: var(--color-accent);
  background: var(--color-surface-pressed);
  box-shadow: var(--shadow-inset-soft);
}

.draft-card__select {
  width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 0;
  border: 0;
  background: transparent;
  text-align: left;
}

.draft-card__editing {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.draft-card__rename-input {
  width: 100%;
  min-width: 0;
  height: 34px;
  padding: 0 10px;
  font-size: 14px;
  border-radius: 8px;
  border: 1px solid var(--color-accent);
  background: var(--color-editor);
  color: var(--color-text);
}

.draft-card__head {
  width: 100%;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
}

.draft-card__title {
  flex: 1;
  min-width: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--color-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.draft-current-label {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--color-accent) 14%, transparent);
  color: var(--color-accent);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.3;
  white-space: nowrap;
}

.draft-card__time {
  flex-shrink: 0;
  font-size: 13px;
  color: var(--color-text-secondary);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.draft-card__preview {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  font-size: 13px;
  line-height: 1.55;
  color: var(--color-text-secondary);
}

.draft-card__actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.draft-action-btn {
  width: 32px;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  border: 1px solid var(--color-border-subtle);
  background: var(--color-surface);
  color: var(--color-text-secondary);
  transition:
    color 150ms ease,
    background-color 150ms ease,
    border-color 150ms ease;
}

.draft-action-btn--accent:hover {
  color: var(--color-accent);
  border-color: var(--color-accent);
  background: color-mix(in srgb, var(--color-accent) 10%, transparent);
}

.draft-action-btn--info:hover {
  color: var(--color-info);
  border-color: var(--color-info);
  background: color-mix(in srgb, var(--color-info) 10%, transparent);
}

.draft-action-btn--danger:hover {
  color: var(--color-danger);
  border-color: var(--color-danger);
  background: var(--color-danger-bg);
}

.draft-confirm-btn {
  min-height: 32px;
  padding: 0 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  border-radius: 8px;
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: 13px;
  font-weight: 550;
  white-space: nowrap;
  transition:
    color 150ms ease,
    background-color 150ms ease,
    border-color 150ms ease;
}

.draft-confirm-btn:hover {
  background: var(--color-surface-hover);
}

.draft-confirm-btn--danger {
  color: var(--color-danger);
  border-color: var(--color-danger);
  background: var(--color-danger-bg);
}

@media (max-width: 767px) {
  .draft-panel-command,
  .draft-action-btn {
    width: 44px;
    height: 44px;
    min-height: 44px;
  }

  .draft-confirm-btn {
    min-height: 44px;
    padding: 0 14px;
  }
}
</style>
