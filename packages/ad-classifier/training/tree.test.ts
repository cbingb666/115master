import type { Forest } from '../src/tree.ts'
import { describe, expect, it } from 'vitest'
import { createTree, treeFeatures } from '../src/tree.ts'

const model: Forest = {
  version: 1,
  kind: 'shape',
  threshold: 0.5,
  mean: Array.from({ length: 28 }, () => 0),
  scale: Array.from({ length: 28 }, () => 1),
  trees: [[11, 0.5, -2, 1], [1, Math.log1p(4096), 0, -1]],
}

describe('导出树', () => {
  it('对齐大小桶、标准化、左右分支和阈值等号', () => {
    const classify = createTree(model)
    expect(classify({ name: '邀请.URL', size: 8191 }).score).toBeCloseTo(1 / (1 + Math.exp(-1)))
    expect(classify({ name: '邀请.url', size: 8192 })).toEqual({ score: 0.5, candidate: true })
    expect(classify({ name: '封面.jpg', size: 8192 }).candidate).toBe(false)
    expect(treeFeatures({ name: '说明.txt' }, 'joint')).toHaveLength(1052)
  })
  it('拒绝不兼容参数', () => {
    expect(() => createTree({ ...model, trees: [[28, 0, 1, 2]] })).toThrow()
    expect(() => createTree({ ...model, threshold: Number.NaN })).toThrow()
    expect(() => createTree({ ...model, scale: [] })).toThrow()
  })
})
