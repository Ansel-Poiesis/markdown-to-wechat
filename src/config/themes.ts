import type { Theme, CodeTheme } from '@/types'

// 文章设计共享的排版基础；具体节奏由 STYLE_PRESETS 与 designThemes 定义。
const MAGAZINE_THEME: Theme = {
  name: '暖色杂志',
  description: '温和有层次，适合叙事和访谈。',
  base: {
    fontFamily:
      "'Songti SC', 'Noto Serif SC', 'Source Han Serif SC', 'Noto Serif CJK SC', 'STSong', 'STZhongsong', 'PingFang SC', 'Microsoft YaHei', serif",
    color: '#332b24',
    accent: '#a64824',
    muted: '#706052',
    border: '#ead8c7',
    bgSoft: '#fff6ee',
    quoteBg: '#fff3e9',
    h1Mode: 'plain',
    headingMode: 'plain',
    h2Mode: 'plain',
    h3Mode: 'plain',
    h4Mode: 'plain',
    quoteMode: 'soft',
    quoteMode2: 'fade',
  },
}

export const themes: Record<string, Theme> = {
  magazine: MAGAZINE_THEME,
}

export const codeThemes: Record<string, CodeTheme> = {
  light: {
    name: '浅色',
    background: '#f6f8fa',
    color: '#1f2328',
    border: '#d0d7de',
    keyword: '#6f42c1',
    string: '#0d7a56',
    comment: '#59636e',
    number: '#cf222e',
  },
  dark: {
    name: '深色',
    background: '#1e1e2e',
    color: '#cdd6f4',
    border: '#2a2a3c',
    keyword: '#cba6f7',
    string: '#a6e3a1',
    comment: '#9399b2',
    number: '#fab387',
  },
  paper: {
    name: '纸张',
    background: '#faf6ed',
    color: '#4a3828',
    border: '#e6d5c3',
    keyword: '#92400e',
    string: '#3f6212',
    comment: '#6e5e4e',
    number: '#b45309',
  },
}

export const THEME_KEY = 'wechat-md-theme'
export const CODE_THEME_KEY = 'wechat-md-code-theme'

// 杂志主题的默认设置值（用于 settings store 初始化）
export const MAGAZINE_DEFAULTS = {
  fontFamilyKey: 'serif' as const,
  fontSize: 16,
  lineHeight: 1.8,
  contentWidth: 440,
  pageMargin: 20,
  textColor: '#332b24',
  mutedColor: '#706052',
  borderColor: '#ead8c7',
  bgSoftColor: '#fff6ee',
  quoteBgColor: '#fff3e9',
  accentColor: '#a64824',
  h1Mode: 'plain' as const,
  headingMode: 'plain' as const,
  h2Mode: 'plain' as const,
  h3Mode: 'plain' as const,
  h4Mode: 'plain' as const,
  quoteMode: 'soft' as const,
  quoteMode2: 'fade' as const,
  textIndent: 0,
  textJustify: false,
  macCodeBlock: false,
  codeLineNumbers: false,
  h1Color: '',
  h2Color: '',
  h3Color: '',
  h4Color: '',
  headingAccent: '',
  quoteAccent: '',
  letterSpacing: '',
  paragraphSpacing: 1,
  boldColor: '',
  boldMode: 'default' as const,
  underlineColor: '',
  underlineMode: 'solid' as const,
  canvasColor: '#ffffff',
}
