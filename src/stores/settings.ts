import { computed } from 'vue'
import { defineStore } from 'pinia'
import { useStorage } from '@vueuse/core'
import { MAGAZINE_DEFAULTS } from '@/config/themes'
import { isFontFamilyKey } from '@/config/typography'
import {
  STYLE_PRESETS,
  type StylePresetDefinition,
  type StylePresetKey,
} from '@/config/themePresets'
import type {
  BoldMode,
  FontFamilyKey,
  HeadingMode,
  QuoteMode,
  QuoteMode2,
  H1Mode,
  UnderlineMode,
  CoverVariant,
  SectionVariant,
  QuoteVariant,
  ListVariant,
  TableVariant,
  TocMode,
  EndMarkMode,
} from '@/types'

const PREVIEW_ZOOM_KEY = 'wechat-md-preview-zoom'
const FONT_FAMILY_KEY = 'wechat-md-font-family'
const FONT_SIZE_KEY = 'wechat-md-font-size'
const LINE_HEIGHT_KEY = 'wechat-md-line-height'
const CONTENT_WIDTH_KEY = 'wechat-md-content-width'
const PAGE_MARGIN_KEY = 'wechat-md-page-margin'
const PAGE_MARGIN_VERSION_KEY = 'wechat-md-page-margin-version'
const TEXT_COLOR_KEY = 'wechat-md-text-color'
const MUTED_COLOR_KEY = 'wechat-md-muted-color'
const BORDER_COLOR_KEY = 'wechat-md-border-color'
const BG_SOFT_COLOR_KEY = 'wechat-md-bg-soft-color'
const QUOTE_BG_COLOR_KEY = 'wechat-md-quote-bg-color'
const ACCENT_KEY = 'wechat-md-accent'
const TEXT_INDENT_KEY = 'wechat-md-text-indent'
const TEXT_JUSTIFY_KEY = 'wechat-md-text-justify'
const MAC_CODE_BLOCK_KEY = 'wechat-md-mac-code'
const CODE_LINE_NUMBERS_KEY = 'wechat-md-code-lines'
const H1_MODE_KEY = 'wechat-md-h1-mode'
const HEADING_MODE_KEY = 'wechat-md-heading-mode'
const H2_MODE_KEY = 'wechat-md-h2-mode'
const H3_MODE_KEY = 'wechat-md-h3-mode'
const H4_MODE_KEY = 'wechat-md-h4-mode'
const QUOTE_MODE_KEY = 'wechat-md-quote-mode'
const QUOTE_MODE2_KEY = 'wechat-md-quote-mode2'
const HEADING_COLOR_KEY = 'wechat-md-heading-color'
const H1_COLOR_KEY = 'wechat-md-h1-color'
const H2_COLOR_KEY = 'wechat-md-h2-color'
const H3_COLOR_KEY = 'wechat-md-h3-color'
const H4_COLOR_KEY = 'wechat-md-h4-color'
const HEADING_ACCENT_KEY = 'wechat-md-heading-accent'
const QUOTE_ACCENT_KEY = 'wechat-md-quote-accent'
const LETTER_SPACING_KEY = 'wechat-md-letter-spacing'
const PARAGRAPH_SPACING_KEY = 'wechat-md-para-spacing'
const BOLD_COLOR_KEY = 'wechat-md-bold-color'
const BOLD_MODE_KEY = 'wechat-md-bold-mode'
const UNDERLINE_COLOR_KEY = 'wechat-md-underline-color'
const UNDERLINE_MODE_KEY = 'wechat-md-underline-mode'
const CANVAS_COLOR_KEY = 'wechat-md-canvas-color'
const CUSTOM_COLOR_HISTORY_KEY = 'wechat-md-color-history'
const COLOR_PRESETS_KEY = 'wechat-md-color-presets'
const STYLE_PRESET_KEY = 'wechat-md-style-preset'
const COMPONENT_COVER_KEY = 'wechat-md-component-cover'
const COMPONENT_SECTION_KEY = 'wechat-md-component-section'
const COMPONENT_QUOTE_KEY = 'wechat-md-component-quote'
const COMPONENT_UNORDERED_LIST_KEY = 'wechat-md-component-unordered-list'
const COMPONENT_ORDERED_LIST_KEY = 'wechat-md-component-ordered-list'
const COMPONENT_TABLE_KEY = 'wechat-md-component-table'
const COMPONENT_TOC_KEY = 'wechat-md-component-toc'
const COMPONENT_END_MARK_KEY = 'wechat-md-component-end-mark'
const COMPONENT_END_MARK_TEXT_KEY = 'wechat-md-component-end-mark-text'

const VALID_PARAGRAPH_SPACINGS = [0.5, 1, 1.25, 1.5, 2, 2.5]
const VALID_TEXT_INDENTS = [0, 1, 2, 3, 4]
const VALID_LETTER_SPACINGS = ['', '0.6px', '0.8px', '1px', '1.2px', '2px', '4px']
const VALID_UNDERLINE_MODES: readonly UnderlineMode[] = [
  'solid',
  'dashed',
  'wavy',
  'double',
  'marker',
]
const VALID_BOLD_MODES: readonly BoldMode[] = ['default', 'color', 'marker', 'underline']
const VALID_H1_MODES: readonly H1Mode[] = [
  'underline',
  'center',
  'panel',
  'plain',
  'marker',
  'dash',
]
const VALID_HEADING_MODES: readonly HeadingMode[] = ['bar', 'chip', 'plain', 'marker', 'dash']
const VALID_QUOTE_MODES: readonly QuoteMode[] = ['bar', 'panel', 'soft', 'outline', 'note']
const VALID_QUOTE_MODE2S: readonly QuoteMode2[] = ['bar', 'panel', 'fade']
const VALID_STYLE_PRESETS: readonly StylePresetKey[] = STYLE_PRESETS.map((item) => item.key)
const VALID_COVER_VARIANTS: readonly (CoverVariant | '')[] = [
  '',
  'editorial',
  'cinnabar',
  'minimal',
  'index',
  'botanical',
  'paper',
  'soft',
  'ticket',
  'guide',
]
const VALID_SECTION_VARIANTS: readonly (SectionVariant | '')[] = [
  '',
  'numbered',
  'rule',
  'label',
  'marker',
  'stamp',
]
const VALID_QUOTE_VARIANTS: readonly (QuoteVariant | '')[] = [
  '',
  'pull',
  'panel',
  'bar',
  'note',
  'outline',
]
const VALID_LIST_VARIANTS: readonly (ListVariant | '')[] = ['', 'plain', 'cards', 'steps', 'ledger']
const VALID_TABLE_VARIANTS: readonly (TableVariant | '')[] = ['', 'grid', 'striped', 'ledger']
const VALID_TOC_MODES: readonly TocMode[] = ['theme', 'show', 'hide']
const VALID_END_MARK_MODES: readonly EndMarkMode[] = ['theme', 'show', 'hide']

export type ColorPresetKind = 'text' | 'accent' | 'background'

export const DEFAULT_COLOR_PRESETS: Record<ColorPresetKind, string[]> = {
  text: ['#18181b', '#27272a', '#334155', '#1f2937', '#3f3a33', '#20251f', '#24352b', '#0f172a'],
  accent: ['#789262', '#057748', '#20a162', '#9d2933', '#2563eb', '#0f766e', '#c2410c', '#b42318'],
  background: [
    '#ffffff',
    '#fafafa',
    '#fffbf0',
    '#f5f8ef',
    '#d6ecf0',
    '#fff7ed',
    '#f8f5f0',
    '#f5fbf8',
  ],
}

export { STYLE_PRESETS, type StylePresetDefinition, type StylePresetKey }

export const useSettingsStore = defineStore('settings', () => {
  const previewZoom = useStorage(PREVIEW_ZOOM_KEY, '1.25')

  // Typography — 暖色杂志默认值
  const fontFamilyKey = useStorage<FontFamilyKey>(FONT_FAMILY_KEY, MAGAZINE_DEFAULTS.fontFamilyKey)
  const fontSize = useStorage(FONT_SIZE_KEY, MAGAZINE_DEFAULTS.fontSize)
  const lineHeight = useStorage(LINE_HEIGHT_KEY, MAGAZINE_DEFAULTS.lineHeight)
  const contentWidth = useStorage(CONTENT_WIDTH_KEY, MAGAZINE_DEFAULTS.contentWidth)
  const pageMargin = useStorage(PAGE_MARGIN_KEY, MAGAZINE_DEFAULTS.pageMargin)
  const pageMarginVersion = useStorage(PAGE_MARGIN_VERSION_KEY, 0)

  // Colors
  const textColor = useStorage(TEXT_COLOR_KEY, MAGAZINE_DEFAULTS.textColor)
  const mutedColor = useStorage(MUTED_COLOR_KEY, MAGAZINE_DEFAULTS.mutedColor)
  const borderColor = useStorage(BORDER_COLOR_KEY, MAGAZINE_DEFAULTS.borderColor)
  const bgSoftColor = useStorage(BG_SOFT_COLOR_KEY, MAGAZINE_DEFAULTS.bgSoftColor)
  const quoteBgColor = useStorage(QUOTE_BG_COLOR_KEY, MAGAZINE_DEFAULTS.quoteBgColor)
  const accentColor = useStorage(ACCENT_KEY, MAGAZINE_DEFAULTS.accentColor)

  // Layout
  const textIndent = useStorage(TEXT_INDENT_KEY, MAGAZINE_DEFAULTS.textIndent)
  const textJustify = useStorage(TEXT_JUSTIFY_KEY, MAGAZINE_DEFAULTS.textJustify)

  // Code blocks
  const macCodeBlock = useStorage(MAC_CODE_BLOCK_KEY, MAGAZINE_DEFAULTS.macCodeBlock)
  const codeLineNumbers = useStorage(CODE_LINE_NUMBERS_KEY, MAGAZINE_DEFAULTS.codeLineNumbers)

  // Heading & quote styles — 杂志默认值
  const h1Mode = useStorage<H1Mode>(H1_MODE_KEY, MAGAZINE_DEFAULTS.h1Mode)
  const headingMode = useStorage<HeadingMode>(HEADING_MODE_KEY, MAGAZINE_DEFAULTS.headingMode)
  const h2Mode = useStorage<HeadingMode>(H2_MODE_KEY, MAGAZINE_DEFAULTS.h2Mode)
  const h3Mode = useStorage<HeadingMode>(H3_MODE_KEY, MAGAZINE_DEFAULTS.h3Mode)
  const h4Mode = useStorage<HeadingMode>(H4_MODE_KEY, MAGAZINE_DEFAULTS.h4Mode)
  const quoteMode = useStorage<QuoteMode>(QUOTE_MODE_KEY, MAGAZINE_DEFAULTS.quoteMode)
  const quoteMode2 = useStorage<QuoteMode2>(QUOTE_MODE2_KEY, MAGAZINE_DEFAULTS.quoteMode2)

  // 独立颜色覆盖
  const legacyHeadingColor = useStorage(HEADING_COLOR_KEY, '')
  const h1Color = useStorage(H1_COLOR_KEY, MAGAZINE_DEFAULTS.h1Color || legacyHeadingColor.value)
  const h2Color = useStorage(H2_COLOR_KEY, MAGAZINE_DEFAULTS.h2Color || legacyHeadingColor.value)
  const h3Color = useStorage(H3_COLOR_KEY, MAGAZINE_DEFAULTS.h3Color || legacyHeadingColor.value)
  const h4Color = useStorage(H4_COLOR_KEY, MAGAZINE_DEFAULTS.h4Color || legacyHeadingColor.value)
  const headingAccent = useStorage(HEADING_ACCENT_KEY, MAGAZINE_DEFAULTS.headingAccent)
  const quoteAccent = useStorage(QUOTE_ACCENT_KEY, MAGAZINE_DEFAULTS.quoteAccent)
  const boldColor = useStorage(BOLD_COLOR_KEY, MAGAZINE_DEFAULTS.boldColor)
  const boldMode = useStorage<BoldMode>(BOLD_MODE_KEY, MAGAZINE_DEFAULTS.boldMode)

  // 扩展排版
  const letterSpacing = useStorage(LETTER_SPACING_KEY, MAGAZINE_DEFAULTS.letterSpacing)
  const paragraphSpacing = useStorage(PARAGRAPH_SPACING_KEY, MAGAZINE_DEFAULTS.paragraphSpacing)
  const underlineColor = useStorage(UNDERLINE_COLOR_KEY, MAGAZINE_DEFAULTS.underlineColor)
  const underlineMode = useStorage<UnderlineMode>(
    UNDERLINE_MODE_KEY,
    MAGAZINE_DEFAULTS.underlineMode,
  )
  const canvasColor = useStorage(CANVAS_COLOR_KEY, MAGAZINE_DEFAULTS.canvasColor)
  const colorHistory = useStorage<string[]>(CUSTOM_COLOR_HISTORY_KEY, [], undefined, {
    serializer: {
      read(raw) {
        try {
          const history: unknown = JSON.parse(raw)
          return Array.isArray(history)
            ? history.map(normalizeHexColor).filter(Boolean).slice(0, 6)
            : []
        } catch {
          return []
        }
      },
      write: JSON.stringify,
    },
  })
  const activeStylePreset = useStorage<StylePresetKey | ''>(STYLE_PRESET_KEY, 'qiuhe')
  const componentCover = useStorage<CoverVariant | ''>(COMPONENT_COVER_KEY, '')
  const componentSection = useStorage<SectionVariant | ''>(COMPONENT_SECTION_KEY, '')
  const componentQuote = useStorage<QuoteVariant | ''>(COMPONENT_QUOTE_KEY, '')
  const componentUnorderedList = useStorage<ListVariant | ''>(COMPONENT_UNORDERED_LIST_KEY, '')
  const componentOrderedList = useStorage<ListVariant | ''>(COMPONENT_ORDERED_LIST_KEY, '')
  const componentTable = useStorage<TableVariant | ''>(COMPONENT_TABLE_KEY, '')
  const componentTocMode = useStorage<TocMode>(COMPONENT_TOC_KEY, 'theme')
  const componentEndMarkMode = useStorage<EndMarkMode>(COMPONENT_END_MARK_KEY, 'theme')
  const componentEndMarkText = useStorage(COMPONENT_END_MARK_TEXT_KEY, '')
  const colorPresets = useStorage<Record<ColorPresetKind, string[]>>(
    COLOR_PRESETS_KEY,
    DEFAULT_COLOR_PRESETS,
    undefined,
    {
      serializer: {
        read(raw) {
          try {
            const saved = JSON.parse(raw) as Partial<Record<ColorPresetKind, unknown>> | null
            return {
              text: normalizePresetList(saved?.text, DEFAULT_COLOR_PRESETS.text),
              accent: normalizePresetList(saved?.accent, DEFAULT_COLOR_PRESETS.accent),
              background: normalizePresetList(saved?.background, DEFAULT_COLOR_PRESETS.background),
            }
          } catch {
            return cloneDefaultColorPresets()
          }
        },
        write: JSON.stringify,
      },
    },
  )

  activeStylePreset.value = validOptionOrFallback(
    activeStylePreset.value,
    VALID_STYLE_PRESETS,
    'qiuhe',
  )
  underlineMode.value = validOptionOrFallback(
    underlineMode.value,
    VALID_UNDERLINE_MODES,
    MAGAZINE_DEFAULTS.underlineMode,
  )
  boldMode.value = validOptionOrFallback(
    boldMode.value,
    VALID_BOLD_MODES,
    MAGAZINE_DEFAULTS.boldMode,
  )
  h1Mode.value = validOptionOrFallback(h1Mode.value, VALID_H1_MODES, MAGAZINE_DEFAULTS.h1Mode)
  headingMode.value = validOptionOrFallback(
    headingMode.value,
    VALID_HEADING_MODES,
    MAGAZINE_DEFAULTS.headingMode,
  )
  h2Mode.value = validOptionOrFallback(h2Mode.value, VALID_HEADING_MODES, MAGAZINE_DEFAULTS.h2Mode)
  h3Mode.value = validOptionOrFallback(h3Mode.value, VALID_HEADING_MODES, MAGAZINE_DEFAULTS.h3Mode)
  h4Mode.value = validOptionOrFallback(h4Mode.value, VALID_HEADING_MODES, MAGAZINE_DEFAULTS.h4Mode)
  quoteMode.value = validOptionOrFallback(
    quoteMode.value,
    VALID_QUOTE_MODES,
    MAGAZINE_DEFAULTS.quoteMode,
  )
  quoteMode2.value = validOptionOrFallback(
    quoteMode2.value,
    VALID_QUOTE_MODE2S,
    MAGAZINE_DEFAULTS.quoteMode2,
  )
  componentCover.value = validOptionOrFallback(componentCover.value, VALID_COVER_VARIANTS, '')
  componentSection.value = validOptionOrFallback(componentSection.value, VALID_SECTION_VARIANTS, '')
  componentQuote.value = validOptionOrFallback(componentQuote.value, VALID_QUOTE_VARIANTS, '')
  componentUnorderedList.value = validOptionOrFallback(
    componentUnorderedList.value,
    VALID_LIST_VARIANTS,
    '',
  )
  componentOrderedList.value = validOptionOrFallback(
    componentOrderedList.value,
    VALID_LIST_VARIANTS,
    '',
  )
  componentTable.value = validOptionOrFallback(componentTable.value, VALID_TABLE_VARIANTS, '')
  componentTocMode.value = validOptionOrFallback(componentTocMode.value, VALID_TOC_MODES, 'theme')
  componentEndMarkMode.value = validOptionOrFallback(
    componentEndMarkMode.value,
    VALID_END_MARK_MODES,
    'theme',
  )
  if (typeof componentEndMarkText.value !== 'string') {
    componentEndMarkText.value = ''
  }

  // Older builds exposed a WebFont that cannot survive WeChat paste output.
  if (!isFontFamilyKey(fontFamilyKey.value)) {
    fontFamilyKey.value = MAGAZINE_DEFAULTS.fontFamilyKey
  }

  if (!Number.isFinite(fontSize.value) || fontSize.value < 10 || fontSize.value > 32)
    fontSize.value = MAGAZINE_DEFAULTS.fontSize
  if (!Number.isFinite(lineHeight.value) || lineHeight.value < 1 || lineHeight.value > 3) {
    lineHeight.value = MAGAZINE_DEFAULTS.lineHeight
  }
  if (pageMarginVersion.value < 2) {
    if (Number(pageMargin.value) === 24) pageMargin.value = MAGAZINE_DEFAULTS.pageMargin
    // Complete the legacy migration even when the initial margin did not need changing.
    // Later explicit values (including Agent requests for 24) must survive reload.
    pageMarginVersion.value = 2
  }
  if (!Number.isFinite(pageMargin.value) || pageMargin.value < 0 || pageMargin.value > 48) {
    pageMargin.value = MAGAZINE_DEFAULTS.pageMargin
  }
  if (!VALID_PARAGRAPH_SPACINGS.includes(Number(paragraphSpacing.value))) {
    paragraphSpacing.value = MAGAZINE_DEFAULTS.paragraphSpacing
  }
  if (!VALID_TEXT_INDENTS.includes(Number(textIndent.value))) {
    textIndent.value = MAGAZINE_DEFAULTS.textIndent
  }
  if (!VALID_LETTER_SPACINGS.includes(letterSpacing.value)) {
    letterSpacing.value = MAGAZINE_DEFAULTS.letterSpacing
  }
  textColor.value = validHexColorOrFallback(textColor.value, MAGAZINE_DEFAULTS.textColor)
  mutedColor.value = validHexColorOrFallback(mutedColor.value, MAGAZINE_DEFAULTS.mutedColor)
  borderColor.value = validHexColorOrFallback(borderColor.value, MAGAZINE_DEFAULTS.borderColor)
  bgSoftColor.value = validHexColorOrFallback(bgSoftColor.value, MAGAZINE_DEFAULTS.bgSoftColor)
  quoteBgColor.value = validHexColorOrFallback(quoteBgColor.value, MAGAZINE_DEFAULTS.quoteBgColor)
  accentColor.value = validHexColorOrFallback(accentColor.value, MAGAZINE_DEFAULTS.accentColor)
  h1Color.value = validHexColorOrFallback(h1Color.value, MAGAZINE_DEFAULTS.h1Color)
  h2Color.value = validHexColorOrFallback(h2Color.value, MAGAZINE_DEFAULTS.h2Color)
  h3Color.value = validHexColorOrFallback(h3Color.value, MAGAZINE_DEFAULTS.h3Color)
  h4Color.value = validHexColorOrFallback(h4Color.value, MAGAZINE_DEFAULTS.h4Color)
  headingAccent.value = validHexColorOrFallback(
    headingAccent.value,
    MAGAZINE_DEFAULTS.headingAccent,
  )
  quoteAccent.value = validHexColorOrFallback(quoteAccent.value, MAGAZINE_DEFAULTS.quoteAccent)
  boldColor.value = validHexColorOrFallback(boldColor.value, MAGAZINE_DEFAULTS.boldColor)
  underlineColor.value = validHexColorOrFallback(
    underlineColor.value,
    MAGAZINE_DEFAULTS.underlineColor,
  )
  canvasColor.value = validHexColorOrFallback(canvasColor.value, MAGAZINE_DEFAULTS.canvasColor)

  const previewZoomComputed = computed({
    get: () => previewZoom.value,
    set: (v) => {
      previewZoom.value = v
    },
  })

  const rememberColor = (color: string) => {
    const normalized = color.trim()
    if (!/^#[0-9a-fA-F]{6}$/.test(normalized)) return
    colorHistory.value = [
      normalized.toLowerCase(),
      ...colorHistory.value.filter((item) => item.toLowerCase() !== normalized.toLowerCase()),
    ].slice(0, 6)
  }

  const updateColorPreset = (kind: ColorPresetKind, index: number, color: string) => {
    const normalized = normalizeHexColor(color)
    if (!normalized) return
    const next = normalizePresetList(colorPresets.value[kind], DEFAULT_COLOR_PRESETS[kind])
    if (!next[index]) return
    next[index] = normalized
    colorPresets.value = {
      ...colorPresets.value,
      [kind]: next,
    }
  }

  const applyStylePreset = (key: StylePresetKey) => {
    const preset = STYLE_PRESETS.find((item) => item.key === key)
    if (!preset) return
    const previousPreset = STYLE_PRESETS.find((item) => item.key === activeStylePreset.value)
    const previousDefaultSize = previousPreset?.settings.fontSize ?? MAGAZINE_DEFAULTS.fontSize
    const next = preset.settings
    if (next.fontSize !== undefined) {
      fontSize.value = next.fontSize
    } else if (fontSize.value === previousDefaultSize) {
      fontSize.value = MAGAZINE_DEFAULTS.fontSize
    }
    fontFamilyKey.value = next.fontFamilyKey
    lineHeight.value = next.lineHeight
    pageMargin.value = next.pageMargin
    textColor.value = next.textColor
    mutedColor.value = next.mutedColor
    borderColor.value = next.borderColor
    bgSoftColor.value = next.bgSoftColor
    quoteBgColor.value = next.quoteBgColor
    accentColor.value = next.accentColor
    h1Mode.value = next.h1Mode
    h2Mode.value = next.h2Mode
    h3Mode.value = next.h3Mode
    h4Mode.value = next.h4Mode
    quoteMode.value = next.quoteMode
    quoteMode2.value = next.quoteMode2
    textIndent.value = next.textIndent
    textJustify.value = next.textJustify
    h1Color.value = next.h1Color
    h2Color.value = next.h2Color
    h3Color.value = next.h3Color
    h4Color.value = next.h4Color
    headingAccent.value = next.headingAccent
    quoteAccent.value = next.quoteAccent
    letterSpacing.value = next.letterSpacing
    paragraphSpacing.value = next.paragraphSpacing
    boldColor.value = next.boldColor
    boldMode.value = next.boldMode
    underlineColor.value = next.underlineColor
    underlineMode.value = next.underlineMode
    canvasColor.value = next.canvasColor
    activeStylePreset.value = key
    componentCover.value = ''
    componentSection.value = ''
    componentQuote.value = ''
    componentUnorderedList.value = ''
    componentOrderedList.value = ''
    componentTable.value = ''
    componentTocMode.value = 'theme'
    componentEndMarkMode.value = 'theme'
    componentEndMarkText.value = ''
  }

  const resetComponentOverrides = () => {
    componentCover.value = ''
    componentSection.value = ''
    componentQuote.value = ''
    componentUnorderedList.value = ''
    componentOrderedList.value = ''
    componentTable.value = ''
    componentTocMode.value = 'theme'
    componentEndMarkMode.value = 'theme'
    componentEndMarkText.value = ''
  }

  return {
    previewZoom: previewZoomComputed,
    rememberColor,
    updateColorPreset,
    applyStylePreset,
    resetComponentOverrides,
    fontFamilyKey,
    fontSize,
    lineHeight,
    contentWidth,
    pageMargin,
    textColor,
    mutedColor,
    borderColor,
    bgSoftColor,
    quoteBgColor,
    accentColor,
    textIndent,
    textJustify,
    macCodeBlock,
    codeLineNumbers,
    h1Mode,
    headingMode,
    h2Mode,
    h3Mode,
    h4Mode,
    quoteMode,
    quoteMode2,
    h1Color,
    h2Color,
    h3Color,
    h4Color,
    headingAccent,
    quoteAccent,
    boldColor,
    boldMode,
    letterSpacing,
    paragraphSpacing,
    underlineColor,
    underlineMode,
    canvasColor,
    colorHistory,
    colorPresets,
    activeStylePreset,
    componentCover,
    componentSection,
    componentQuote,
    componentUnorderedList,
    componentOrderedList,
    componentTable,
    componentTocMode,
    componentEndMarkMode,
    componentEndMarkText,
  }
})

function normalizeHexColor(color: unknown) {
  if (typeof color !== 'string') return ''
  const normalized = color.trim().toLowerCase()
  return /^#[0-9a-f]{6}$/.test(normalized) ? normalized : ''
}

function validHexColorOrFallback(value: unknown, fallback: string) {
  return normalizeHexColor(value) || fallback
}

function validOptionOrFallback<T extends string>(
  value: unknown,
  valid: readonly T[],
  fallback: T,
): T {
  return typeof value === 'string' && (valid as readonly string[]).includes(value)
    ? (value as T)
    : fallback
}

function cloneDefaultColorPresets(): Record<ColorPresetKind, string[]> {
  return {
    text: [...DEFAULT_COLOR_PRESETS.text],
    accent: [...DEFAULT_COLOR_PRESETS.accent],
    background: [...DEFAULT_COLOR_PRESETS.background],
  }
}

function normalizePresetList(value: unknown, fallback: string[]) {
  const source = Array.isArray(value) ? value : []
  return fallback.map((fallbackColor, index) => normalizeHexColor(source[index]) || fallbackColor)
}
