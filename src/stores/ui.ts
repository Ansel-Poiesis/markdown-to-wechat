import { ref } from 'vue'
import { defineStore } from 'pinia'
import { useStorage } from '@vueuse/core'
import type { ToastItem, ToastType } from '@/types'

export const useUiStore = defineStore('ui', () => {
  const colorMode = useStorage<'light' | 'dark'>('wechat-md-color-mode', 'light')
  if (colorMode.value !== 'light' && colorMode.value !== 'dark') {
    colorMode.value = 'light'
  }
  const toasts = ref<ToastItem[]>([])
  const activeModals = ref<Record<string, boolean>>({
    feedback: false,
    preflight: false,
  })

  let toastId = 0

  const showToast = (message: string, type: ToastType = 'success') => {
    const id = ++toastId
    toasts.value.push({ id, message, type })
    setTimeout(() => {
      toasts.value = toasts.value.filter((t) => t.id !== id)
    }, 3000)
  }

  const openModal = (name: string) => {
    activeModals.value[name] = true
    document.body.classList.add('modal-open')
  }

  const closeModal = (name: string) => {
    activeModals.value[name] = false
    const anyOpen = Object.values(activeModals.value).some(Boolean)
    if (!anyOpen) {
      document.body.classList.remove('modal-open')
    }
  }

  const toggleColorMode = () => {
    colorMode.value = colorMode.value === 'dark' ? 'light' : 'dark'
  }

  return {
    toasts,
    colorMode,
    activeModals,
    showToast,
    openModal,
    closeModal,
    toggleColorMode,
  }
})
