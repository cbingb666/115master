import { describe, expect, it } from 'vitest'
import { buildCueTextTiming, cueElapsedProgress } from '../cueTextTiming.js'

describe('buildCueTextTiming', () => {
  it('按字素拆分文本，包括复合 Emoji 与变体序列', () => {
    const runs = buildCueTextTiming('A👨‍👩‍👧‍👦👍🏽中')
    expect(runs).toHaveLength(1)
    expect(runs[0]?.kind).toBe('chars')
    if (runs[0]?.kind === 'chars') {
      expect(runs[0].chars.map(char => char.text)).toEqual(['A', '👨‍👩‍👧‍👦', '👍🏽', '中'])
      expect(runs[0].chars[0]!.start).toBe(0)
      const last = runs[0].chars[runs[0].chars.length - 1]!
      expect(last.start + 1 / last.scale).toBeCloseTo(1, 10)
    }
  })

  it('按空白、标点、CJK 与其他字符权重分配进度区间', () => {
    const runs = buildCueTextTiming('中， a')
    expect(runs).toHaveLength(1)
    expect(runs[0]?.kind).toBe('chars')
    if (runs[0]?.kind === 'chars') {
      const [cjk, punct, space, latin] = runs[0].chars
      const total = 1.0 + 1.5 + 0.22 + 0.45
      expect(cjk!.start).toBeCloseTo(0, 10)
      expect(1 / cjk!.scale).toBeCloseTo(1.0 / total, 10)
      expect(punct!.start).toBeCloseTo(1.0 / total, 10)
      expect(1 / punct!.scale).toBeCloseTo(1.5 / total, 10)
      expect(space!.start).toBeCloseTo(2.5 / total, 10)
      expect(1 / space!.scale).toBeCloseTo(0.22 / total, 10)
      expect(latin!.start).toBeCloseTo(2.72 / total, 10)
      expect(1 / latin!.scale).toBeCloseTo(0.45 / total, 10)
      expect(latin!.start + 1 / latin!.scale).toBeCloseTo(1, 10)
    }
  })

  it('双语多行台词按行独立归一化到 [0, 1]', () => {
    const runs = buildCueTextTiming('你好\nHello')
    expect(runs.map(run => run.kind)).toEqual(['chars', 'newline', 'chars'])
    const first = runs[0]
    const second = runs[2]
    expect(first?.kind).toBe('chars')
    expect(second?.kind).toBe('chars')
    if (first?.kind === 'chars' && second?.kind === 'chars') {
      expect(first.chars[0]!.start).toBe(0)
      const firstLast = first.chars[first.chars.length - 1]!
      expect(firstLast.start + 1 / firstLast.scale).toBeCloseTo(1, 10)

      expect(second.chars[0]!.start).toBe(0)
      const secondLast = second.chars[second.chars.length - 1]!
      expect(secondLast.start + 1 / secondLast.scale).toBeCloseTo(1, 10)
    }
  })

  it('单语多行台词跨行连续排序', () => {
    const runs = buildCueTextTiming('你好\n世界')
    expect(runs.map(run => run.kind)).toEqual(['chars', 'newline', 'chars'])
    const first = runs[0]
    const second = runs[2]
    if (first?.kind === 'chars' && second?.kind === 'chars') {
      expect(first.chars[0]!.start).toBe(0)
      expect(first.chars[1]!.start).toBeCloseTo(0.25, 10)
      expect(second.chars[0]!.start).toBeCloseTo(0.5, 10)
      expect(second.chars[1]!.start).toBeCloseTo(0.75, 10)
      const last = second.chars[second.chars.length - 1]!
      expect(last.start + 1 / last.scale).toBeCloseTo(1, 10)
    }
  })

  it('将同一搜索命中范围内的连续字素聚合为单个 run 并保留全局进度', () => {
    const runs = buildCueTextTiming('你好世界\nhello world', [
      { start: 1, end: 3, match: 0 },
      { start: 11, end: 16, match: 1 },
    ])
    expect(runs.map(run => run.kind === 'chars' ? { match: run.match, text: run.chars.map(c => c.text).join('') } : 'newline')).toEqual([
      { match: undefined, text: '你' },
      { match: 0, text: '好世' },
      { match: undefined, text: '界' },
      'newline',
      { match: undefined, text: 'hello ' },
      { match: 1, text: 'world' },
    ])
    const matchedZh = runs[1]
    if (matchedZh?.kind === 'chars') {
      expect(matchedZh.chars[0]!.start).toBeCloseTo(0.25, 10)
      expect(matchedZh.chars[1]!.start).toBeCloseTo(0.5, 10)
    }
  })

  it('空字符串返回空数组', () => {
    expect(buildCueTextTiming('')).toEqual([])
  })
})

describe('cueElapsedProgress', () => {
  it('按毫秒时间基计算并钳制到 [0, 1]', () => {
    expect(cueElapsedProgress(0.5, 1, 3)).toBe(0)
    expect(cueElapsedProgress(1, 1, 3)).toBe(0)
    expect(cueElapsedProgress(1.5, 1, 3)).toBeCloseTo(0.25, 10)
    expect(cueElapsedProgress(2, 1, 3)).toBeCloseTo(0.5, 10)
    expect(cueElapsedProgress(3, 1, 3)).toBe(1)
    expect(cueElapsedProgress(4, 1, 3)).toBe(1)
  })

  it('保留亚毫秒播放时间进度且处理零时长与非法时间', () => {
    expect(cueElapsedProgress(1.0005, 1, 2)).toBeCloseTo(0.0005, 10)
    expect(cueElapsedProgress(2, 2, 2)).toBe(1)
    expect(cueElapsedProgress(1, 3, 2)).toBe(1)
    expect(cueElapsedProgress(Number.NaN, 1, 3)).toBe(0)
  })
})
