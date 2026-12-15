import { describe, expect, it } from 'vitest'
import { confidenceFraction, currentSection, demoHeading, localPreviewId, readerText } from './reader'

const fixture = '# 主题：演示研究报告\n\n> 这是 `DR_DEMO=1` 生成的界面演示数据，不代表真实研究结论。\n\n## 执行摘要\n\n原句[1]'

describe('报告阅读', () => {
  it('只在内置演示稿头三部分完全吻合时重排为短标题', () => {
    expect(demoHeading(fixture)).toBeTruthy()
    expect(readerText(fixture)).toBe('# 主题\n\n## 执行摘要\n\n原句[1]')
    for (const text of [fixture.replace('演示研究报告', '研究'), fixture.replace('界面演示', '测试'),
      fixture.replace('执行摘要', '分析'), '前言\n' + fixture, '```\n' + fixture + '\n```']) {
      expect(demoHeading(text)).toBeNull()
      expect(readerText(text)).toBe(text)
    }
  })

  it('本地演示入口拒绝其它主机、格式和多余参数', () => {
    const hash = '#demo-run=abc123abc123'
    expect(localPreviewId({ hostname: 'localhost', hash })).toBe('abc123abc123')
    expect(localPreviewId({ hostname: '127.0.0.1', hash })).toBe('abc123abc123')
    expect(localPreviewId({ hostname: 'localhost.example.org', hash })).toBeUndefined()
    for (const invalid of ['', hash + '/other', hash + '&demo=1', hash.toUpperCase(), hash.slice(0,-1)]) {
      expect(localPreviewId({ hostname: 'localhost', hash: invalid })).toBeUndefined()
    }
  })

  it('只将有明确量纲的置信度映射到比例，不猜测缺失或越界数值', () => {
    expect(['0', '.45', '82%', '100％', ' 0.91 '].map(confidenceFraction)).toEqual([0, .45, .82, 1, .91])
    for (const text of ['—', '', '高', '91', '0.8–0.9', '101%', '-0.30', '0.8 [来源: 2]']) {
      expect(confidenceFraction(text)).toBeNull()
    }
  })

  it('到达下一章才切换，向上回卷也能重算', () => {
    const tops = [110, 480, 880]
    expect([0, 479, 480, 1000, 600, 12].map(y => currentSection(tops, y))).toEqual([0, 0, 1, 2, 1, 0])
  })
})
