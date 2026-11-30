import { expect, it } from 'vitest'
import { getPredictionRegion, nextPredictionIndex, predictPreviewTime } from '../thumbnailPrediction'

it.each([
  [200, 100, { first: 60, last: 140, center: 100 }],
  [200, 0, { first: 0, last: 40, center: 0 }],
  [200, 199, { first: 159, last: 199, center: 199 }],
  [1, 0, { first: 0, last: 0, center: 0 }],
  [2, 1, { first: 0, last: 1, center: 1 }],
  [0, 0, undefined],
])('全片 %s 点、中心 %s 时按前后各五分之一截断区域', (count, center, expected) => {
  expect(getPredictionRegion({ count, center })).toEqual(expected)
})

it('中心优先，随后分散覆盖两侧并逐步补最大空缺', () => {
  const region = { first: 60, last: 140, center: 100 }
  const priorities = Array.from({ length: 200 }, () => 0.5)
  priorities[60] = 0.1
  priorities[101] = 0.9
  priorities[80] = 0.01
  priorities[120] = 0.02
  priorities[70] = 0.01
  const covered = new Set<number>()
  const chosen: number[] = []
  for (let index = 0; index < 4; index++) {
    const next = nextPredictionIndex({ region, covered, priorities })!
    covered.add(next)
    chosen.push(next)
  }
  expect(chosen).toEqual([100, 80, 120, 70])
})

it('已有缓存和在途点参与填空，最终区域完整且无重复', () => {
  const region = { first: 60, last: 140, center: 100 }
  const covered = new Set(Array.from({ length: 41 }, (_, index) => index + 60))
  const priorities = Array.from({ length: 200 }, () => 0.5)
  priorities[120] = 0
  expect(nextPredictionIndex({ region, covered, priorities })).toBe(120)
  const selected: number[] = []
  while (covered.size < 81) {
    const next = nextPredictionIndex({ region, covered, priorities })!
    expect(next).toBeGreaterThanOrEqual(101)
    expect(next).toBeLessThanOrEqual(140)
    expect(covered.has(next)).toBe(false)
    covered.add(next)
    selected.push(next)
  }
  expect(selected).toHaveLength(40)
  expect(nextPredictionIndex({ region, covered, priorities })).toBeUndefined()
})

it('会话随机优先级影响中央选点，但相同覆盖状态不重新洗牌', () => {
  const region = { first: 0, last: 19, center: 10 }
  const covered = new Set([10])
  const priorities = Array.from({ length: 20 }, () => 0.5)
  priorities[4] = 0
  expect(nextPredictionIndex({ region, covered, priorities })).toBe(4)
  expect(nextPredictionIndex({ region, covered, priorities })).toBe(4)
  priorities[4] = 0.5
  priorities[6] = 0
  expect(nextPredictionIndex({ region, covered, priorities })).toBe(6)
})

it.each([
  [undefined, { time: 20, observedAt: 100 }, 20],
  [{ time: 10, observedAt: 0 }, { time: 20, observedAt: 100 }, 40],
  [{ time: 20, observedAt: 100 }, { time: 10, observedAt: 200 }, 0],
  [{ time: 0, observedAt: 0 }, { time: 100, observedAt: 1 }, 180],
  [{ time: 10, observedAt: 0 }, { time: 20, observedAt: 1001 }, 20],
  [{ time: 10, observedAt: 100 }, { time: 20, observedAt: 100 }, 20],
  [{ time: 390, observedAt: 0 }, { time: 399, observedAt: 10 }, 400],
])('按连续观测预测并限制外推，异常间隔重置速度', (previous, observation, expected) => {
  expect(predictPreviewTime({
    observation: { kind: 'observe', ...observation },
    previous: previous ? { kind: 'observe', ...previous } : undefined,
    samplingInterval: 2,
    sampleCount: 200,
    duration: 400,
  })).toBe(expected)
})
