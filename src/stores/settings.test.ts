import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia'
import { nextTick } from 'vue'
import { getSSRHandler, setSSRHandler } from '@vueuse/core'
import { MAGAZINE_DEFAULTS } from '@/config/themes'
import { DEFAULT_COLOR_PRESETS, useSettingsStore } from '@/stores/settings'

describe('settings store', () => {
  let pinia: Pinia
  const originalStorageHandler = getSSRHandler('getDefaultStorage', () => undefined)

  beforeEach(() => {
    const data = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
    })
    // Exercise real VueUse serialization and watchers in Node, where defaultWindow is absent.
    setSSRHandler('getDefaultStorage', () => localStorage)
    pinia = createPinia()
    setActivePinia(pinia)
  })

  afterEach(() => {
    disposePinia(pinia)
    setSSRHandler('getDefaultStorage', originalStorageHandler)
    vi.unstubAllGlobals()
  })

  function reloadSettings() {
    disposePinia(pinia)
    pinia = createPinia()
    setActivePinia(pinia)
    return useSettingsStore()
  }

  it('reloads reading presets and preserves manual font size on older themes', async () => {
    const store = useSettingsStore()
    store.applyStylePreset('shuye')
    await nextTick()
    const restored = reloadSettings()
    expect(restored.activeStylePreset).toBe('shuye')
    expect(restored.fontSize).toBe(17)
    expect(restored.pageMargin).toBe(16)
    restored.applyStylePreset('duizhao')
    expect(restored.fontSize).toBe(16)
    expect(restored.fontFamilyKey).toBe('sans')
    restored.fontSize = 18
    restored.applyStylePreset('renwen')
    expect(restored.fontSize).toBe(18)
  })

  it.each(['null', '{}', '"legacy"', '17'])('recovers color settings stored as %s', async (raw) => {
    localStorage.setItem('wechat-md-color-presets', raw)
    localStorage.setItem('wechat-md-color-history', raw)
    const store = useSettingsStore()
    expect(store.colorPresets).toEqual(DEFAULT_COLOR_PRESETS)
    expect(store.colorHistory).toEqual([])
    store.updateColorPreset('accent', 0, '#abcdef')
    store.rememberColor('#ABCDEF')
    await nextTick()
    const reloaded = reloadSettings()
    expect(reloaded.colorPresets.accent[0]).toBe('#abcdef')
    expect(reloaded.colorHistory).toEqual(['#abcdef'])
  })

  it('retains valid color entries when neighboring entries have invalid shapes', () => {
    localStorage.setItem('wechat-md-color-presets', '{"text":["#AABBCC",42,null],"accent":{}}')
    localStorage.setItem('wechat-md-color-history', '[{},null,"#ABCDEF","old"]')
    const store = useSettingsStore()
    expect(store.colorPresets.text).toEqual(['#aabbcc', ...DEFAULT_COLOR_PRESETS.text.slice(1)])
    expect(store.colorPresets.accent).toEqual(DEFAULT_COLOR_PRESETS.accent)
    expect(store.colorHistory).toEqual(['#abcdef'])
    store.rememberColor('#abcdef')
    expect(store.colorHistory).toEqual(['#abcdef'])
  })

  it('rejects persisted color values that could escape generated style attributes', () => {
    localStorage.setItem('wechat-md-text-color', '"><img src=x onerror=alert(1)>')
    localStorage.setItem('wechat-md-accent', 'url(https://attacker.example/x)')

    const store = useSettingsStore()

    expect(store.textColor).toBe(MAGAZINE_DEFAULTS.textColor)
    expect(store.accentColor).toBe(MAGAZINE_DEFAULTS.accentColor)
  })

  it('rejects CSS declaration injection in underlineMode and normalizes invalid enums', () => {
    localStorage.setItem('wechat-md-underline-mode', 'solid;display:none;z-index:99999')
    localStorage.setItem('wechat-md-bold-mode', 'color;background:url(https://evil.test/x)')
    localStorage.setItem('wechat-md-h1-mode', 'invalid-h1')
    localStorage.setItem('wechat-md-h2-mode', 'invalid-h2')
    localStorage.setItem('wechat-md-h3-mode', 'invalid-h3')
    localStorage.setItem('wechat-md-h4-mode', 'invalid-h4')
    localStorage.setItem('wechat-md-heading-mode', 'invalid-heading')
    localStorage.setItem('wechat-md-quote-mode', 'invalid-quote')
    localStorage.setItem('wechat-md-quote-mode2', 'invalid-quote2')
    localStorage.setItem('wechat-md-style-preset', 'nonexistent-theme')
    localStorage.setItem('wechat-md-component-cover', 'evil-cover')
    localStorage.setItem('wechat-md-component-section', 'evil-section')
    localStorage.setItem('wechat-md-component-quote', 'evil-quote')
    localStorage.setItem('wechat-md-component-unordered-list', 'evil-ul')
    localStorage.setItem('wechat-md-component-ordered-list', 'evil-ol')
    localStorage.setItem('wechat-md-component-table', 'evil-table')
    localStorage.setItem('wechat-md-component-toc', 'evil-toc')
    localStorage.setItem('wechat-md-component-end-mark', 'evil-end')

    const store = useSettingsStore()

    expect(store.underlineMode).toBe(MAGAZINE_DEFAULTS.underlineMode)
    expect(store.boldMode).toBe(MAGAZINE_DEFAULTS.boldMode)
    expect(store.h1Mode).toBe(MAGAZINE_DEFAULTS.h1Mode)
    expect(store.h2Mode).toBe(MAGAZINE_DEFAULTS.h2Mode)
    expect(store.h3Mode).toBe(MAGAZINE_DEFAULTS.h3Mode)
    expect(store.h4Mode).toBe(MAGAZINE_DEFAULTS.h4Mode)
    expect(store.headingMode).toBe(MAGAZINE_DEFAULTS.headingMode)
    expect(store.quoteMode).toBe(MAGAZINE_DEFAULTS.quoteMode)
    expect(store.quoteMode2).toBe(MAGAZINE_DEFAULTS.quoteMode2)
    expect(store.activeStylePreset).toBe('qiuhe')
    expect(store.componentCover).toBe('')
    expect(store.componentSection).toBe('')
    expect(store.componentQuote).toBe('')
    expect(store.componentUnorderedList).toBe('')
    expect(store.componentOrderedList).toBe('')
    expect(store.componentTable).toBe('')
    expect(store.componentTocMode).toBe('theme')
    expect(store.componentEndMarkMode).toBe('theme')
  })

  it.each(['{corrupted-json', '[#123', '{"text": [', 'undefined'])(
    'recovers silently when colorHistory or colorPresets contains malformed JSON %s',
    (malformed) => {
      localStorage.setItem('wechat-md-color-history', malformed)
      localStorage.setItem('wechat-md-color-presets', malformed)

      expect(() => useSettingsStore()).not.toThrow()
      const store = useSettingsStore()
      expect(store.colorHistory).toEqual([])
      expect(store.colorPresets).toEqual(DEFAULT_COLOR_PRESETS)
    },
  )

  it('completes the migration on a fresh install before a later Agent margin of 24', async () => {
    const store = useSettingsStore()
    await nextTick()
    expect(localStorage.getItem('wechat-md-page-margin-version')).toBe('2')

    store.pageMargin = 24
    await nextTick()
    expect(localStorage.getItem('wechat-md-page-margin')).toBe('24')
    expect(reloadSettings().pageMargin).toBe(24)
  })

  it('migrates legacy margin 24 once, then preserves an explicitly selected 24', async () => {
    localStorage.setItem('wechat-md-page-margin-version', '1')
    localStorage.setItem('wechat-md-page-margin', '24')
    const store = useSettingsStore()
    expect(store.pageMargin).toBe(MAGAZINE_DEFAULTS.pageMargin)
    await nextTick()
    expect(localStorage.getItem('wechat-md-page-margin-version')).toBe('2')

    store.pageMargin = 24
    await nextTick()
    expect(reloadSettings().pageMargin).toBe(24)
  })

  it.each([
    { fontSize: 17, lineHeight: 1.23, pageMargin: 19 },
    { fontSize: 10, lineHeight: 1, pageMargin: 0 },
    { fontSize: 32, lineHeight: 3, pageMargin: 48 },
    { fontSize: 16.5, lineHeight: 2.125, pageMargin: 24 },
  ])('preserves in-range Agent typography through real storage reload: %o', async (options) => {
    const store = useSettingsStore()
    await nextTick()
    Object.assign(store, options)
    await nextTick()
    const reloaded = reloadSettings()
    expect({
      fontSize: reloaded.fontSize,
      lineHeight: reloaded.lineHeight,
      pageMargin: reloaded.pageMargin,
    }).toEqual(options)
  })
})
