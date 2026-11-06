import { expect, it } from 'vitest'
import { filenameSegment, mergeRanges, replaceRanges } from '../selection'

it('重叠选区只操作一次，相邻选区仍分别替换', () => {
  expect(mergeRanges([{ start: 2, end: 6 }, { start: 0, end: 3 }, { start: 6, end: 8 }])).toEqual([{ start: 0, end: 6 }, { start: 6, end: 8 }])
  expect(replaceRanges('abcdefghij', [{ start: 0, end: 3 }, { start: 2, end: 6 }, { start: 6, end: 8 }], '新')).toBe('新新ij')
})
it.each([0, 3, 6])('双击标识符位置 %i 选中整个标识符', (offset) => {
  expect(filenameSegment('ABP-171_restored', offset)).toEqual({ start: 0, end: 7 })
})
it('双击下划线或后面的文字选中同一片段，不连带相邻片段', () => {
  expect(filenameSegment('ABP-171_restored_prob4', 7)).toEqual({ start: 7, end: 16 })
  expect(filenameSegment('ABP-171_restored_prob4', 9)).toEqual({ start: 7, end: 16 })
  expect(filenameSegment('ABP-171_restored_prob4', 16)).toEqual({ start: 16, end: 22 })
  expect(filenameSegment('_WEB-DL_H.265', 3)).toEqual({ start: 0, end: 7 })
  expect(filenameSegment('ABP-171__', 7)).toEqual({ start: 7, end: 9 })
})

it.each([
  ['[hjd2048.com]_ABP-171', 'hjd2048.com'],
  ['www.98T.la@SONE-263', 'www.98T.la@'],
  ['abp-171.example.com@ABP-171', 'abp-171.example.com@'],
  ['example.website@ABP-171', 'example.website@'],
])('双击 %s 中的域名及紧邻的 @ 保持整体', (name, segment) => {
  const start = name.indexOf(segment)
  const end = start + segment.length
  for (const offset of [start, start + Math.floor(segment.length / 2), end - 1])
    expect(filenameSegment(name, offset)).toEqual({ start, end })
})

it.each(['1080p', 'WEB-DL', 'H.265'])('点分隔文件名中的 %s 独立且完整选中', (segment) => {
  const name = 'Movie.1080p.WEB-DL.H.265'
  const start = name.indexOf(segment)
  const end = start + segment.length
  for (const offset of [start, start + Math.floor(segment.length / 2), end - 1])
    expect(filenameSegment(name, offset)).toEqual({ start, end })
})

it('域名后缀不能截取更长的单词', () => {
  expect(filenameSegment('example.comedy', 8)).toEqual({ start: 0, end: 14 })
})

it.each(['(1)', '【alisab】', '_【H.265】'])('括号片段 %s 包含括号完整选中，不连带相邻片段', (segment) => {
  const name = '原名(1)【alisab】_【H.265】'
  const start = name.indexOf(segment)
  const end = start + segment.length
  for (const offset of [start, start + Math.floor(segment.length / 2), end - 1])
    expect(filenameSegment(name, offset)).toEqual({ start, end })
})
