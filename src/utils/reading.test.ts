import { describe, expect, it } from 'vitest'
import { keepEnding } from '@/config/reading'
import { renderWechatMarkdown } from '@/services/wechatRenderer'

describe('reading editions', () => {
  const text = '晚风吹着舒服。\n一会儿就到。\n\n又是一天。\n\n\n**灯还在吗？**\n\n> 没开灯。'

  it.each([
    ['shuye', 17, 5, 26, 16, 15, 'Songti SC', 'PingFang SC'],
    ['duizhao', 16, 4, 20, 14, 17, 'PingFang SC', 'Songti SC'],
  ] as const)('sets beat, break and quote for %s', (theme, size, beat, gap, edge, quote, bodyFace, quoteFace) => {
    const out = renderWechatMarkdown(text, { theme })
    expect(out.valid).toBe(true)
    expect(out.options.fontSize).toBe(size)
    expect(out.html).toContain('margin:0px ' + edge + 'px ' + beat + 'px')
    expect(out.html).toContain('margin:0px ' + edge + 'px ' + gap + 'px')
    expect(out.html).toContain('margin:' + 2 * gap + 'px ' + edge + 'px')
    expect(out.html).toContain('font-size:' + (size + 2) + 'px')
    expect(out.html).toContain('font-size:' + quote + 'px')
    expect(out.html.indexOf(bodyFace)).toBeLessThan(out.html.indexOf(quoteFace))
    expect(out.html.replace(/<[^>]+>/g, '')).toBe('晚风吹着舒服。一会儿就到。又是一天。灯还在吗？没开灯。')
  })

  it('respects manual overrides and does not enlarge inline emphasis', () => {
    const out = renderWechatMarkdown('他说**已经**到。', {
      theme: 'shuye', fontSize: 18, fontFamily: 'sans', pageMargin: 12, lineHeight: 1.9,
    })
    expect(out.html).toContain('PingFang SC')
    expect(out.html).toContain('font-size:18px')
    expect(out.html).toContain('line-height:1.9')
    expect(out.html).toContain('margin:0px 12px 27px')
    expect(out.html).not.toContain('font-size:20px')
  })

  it('leaves soft wraps alone on the earlier edition', () => {
    const out = renderWechatMarkdown(text, { theme: 'renwen' })
    expect(out.html).toContain('晚风吹着舒服。 一会儿就到。')
    expect(out.html).not.toContain('text-wrap:pretty')
  })

  it('keeps a short Chinese ending together without touching markup', () => {
    const source = '有个人昨晚下楼吃烧烤，没吃着。'
    expect(keepEnding(source)).toContain('>没吃着。</span>')
    expect(keepEnding(source).replace(/<[^>]+>/g, '')).toBe(source)
    for (const s of ['<strong>天亮了。</strong>', '&amp;', 'https://example.com', '一。']) {
      expect(keepEnding(s)).toBe(s)
    }
  })
})
