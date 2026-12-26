<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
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

onMounted(draftStore.loadDrafts)

defineExpose({ saveCurrentAsDraft, createDraft })
</script>

<template>
  <div class="flex flex-col gap-3">
    <p
      v-if="draftStore.persistenceError"
      role="alert"
      class="text-[12px] leading-relaxed text-danger"
    >
      {{ draftStore.persistenceError }}
    </p>
    <div class="flex items-center justify-between gap-2 mb-1">
      <h3 class="draft-panel-title">
        本地草稿
        <span role="status">{{ visibleDrafts.length }}</span>
      </h3>
      <div class="flex gap-1">
        <button
          type="button"
          title="保存当前为新草稿"
          aria-label="保存当前为新草稿"
          class="neu-icon-button draft-panel-command"
          @click="saveCurrentAsDraft"
        >
          <AppIcon name="save" :size="14" />
        </button>
        <button
          type="button"
          title="新建空白草稿"
          aria-label="新建空白草稿"
          class="neu-icon-button draft-panel-command"
          @click="createDraft"
        >
          <AppIcon name="plus" :size="14" />
        </button>
      </div>
    </div>

    <div
      v-if="!draftStore.sortedDrafts.length"
      class="text-center py-6 text-text-tertiary text-[12px]"
    >
      <AppIcon name="fileText" :size="24" class="opacity-30 mb-2" />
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
      <div
        v-for="draft in visibleDrafts"
        :key="draft.id"
        class="draft-card group"
        :class="draftStore.activeDraftId === draft.id ? 'draft-card--active' : ''"
        @click="loadDraft(draft.id)"
      >
        <div class="flex items-center gap-2 mb-1">
          <template v-if="editing?.id === draft.id">
            <input
              v-model="editName"
              aria-label="草稿名称"
              class="flex-1 min-w-0 h-6 px-2 text-[13px] rounded border border-accent bg-surface text-text focus:outline-none"
              @click.stop
              @keydown.enter.stop="confirmRename"
              @keydown.escape.stop="editing = null"
              @blur="confirmRename"
            />
          </template>
          <template v-else>
            <button
              type="button"
              class="flex-1 min-w-0 text-left text-[13px] font-medium text-text truncate"
              :aria-label="`打开草稿：${draft.name}`"
              :aria-pressed="draftStore.activeDraftId === draft.id"
              @click.stop="loadDraft(draft.id)"
            >
              {{ draft.name }}
            </button>
          </template>
          <span v-if="draftStore.activeDraftId === draft.id" class="draft-current-label">
            当前
          </span>
          <span class="text-[11px] text-text-tertiary shrink-0">{{
            formatDate(draft.updatedAt)
          }}</span>
        </div>
        <p class="text-[12px] text-text-secondary leading-relaxed line-clamp-2">
          {{ getPreview(draft) }}
        </p>
        <div class="draft-card__actions">
          <button
            type="button"
            title="保存当前内容到此草稿"
            class="w-6 h-6 flex items-center justify-center rounded text-text-tertiary hover:text-accent hover:bg-accent/10 transition-all"
            @click.stop="saveToDraft(draft.id)"
          >
            <AppIcon name="save" :size="12" />
          </button>
          <button
            type="button"
            title="重命名"
            class="w-6 h-6 flex items-center justify-center rounded text-text-tertiary hover:text-info hover:bg-info/10 transition-all"
            @click.stop="renameDraft(draft)"
          >
            <AppIcon name="pencil" :size="12" />
          </button>
          <button
            v-if="confirming?.id !== draft.id"
            type="button"
            title="删除"
            class="w-6 h-6 flex items-center justify-center rounded text-text-tertiary hover:text-danger hover:bg-danger/10 transition-all"
            @click.stop="confirming = draft"
          >
            <AppIcon name="trash" :size="12" />
          </button>
          <button
            v-else
            type="button"
            title="确认删除"
            class="w-6 h-6 flex items-center justify-center rounded text-danger bg-danger/10 transition-all"
            @click.stop="deleteDraft()"
          >
            <AppIcon name="check" :size="12" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.draft-panel-title {
  margin: 0;
  color: var(--color-text);
  font-size: 1rem;
  font-weight: 600;
}

.draft-panel-title span {
  margin-inline-start: 4px;
  color: var(--color-text-secondary);
  font-variant-numeric: tabular-nums;
}

.draft-search {
  width: 100%;
  padding: 9px 12px;
  color: var(--color-text);
  background: var(--color-surface-pressed);
  box-shadow: var(--shadow-inset);
  border-radius: 10px;
  font-size: 1rem;
}

.draft-search:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}

.draft-no-match {
  margin-top: 18px;
  text-align: center;
  color: var(--color-text-secondary);
}

.draft-no-match button {
  margin-top: 12px;
  padding: 8px 12px;
  border-radius: 10px;
  background: var(--color-surface);
  color: var(--color-accent);
  box-shadow: var(--shadow-control);
}

.draft-panel-command {
  width: 30px;
  min-height: 30px;
  border-radius: 9px;
}

.draft-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 3px;
}

.draft-current-label {
  flex-shrink: 0;
  color: var(--color-accent);
  font-size: 10px;
  font-weight: 600;
}

.draft-card {
  position: relative;
  display: flex;
  flex-direction: column;
  padding: 13px;
  border: 1px solid transparent;
  border-radius: 13px;
  background: transparent;
  cursor: pointer;
  transition:
    border-color 0.16s ease,
    background 0.16s ease;
}

.draft-card:hover,
.draft-card:focus-within {
  background: var(--color-surface);
  box-shadow: var(--shadow-control);
}

.draft-card--active {
  border-color: color-mix(in srgb, var(--color-accent) 16%, transparent);
  background: var(--color-surface-pressed);
  box-shadow: var(--shadow-inset);
}

.draft-card--active:hover,
.draft-card--active:focus-within {
  background: var(--color-surface-pressed);
  box-shadow: var(--shadow-inset);
}

.draft-card__actions {
  margin-top: 10px;
  display: flex;
  align-items: center;
  gap: 4px;
  opacity: 0.65;
  transition: opacity 0.16s ease;
}

.draft-card:hover .draft-card__actions,
.draft-card:focus-within .draft-card__actions,
.draft-card--active .draft-card__actions {
  opacity: 1;
}

@media (hover: none) {
  .draft-card__actions {
    opacity: 1;
  }
}
</style>
