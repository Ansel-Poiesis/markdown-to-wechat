import { describe, expect, it } from 'vitest'
import { renderWechatMarkdown } from '@/services/wechatRenderer'
import { capabilities, reviewArticle } from './article-review'

function check(input: string, theme: 'renwen' | 'songyan' = 'renwen') {
  return reviewArticle(input, renderWechatMarkdown(input, { theme }))
}

const a = '![一路](https://example.org/one.jpg "")'
const b = '![窗](https://example.org/two.jpg "")'
const c = '![猫](https://example.org/three.jpg "绘图 阿来")'

describe('从实际渲染结果校读', () => {
  it('uses each live theme preset, and distinguishes their image behavior', () => {
    const data = capabilities('example')
    expect(data.themes).toHaveLength(12)
    for (const theme of data.themes) {
      const doc = renderWechatMarkdown([a, b, c].join('\n'), { theme: theme.key })
      expect(doc.options.lineHeight).toBe(theme.typography.lineHeight)
      expect(doc.html.includes('width:50%')).toBe(theme.layout.photos.includes(3))
    }
  })
  it('reports visible words around the group and excludes code examples and binary data', () => {
    const md = [
      '## 回家',
      '**第 3 轮**，有了一扇窗。',
      [a, b, c].join('\n'),
      '原文里有窗吗？',
      '~~~md\n' + a + '\n~~~',
    ].join('\n\n')
    const x = check(md)
    expect(x.valid).toBe(true)
    expect(x.emphasis).toEqual(['第 3 轮'])
    expect(x.figures).toHaveLength(1)
    expect(x.figures[0]).toMatchObject({
      before: '第 3 轮，有了一扇窗。',
      visibleText: '绘图 阿来',
      after: '原文里有窗吗？',
    })
    expect(x.imageCount).toBe(3)
    expect(x.standaloneAltOrderMatches).toBe(true)
    expect(x.positions[0]).toMatchObject({ startLine: 5, endLine: 7, alts: ['一路', '窗', '猫'] })
    expect(check(md, 'songyan').figures).toHaveLength(3)
    const embedded = check('![图](data:image/png;base64,iVBORw0KGgo= "")')
    expect(embedded.imageCount).toBe(1)
    expect(JSON.stringify(embedded)).not.toContain('iVBOR')
  })
  it('describes long runs as single photos and does not hide a failed validation', () => {
    const long = check([a, b, c, a].join('\n'))
    expect(long.figures.map((x) => x.images.length)).toEqual([1, 1, 1, 1])
    expect(long.notices.join()).toContain('四幅')
    expect(check('![本地](missing.jpg)').valid).toBe(false)
  })
})
