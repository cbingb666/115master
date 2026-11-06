import { expect, it } from 'vitest'
import { filenameSegment, mergeRanges, replaceRanges } from '../selection'

it('重叠选区只操作一次，相邻选区仍分别替换', () => {
  expect(mergeRanges([{ start: 2, end: 6 }, { start: 0, end: 3 }, { start: 6, end: 8 }])).toEqual([{ start: 0, end: 6 }, { start: 6, end: 8 }])
  expect(replaceRanges('abcdefghij', [{ start: 0, end: 3 }, { start: 2, end: 6 }, { start: 6, end: 8 }], '新')).toBe('新新ij')
})
it.each([0, 3, 6])('双击标识符位置 %i 选中整个标识符', (offset) => {
  expect(filenameSegment('ABP-171_restored', offset)).toEqual({ start: 0, end: 7 })
})
it('自动分段不把下划线和相邻单词绑在一起', () => {
  expect(filenameSegment('ABP-171_restored_prob4', 9)).toEqual({ start: 8, end: 16 })
  expect(filenameSegment('ABP-171_restored_prob4', 16)).toEqual({ start: 16, end: 17 })
})
