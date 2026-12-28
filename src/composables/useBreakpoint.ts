import { onMounted, onUnmounted, ref } from 'vue'

export const MOBILE_BREAKPOINT = 768
export const DESKTOP_THREE_COL_BREAKPOINT = 1180

export function useBreakpoint() {
  // < 768px: tabbed mobile workspace;
  // 768px–1179px: compact desktop dual-column (editor + preview) with slide-out settings drawer;
  // >= 1180px: full 3-column desktop workbench.
  const width = typeof window !== 'undefined' ? window.innerWidth : DESKTOP_THREE_COL_BREAKPOINT
  const isMobile = ref(width < MOBILE_BREAKPOINT)
  const isCompactDesktop = ref(width >= MOBILE_BREAKPOINT && width < DESKTOP_THREE_COL_BREAKPOINT)

  function update() {
    const w = window.innerWidth
    isMobile.value = w < MOBILE_BREAKPOINT
    isCompactDesktop.value = w >= MOBILE_BREAKPOINT && w < DESKTOP_THREE_COL_BREAKPOINT
  }

  onMounted(() => {
    update()
    window.addEventListener('resize', update)
  })

  onUnmounted(() => {
    window.removeEventListener('resize', update)
  })

  return { isMobile, isCompactDesktop }
}
