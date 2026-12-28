import { describe, expect, it } from 'vitest'
import { STYLE_PRESETS } from '@/config/themePresets'
import { codeThemes, MAGAZINE_DEFAULTS, themes } from '@/config/themes'
import { renderWechatMarkdown } from '@/services/wechatRenderer'
import { renderMarkdown } from '@/utils/markdownRenderer'
import { validateWechatHtml } from '@/utils/wechatHtml'
import type { DesignThemeKey, ThemeBase } from '@/types'

function relativeLuminance(hex: string): number {
  const normalized = hex.replace('#', '')
  const channels = [0, 2, 4].map((offset) => {
    const s = parseInt(normalized.slice(offset, offset + 2), 16) / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!
}

function contrastRatio(foreground: string, background: string): number {
  const l1 = relativeLuminance(foreground)
  const l2 = relativeLuminance(background)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

const fullSpecimen = `# 主题对比度回归

::: lead 导语
这是多行导语内容，用来核验全部前景与背景色组合。
:::

## 第一节

正文包含 **强调文字**、__下划线重点__、\`inlineCode()\`、[参考链接](https://example.com) 与脚注[^1]。

> 引用一段观点，确认引用文字与背景保持清晰对比。

- [x] 已完成任务
- [ ] 待完成任务
- 普通列表项

1. 第一步
2. 第二步

## 第二节

| 指标 | 状态 | 说明 | 负责人 | 备注 |
| - | :-: | -: | - | - |
| 对比度 | 达标 | 严格 AA | 内核 | 含表头 |

\`\`\`ts
// 注释同样清晰可读
const threshold = 4.5
export const ok = "pass"
\`\`\`

## 第三节

![封面配图](https://example.com/a.png "图注说明")

文内 ![行内图](https://example.com/b.png) 示例。

---

::: signature 署名人
测试签名
:::

[^1]: 这是脚注内容。`

describe('WCAG AA (>= 4.5:1) theme contrast & font hygiene', () => {
  it.each(STYLE_PRESETS)('preset $key meets WCAG AA >= 4.5:1 across all foreground/background pairs', (preset) => {
    const s = preset.settings
    const backgrounds: Record<string, string> = {
      canvas: s.canvasColor,
      bgSoft: s.bgSoftColor,
      quoteBg: s.quoteBgColor,
      white: '#ffffff',
    }
    const foregrounds: Record<string, string> = {
      textColor: s.textColor,
      mutedColor: s.mutedColor,
      accentColor: s.accentColor,
      h1Color: s.h1Color,
      h2Color: s.h2Color,
      h3Color: s.h3Color,
      h4Color: s.h4Color,
      headingAccent: s.headingAccent,
      quoteAccent: s.quoteAccent,
      boldColor: s.boldColor,
      underlineColor: s.underlineColor,
    }

    for (const [fgName, fg] of Object.entries(foregrounds)) {
      for (const [bgName, bg] of Object.entries(backgrounds)) {
        const ratio = contrastRatio(fg, bg)
        expect(
          ratio,
          `${preset.key}: ${fgName}(${fg}) on ${bgName}(${bg}) = ${ratio.toFixed(2)}`,
        ).toBeGreaterThanOrEqual(4.5)
      }
    }

    // Inverse combinations used by chip/index badges and dark table headers
    for (const [bgName, bg] of Object.entries({
      accentColor: s.accentColor,
      headingAccent: s.headingAccent,
      textColor: s.textColor,
    })) {
      const ratio = contrastRatio(s.canvasColor, bg)
      expect(
        ratio,
        `${preset.key}: canvas(${s.canvasColor}) on ${bgName}(${bg}) = ${ratio.toFixed(2)}`,
      ).toBeGreaterThanOrEqual(4.5)
    }

    // Card badge color stays in sync with calibrated accentColor
    expect(preset.color.toLowerCase()).toBe(s.accentColor.toLowerCase())
  })

  it('keeps MAGAZINE_DEFAULTS and base magazine theme >= 4.5:1 and free of SimSun', () => {
    const base = themes.magazine!.base
    expect(base.fontFamily).not.toMatch(/SimSun/i)
    for (const fg of [MAGAZINE_DEFAULTS.textColor, MAGAZINE_DEFAULTS.mutedColor, MAGAZINE_DEFAULTS.accentColor]) {
      for (const bg of [MAGAZINE_DEFAULTS.canvasColor, MAGAZINE_DEFAULTS.bgSoftColor, MAGAZINE_DEFAULTS.quoteBgColor]) {
        expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it.each(Object.entries(codeThemes))('code theme %s meets WCAG AA >= 4.5:1 for all syntax tokens', (name, ct) => {
    for (const field of ['color', 'keyword', 'string', 'comment', 'number'] as const) {
      const ratio = contrastRatio(ct[field], ct.background)
      expect(
        ratio,
        `codeTheme[${name}].${field}(${ct[field]}) on ${ct.background} = ${ratio.toFixed(2)}`,
      ).toBeGreaterThanOrEqual(4.5)
    }
  })

  it.each(STYLE_PRESETS.map((p) => p.key) as DesignThemeKey[])(
    'rendered %s emits zero SimSun, zero low-contrast hardcodes, and passes validateWechatHtml',
    (key) => {
      for (const codeKey of Object.keys(codeThemes)) {
        const result = renderWechatMarkdown(fullSpecimen, {
          theme: key,
          codeTheme: codeKey,
          toc: 'show',
          endMark: 'show',
          endMarkText: '全文完',
        })
        expect(result.valid, `${key}/${codeKey}: ${JSON.stringify(result.issues)}`).toBe(true)
        expect(result.html).not.toMatch(/SimSun/i)
        expect(result.html).not.toMatch(/color:#888\b/i)
        expect(result.html).not.toMatch(/color:#8a8f98\b/i)
        expect(result.html).not.toMatch(/color:#c43d3d\b/i)
        expect(result.html).not.toMatch(/opacity:0\.64/i)
        expect(result.html).not.toMatch(/opacity:0\.35/i)
        expect(result.html).not.toContain('calc(')
        expect(result.html).not.toContain('box-sizing:border-box')
        expect(result.html).not.toContain('overflow-wrap:anywhere')
      }

      // Also verify code line numbers use codeTheme.comment directly without opacity dimming
      const preset = STYLE_PRESETS.find((p) => p.key === key)!
      const withLineNumbers: ThemeBase = {
        ...themes.magazine!.base,
        color: preset.settings.textColor,
        muted: preset.settings.mutedColor,
        border: preset.settings.borderColor,
        bgSoft: preset.settings.bgSoftColor,
        quoteBg: preset.settings.quoteBgColor,
        accent: preset.settings.accentColor,
        canvas: preset.settings.canvasColor,
        boldColor: preset.settings.boldColor,
        designKey: key,
        codeLineNumbers: true,
      }
      const lineNumHtml = renderMarkdown('```ts\n// note\nconst a = 1\n```', withLineNumbers, codeThemes.paper!)
      expect(validateWechatHtml(lineNumHtml).valid).toBe(true)
      expect(lineNumHtml).not.toMatch(/opacity:0\.35/i)
      expect(lineNumHtml).not.toMatch(/opacity:0\.64/i)
      expect(lineNumHtml).toContain(`color:${codeThemes.paper!.comment}`)
    },
  )
})
