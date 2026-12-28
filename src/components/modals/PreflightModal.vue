<script setup lang="ts">
import { computed, ref } from 'vue'
import { useUiStore } from '@/stores/ui'
import { useModalFocus } from '@/composables/useModalFocus'
import AppIcon from '@/components/ui/AppIcon.vue'
import type { WarningItem, PreflightCounts } from '@/types'

const props = defineProps<{
  warnings: WarningItem[]
  counts: PreflightCounts
  confirmCopy: () => Promise<boolean>
  renderError?: string
}>()

const ui = useUiStore()

const isOpen = computed(() => ui.activeModals.preflight)
const dialog = ref<HTMLElement>()
useModalFocus(() => Boolean(isOpen.value), dialog, close)

function warningIcon(level: WarningItem['level']) {
  if (level === 'danger') return 'alertCircle'
  if (level === 'warn') return 'warning'
  if (level === 'ok') return 'checkCircle'
  return 'info'
}

function close() {
  ui.closeModal('preflight')
}

async function copyAndClose() {
  if (props.renderError) return
  if (await props.confirmCopy()) close()
}
</script>

<template>
  <Teleport to="body">
    <Transition name="modal">
      <div v-if="isOpen" class="modal-backdrop" @click.self="close">
        <section
          ref="dialog"
          tabindex="-1"
          class="modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="preflight-title"
        >
          <div class="flex items-center justify-between gap-4 shrink-0 px-5 pt-5 pb-4">
            <h2 id="preflight-title" class="text-lg font-semibold tracking-tight leading-tight">
              复制前预检
            </h2>
            <button
              type="button"
              class="w-9 h-9 flex items-center justify-center rounded-md text-text-secondary hover:text-text hover:bg-surface-hover border border-border bg-surface transition-colors"
              aria-label="关闭"
              @click="close"
            >
              <AppIcon name="x" :size="16" />
            </button>
          </div>
          <div class="grid grid-cols-3 gap-3 px-5 pb-4">
            <div class="p-3.5 rounded-md bg-bg text-center">
              <strong
                class="block text-2xl font-semibold tabular-nums tracking-tight leading-tight"
                >{{ counts.danger }}</strong
              >
              <span class="block mt-1 text-[13px] font-medium text-text-secondary">严重</span>
            </div>
            <div class="p-3.5 rounded-md bg-bg text-center">
              <strong
                class="block text-2xl font-semibold tabular-nums tracking-tight leading-tight"
                >{{ counts.warn }}</strong
              >
              <span class="block mt-1 text-[13px] font-medium text-text-secondary">提醒</span>
            </div>
            <div class="p-3.5 rounded-md bg-bg text-center">
              <strong
                class="block text-2xl font-semibold tabular-nums tracking-tight leading-tight"
                >{{ counts.info }}</strong
              >
              <span class="block mt-1 text-[13px] font-medium text-text-secondary">信息</span>
            </div>
          </div>
          <div class="modal-scroll-body flex flex-col gap-2.5 px-5 pb-4 overflow-y-auto">
            <div v-for="(w, i) in warnings" :key="i" class="warning" :class="w.level">
              <AppIcon
                :name="warningIcon(w.level)"
                :size="16"
                class="warning__icon"
                aria-hidden="true"
              />
              <span>{{ w.text }}</span>
            </div>
            <div v-if="!warnings.length" class="empty-state">
              <p>预检通过，当前内容没有明显的公众号兼容性风险</p>
            </div>
          </div>
          <div
            class="flex justify-end gap-2.5 shrink-0 px-5 pt-4 pb-5 border-t border-border-subtle dark:border-border"
          >
            <button
              type="button"
              class="h-9 px-4 rounded-md text-[13px] font-medium whitespace-nowrap bg-surface text-text border border-border hover:bg-surface-hover transition-colors"
              @click="close"
            >
              取消
            </button>
            <button
              type="button"
              class="h-9 px-4 rounded-md text-[13px] font-semibold whitespace-nowrap bg-accent text-accent-contrast border border-accent hover:bg-accent-hover hover:border-accent-hover transition-colors inline-flex items-center justify-center gap-2 disabled:bg-surface-pressed disabled:text-text-secondary disabled:border-border disabled:cursor-not-allowed"
              :disabled="Boolean(renderError)"
              @click="copyAndClose"
            >
              {{ renderError ? '复制已暂停' : counts.danger ? '仍然复制' : '继续复制' }}
            </button>
          </div>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>
