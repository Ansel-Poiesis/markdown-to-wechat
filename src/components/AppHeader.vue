<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useUiStore } from '@/stores/ui'
import AppIcon from '@/components/ui/AppIcon.vue'
import type { MarkdownStats } from '@/types'

defineProps<{
  stats: MarkdownStats
  renderError?: string
  agentControlOpen?: boolean
  showSettingsToggle?: boolean
  settingsOpen?: boolean
}>()

const emit = defineEmits<{
  copyHtml: []
  exportHtml: []
  exportMarkdown: []
  feedback: []
  'agent-control': []
  toggleSettings: []
}>()

const ui = useUiStore()
const moreActions = ref<HTMLDetailsElement>()
const exportMenu = ref<HTMLDetailsElement>()

function closeMenu(menu: HTMLDetailsElement | undefined, restoreFocus = false) {
  if (!menu) return
  menu.open = false
  if (restoreFocus) menu.querySelector('summary')?.focus()
}

function handleDocumentClick(event: MouseEvent) {
  const target = event.target as Node | null
  if (exportMenu.value?.open && target && !exportMenu.value.contains(target)) {
    exportMenu.value.open = false
  }
  if (moreActions.value?.open && target && !moreActions.value.contains(target)) {
    moreActions.value.open = false
  }
}

onMounted(() => {
  document.addEventListener('click', handleDocumentClick)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', handleDocumentClick)
})
</script>

<template>
  <header class="app-header">
    <div class="app-header__inner">
      <div class="app-header__brand">
        <span class="app-header__mark" aria-hidden="true"
          ><AppIcon name="fileText" :size="20"
        /></span>
        <div class="app-header__identity">
          <h1 class="app-header__title">
            Markdown<span class="app-header__full-name"> 渲染器</span>
          </h1>
        </div>
      </div>

      <div class="app-header__stats">
        <span class="flex items-center gap-1.5 tabular-nums" title="全文字数">
          <strong class="text-text font-bold text-sm">{{ stats.wordCount }}</strong>
          <span>字</span>
        </span>
        <span class="w-px h-3.5 bg-border mx-2" aria-hidden="true" />
        <span class="flex items-center gap-1.5 tabular-nums" title="预计阅读时长">
          <strong class="text-text font-bold text-sm">{{ stats.readingMinutes }}</strong>
          <span>分钟</span>
        </span>
        <span class="w-px h-3.5 bg-border mx-2" aria-hidden="true" />
        <span class="flex items-center gap-1.5 tabular-nums" title="标题数量">
          <strong class="text-text font-bold text-sm">{{ stats.headings }}</strong>
          <span>标题</span>
        </span>
        <span class="w-px h-3.5 bg-border mx-2" aria-hidden="true" />
        <span class="flex items-center gap-1.5 tabular-nums" title="图片数量">
          <strong class="text-text font-bold text-sm">{{ stats.images }}</strong>
          <span>图片</span>
        </span>
      </div>

      <div class="app-header__actions">
        <button
          v-if="showSettingsToggle"
          type="button"
          class="header-secondary-button"
          :class="{ 'header-secondary-button--active': settingsOpen }"
          title="排版设置"
          aria-label="排版设置"
          aria-haspopup="dialog"
          :aria-expanded="Boolean(settingsOpen)"
          @click="emit('toggleSettings')"
        >
          <AppIcon name="settings" :size="15" />
          <span>设置</span>
        </button>

        <button
          type="button"
          class="header-agent-button"
          title="Agent 控制台"
          aria-label="Agent 控制台"
          aria-haspopup="dialog"
          :aria-expanded="Boolean(agentControlOpen)"
          @click="emit('agent-control')"
        >
          <AppIcon name="agent" :size="17" />
          <span class="header-agent-button__label">Agent</span>
        </button>
        <button
          type="button"
          class="header-icon-button header-desktop-action"
          title="提交反馈"
          aria-label="提交反馈"
          @click="emit('feedback')"
        >
          <AppIcon name="messageSquare" :size="16" />
        </button>
        <button
          type="button"
          class="header-icon-button header-desktop-action"
          :title="ui.colorMode === 'dark' ? '切换到日间模式' : '切换到夜间模式'"
          :aria-label="ui.colorMode === 'dark' ? '切换到日间模式' : '切换到夜间模式'"
          @click="ui.toggleColorMode()"
        >
          <AppIcon :name="ui.colorMode === 'dark' ? 'sun' : 'moon'" :size="16" />
        </button>

        <details
          ref="exportMenu"
          class="header-export-menu header-desktop-action"
          @keydown.esc.prevent="closeMenu(exportMenu, true)"
        >
          <summary class="header-secondary-button header-export-menu__trigger" aria-label="导出文章" title="导出文章">
            <AppIcon name="download" :size="15" />
            <span>导出</span>
            <AppIcon name="chevronDown" :size="14" />
          </summary>
          <div class="header-dropdown-panel" @click.capture="closeMenu(exportMenu, true)">
            <button
              type="button"
              class="header-dropdown-item"
              :disabled="Boolean(renderError)"
              :title="renderError || '导出 HTML'"
              @click="emit('exportHtml')"
            >
              <AppIcon name="download" :size="15" />导出 HTML
            </button>
            <button
              type="button"
              class="header-dropdown-item"
              title="导出 Markdown 原稿"
              @click="emit('exportMarkdown')"
            >
              <AppIcon name="fileText" :size="15" />导出 Markdown (.md)
            </button>
          </div>
        </details>

        <details
          ref="moreActions"
          class="header-more-actions"
          @keydown.esc.prevent="closeMenu(moreActions, true)"
        >
          <summary class="header-more-actions__trigger" aria-label="更多操作" title="更多操作">
            <AppIcon name="chevronDown" :size="16" />
            <span>更多</span>
          </summary>
          <div class="header-dropdown-panel" @click.capture="closeMenu(moreActions, true)">
            <button type="button" class="header-dropdown-item" @click="emit('feedback')">
              <AppIcon name="messageSquare" :size="16" />提交反馈
            </button>
            <button type="button" class="header-dropdown-item" @click="ui.toggleColorMode()">
              <AppIcon :name="ui.colorMode === 'dark' ? 'sun' : 'moon'" :size="16" />
              {{ ui.colorMode === 'dark' ? '切换到日间模式' : '切换到夜间模式' }}
            </button>
            <button
              type="button"
              class="header-dropdown-item"
              :disabled="Boolean(renderError)"
              :title="renderError || '导出 HTML'"
              @click="emit('exportHtml')"
            >
              <AppIcon name="download" :size="16" />导出 HTML
            </button>
            <button
              type="button"
              class="header-dropdown-item"
              title="导出 Markdown 原稿"
              @click="emit('exportMarkdown')"
            >
              <AppIcon name="fileText" :size="16" />导出 Markdown (.md)
            </button>
          </div>
        </details>

        <button
          type="button"
          class="header-primary-button"
          :title="renderError || '复制到公众号'"
          aria-label="复制到公众号"
          :disabled="Boolean(renderError)"
          @click="emit('copyHtml')"
        >
          <AppIcon name="copy" :size="15" />
          <span class="header-primary-button__label">复制到公众号</span>
        </button>
      </div>
    </div>
  </header>
</template>

<style scoped>
.app-header {
  position: sticky;
  top: 0;
  z-index: 40;
  width: 100%;
  max-width: 100vw;
  height: 64px;
  background: var(--color-bg);
}

.app-header__inner {
  width: 100%;
  max-width: min(1760px, 100vw);
  height: 100%;
  margin: 0 auto;
  padding: 0 22px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 24px;
}

.app-header__brand {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 12px;
}

.app-header__mark {
  width: 36px;
  height: 36px;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  border-radius: 10px;
  color: var(--color-accent);
  box-shadow: var(--shadow-inset);
}

.app-header__identity {
  min-width: 0;
}

.app-header__title {
  margin: 0;
  color: var(--color-text);
  font-size: 17px;
  line-height: 1.2;
  font-weight: 650;
  letter-spacing: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.app-header__stats {
  display: flex;
  align-items: center;
  gap: 4px;
  justify-self: center;
  color: var(--color-text-secondary);
  padding: 8px 0;
  font-size: 13px;
}

.app-header__actions {
  min-width: 0;
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 8px;
}

.header-icon-button,
.header-secondary-button,
.header-primary-button,
.header-agent-button {
  height: 36px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 13px;
  line-height: 1;
  flex-shrink: 0;
  white-space: nowrap;
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease,
    box-shadow 0.15s ease;
}

.header-icon-button {
  width: 36px;
  color: var(--color-text-secondary);
  background: transparent;
  border: 1px solid transparent;
}

.header-secondary-button {
  min-width: 36px;
  padding: 0 12px;
  color: var(--color-text);
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  box-shadow: var(--shadow-control);
  font-weight: 550;
  list-style: none;
  cursor: pointer;
}

.header-secondary-button--active,
.header-export-menu[open] > .header-export-menu__trigger {
  color: var(--color-accent);
  border-color: var(--color-accent);
  background: var(--color-surface-pressed);
  box-shadow: var(--shadow-inset-soft);
}

.header-export-menu__trigger::-webkit-details-marker {
  display: none;
}

.header-primary-button {
  min-width: 40px;
  padding: 0 15px;
  color: var(--color-accent-contrast);
  background: var(--color-accent);
  border: 1px solid var(--color-accent);
  box-shadow: 3px 3px 7px var(--neo-dark);
  font-weight: 600;
}

.header-agent-button {
  min-width: 36px;
  padding: 0 12px;
  color: var(--color-accent);
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  box-shadow: var(--shadow-control);
  font-weight: 600;
}

.header-agent-button:hover,
.header-agent-button[aria-expanded='true'] {
  background: var(--color-surface-pressed);
  border-color: var(--color-accent);
  box-shadow: var(--shadow-inset);
}

.header-icon-button:hover,
.header-secondary-button:hover {
  color: var(--color-text);
  background: var(--color-surface-hover);
  border-color: var(--color-text-secondary);
}

.header-secondary-button:disabled,
.header-primary-button:disabled {
  background: var(--color-surface-pressed);
  color: var(--color-text-secondary);
  border-color: var(--color-border-subtle);
  cursor: not-allowed;
  box-shadow: none;
}

.header-primary-button:hover:not(:disabled) {
  background: var(--color-accent-hover);
  border-color: var(--color-accent-hover);
}

.header-icon-button:focus,
.header-secondary-button:focus,
.header-primary-button:focus,
.header-agent-button:focus {
  outline: none;
}

.header-icon-button:focus-visible,
.header-secondary-button:focus-visible,
.header-primary-button:focus-visible,
.header-agent-button:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}

.header-export-menu {
  position: relative;
}

.header-more-actions {
  display: none;
  position: relative;
}

.header-more-actions__trigger {
  min-width: 44px;
  height: 44px;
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
  list-style: none;
  cursor: pointer;
}

.header-more-actions__trigger::-webkit-details-marker {
  display: none;
}

.header-more-actions[open] > summary {
  color: var(--color-accent);
  border-color: var(--color-accent);
  background: var(--color-surface-pressed);
  box-shadow: var(--shadow-inset-soft);
}

.header-more-actions__trigger:focus-visible,
.header-dropdown-item:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}

.header-dropdown-panel {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 60;
  min-width: 196px;
  padding: 6px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-surface);
  box-shadow: var(--shadow-lg);
}

.header-dropdown-item {
  width: 100%;
  min-height: 40px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  color: var(--color-text);
  font-size: 13px;
  font-weight: 500;
  text-align: left;
  white-space: nowrap;
  transition: background-color 150ms ease;
}

.header-dropdown-item:hover:not(:disabled) {
  background: var(--color-surface-hover);
}

.header-dropdown-item:disabled {
  color: var(--color-text-secondary);
  opacity: 0.6;
  cursor: not-allowed;
}

@media (max-width: 1179px) {
  .app-header__stats {
    display: none;
  }

  .app-header__inner {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 10px;
    padding: 0 12px;
  }

  .app-header__title {
    font-size: 16px;
  }

  .app-header__actions {
    gap: 6px;
  }

  .header-secondary-button,
  .header-primary-button,
  .header-agent-button {
    padding: 0 10px;
  }
}

@media (max-width: 767px) {
  .app-header__inner {
    padding: 0 12px;
    gap: 8px;
  }
  .app-header__brand {
    gap: 8px;
  }
  .app-header__full-name,
  .header-agent-button__label,
  .header-primary-button__label {
    display: none;
  }
  .app-header__title {
    font-size: 15px;
  }
  .app-header__actions {
    gap: 6px;
  }
  .header-agent-button,
  .header-primary-button {
    width: 44px;
    min-width: 44px;
    height: 44px;
    padding: 0;
  }
  .header-desktop-action {
    display: none;
  }
  .header-more-actions {
    display: block;
  }
  .header-dropdown-item {
    min-height: 44px;
  }
}

@media (max-width: 359px) {
  .app-header__mark {
    display: none;
  }
  .app-header__inner {
    padding: 0 10px;
  }
}
</style>
