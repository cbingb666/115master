import type { Share } from '@115master/drive115'
import { describe, expect, it } from 'vitest'
import { galleryRowHeight, group, groupSections } from '../layout'

function item(id: string): Share.Entity.FilesItem {
  return { fc: 1, fid: id } as Share.Entity.FilesItem
}

describe('fileList layout', () => {
  const items = ['a', 'b', 'c', 'd', 'e'].map(item)

  it('标题独占一行，组末未满时下一组从首列开始且扁平索引连续', () => {
    const layout = groupSections(items, 2, [3, 2])
    expect(layout.rows).toEqual([[], items.slice(0, 2), items.slice(2, 3), [], items.slice(3)])
    expect([...layout.headings]).toEqual([[0, 0], [3, 1]])
    expect([...layout.rowByItem]).toEqual([1, 1, 2, 4, 4])
    expect(layout.starts[2]).toBe(2)
    expect(layout.starts[4]).toBe(3)
  })

  it('按视觉列数分行并保留行序', () => {
    expect(group(items, 2)).toEqual([
      [items[0], items[1]],
      [items[2], items[3]],
      [items[4]],
    ])
    expect(group(items, 1)).toEqual(items.map(item => [item]))
  })
})

it.each([[359, 228], [360, 218], [599, 218], [600, 206]])('长廊内容宽 %i 时行高 %i，不计行距', (width, height) => {
  expect(galleryRowHeight(width)).toBe(height)
})
