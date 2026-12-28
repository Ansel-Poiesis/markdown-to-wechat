<script setup lang="ts">
import { ref, watch } from 'vue'
import { useModalFocus } from '@/composables/useModalFocus'
import AppIcon from '@/components/ui/AppIcon.vue'

const props = defineProps<{
  open: boolean
  requiresApiKey: boolean
  hasSavedApiKey?: boolean
  articleCheckSummary?: string
}>()

const emit = defineEmits<{
  cancel: []
  confirm: [apiKey: string]
  clearApiKey: []
}>()

const apiKey = ref('')
const showKey = ref(false)
const dialog = ref<HTMLElement>()
useModalFocus(
  () => props.open,
  dialog,
  () => emit('cancel'),
)

watch(
  () => props.open,
  (open) => {
    if (!open) {
      showKey.value = false
      apiKey.value = ''
    }
  },
)

function confirm() {
  if (props.requiresApiKey && !apiKey.value.trim()) return
  emit('confirm', apiKey.value)
}
</script>

<template>
  <Teleport to="body">
    <Transition name="modal">
      <div v-if="open" class="modal-backdrop" @click.self="emit('cancel')">
        <section
          ref="dialog"
          tabindex="-1"
          class="modal ai-confirm-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ai-confirm-title"
        >
          <div class="flex items-center justify-between gap-4 px-5 pt-5 pb-4">
            <h2 id="ai-confirm-title" class="text-lg font-semibold tracking-tight leading-tight">
              确认辅助排版
            </h2>
            <button
              type="button"
              class="modal-icon-button"
              aria-label="关闭"
              @click="emit('cancel')"
            >
              <AppIcon name="x" :size="16" />
            </button>
          </div>

          <div class="px-5 pb-5 space-y-4">
            <p class="text-sm leading-6 text-text-secondary">
              当前全文将发送到 MiMo 进行格式整理。结果完整返回后才会替换正文，替换后可以随时撤销。
            </p>

            <div class="ai-check-tip" role="note">
              <AppIcon name="info" :size="16" class="ai-check-tip__icon" aria-hidden="true" />
              <div>
                <p class="text-[13px] leading-6 text-text">
                  排版完成后请核对文中的数字与链接地址，防止模型改动关键事实。
                </p>
                <p v-if="articleCheckSummary" class="text-[13px] leading-5 text-text-secondary mt-1">
                  {{ articleCheckSummary }}
                </p>
              </div>
            </div>

            <div v-if="hasSavedApiKey && !requiresApiKey" class="saved-key-bar">
              <span class="text-[13px] text-text-secondary">已暂存当前页面会话 API Key</span>
              <button
                type="button"
                class="clear-key-button"
                @click="emit('clearApiKey')"
              >
                清除暂存密钥
              </button>
            </div>

            <label v-if="requiresApiKey" class="block">
              <span class="block mb-2 text-[13px] font-semibold text-text-secondary"
                >MiMo API Key</span
              >
              <div class="flex gap-2">
                <input
                  v-model="apiKey"
                  :type="showKey ? 'text' : 'password'"
                  autocomplete="off"
                  spellcheck="false"
                  class="flex-1 min-w-0 h-9 px-3 rounded-md border border-border bg-editor text-sm text-text focus:outline-none focus:border-accent"
                  placeholder="仅保留在当前页面会话"
                  @keydown.enter="confirm"
                />
                <button
                  type="button"
                  class="modal-icon-button"
                  :aria-label="showKey ? '隐藏密钥' : '显示密钥'"
                  @click="showKey = !showKey"
                >
                  <AppIcon :name="showKey ? 'eyeOff' : 'eye'" :size="15" />
                </button>
              </div>
            </label>
          </div>

          <div class="flex justify-end gap-2.5 px-5 py-4 border-t border-border-subtle dark:border-border">
            <button
              type="button"
              class="h-9 px-4 rounded-md text-[13px] font-medium whitespace-nowrap border border-border bg-surface text-text hover:bg-surface-hover transition-colors"
              @click="emit('cancel')"
            >
              取消
            </button>
            <button
              type="button"
              class="h-9 px-4 rounded-md text-[13px] font-semibold whitespace-nowrap border border-accent bg-accent text-accent-contrast hover:bg-accent-hover hover:border-accent-hover transition-colors disabled:bg-surface-pressed disabled:text-text-secondary disabled:border-border disabled:cursor-not-allowed"
              :disabled="requiresApiKey && !apiKey.trim()"
              @click="confirm"
            >
              确认发送
            </button>
          </div>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.ai-confirm-modal {
  width: min(468px, calc(100vw - 32px));
}

.modal-icon-button {
  width: 36px;
  height: 36px;
  flex: 0 0 36px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  color: var(--color-text-secondary);
  background: var(--color-surface);
  transition:
    background-color 150ms ease,
    color 150ms ease,
    border-color 150ms ease;
}

.modal-icon-button:hover {
  color: var(--color-text);
  background: var(--color-surface-hover);
}

.ai-check-tip {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 11px 12px;
  border-radius: 8px;
  border: 1px solid var(--color-border);
  background: var(--color-bg);
}

.ai-check-tip__icon {
  flex-shrink: 0;
  margin-top: 3px;
  color: var(--color-accent);
}

.saved-key-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--color-border);
  background: var(--color-editor);
}

.clear-key-button {
  min-height: 32px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  color: var(--color-danger);
  font-size: 13px;
  font-weight: 550;
  white-space: nowrap;
  transition:
    background-color 150ms ease,
    border-color 150ms ease;
}

.clear-key-button:hover {
  background: var(--color-danger-bg);
  border-color: var(--color-danger);
}
</style>
