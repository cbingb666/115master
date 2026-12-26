import type { Api, Share } from '@115master/drive115'
import { describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { useDriveListCore } from '../core'

function favorite(fid: string, star_time: number, is_top = 0) {
  return { fc: 1, fid, n: fid, star_time, is_top } as Share.Entity.FilesItem
}

function setup(records: Share.Entity.FilesItem[], mode: 'pagination' | 'infinite' = 'pagination') {
  const getFiles = vi.fn(async (params: Api.FileApi.Req.GetFiles) => {
    const sorted = [...records].sort((a, b) => params.o === 'file_name'
      ? a.n.localeCompare(b.n)
      : (b.is_top - a.is_top)
        || ((Number(a.star_time) - Number(b.star_time)) * (params.asc === 1 ? 1 : -1)))
    return {
      state: true as const,
      count: records.length,
      data: sorted.slice(params.offset, params.offset + params.limit),
      order: params.o ?? 'star_time' as const,
      is_asc: params.asc ?? 0,
    }
  })
  const client = {
    getFiles,
    getFilesWithFallback: vi.fn(getFiles),
    searchFiles: vi.fn(),
    setFilesOrder: vi.fn(),
  } as unknown as Parameters<typeof useDriveListCore>[0]['client']
  const area = ref('star')
  const active = ref(true)
  const type = ref('')
  const page = ref(1)
  const view = effectScope()
  const list = view.run(() => useDriveListCore({
    client,
    active,
    source: { area, cid: '0' },
    filter: { type },
    page,
    size: ref(2),
    mode,
  }))!
  const ids = () => list.items.value.map(item => item.fc === 1 ? item.fid : item.cid)
  return { list, getFiles, client, area, active, type, page, ids, stop: () => view.stop() }
}

describe('收藏时间排序', () => {
  const records = [
    favorite('a', 8, 1),
    favorite('b', 6, 1),
    favorite('c', 6, 1),
    favorite('d', 3, 1),
    favorite('e', 1, 1),
    favorite('f', 9),
    favorite('g', 6),
    favorite('h', 5),
    favorite('i', 0),
  ]

  it.each([
    { asc: 0 as const, expected: [['f', 'a'], ['b', 'c'], ['g', 'h'], ['d', 'e'], ['i']] },
    { asc: 1 as const, expected: [['i', 'e'], ['d', 'h'], ['b', 'c'], ['g', 'a'], ['f']] },
  ])('按全局收藏时间翻页（asc=$asc），同秒稳定并保留置顶标记', async ({ asc, expected }) => {
    const { list, getFiles, client, ids, stop } = setup(records)
    try {
      await vi.waitFor(() => expect(ids()).toEqual(['f', 'a']))
      expect(list.order.value).toBe('star_time')
      expect(await list.changeSort('star_time', asc, 0)).toBe(true)
      expect(ids()).toEqual(expected[0])
      expect(getFiles.mock.calls.filter(([params]) => params.asc === asc).length).toBeLessThan(expected.length)
      expect(getFiles.mock.calls.filter(([params]) => params.asc === asc).every(([params]) =>
        params.star === 1 && params.asc === asc && params.fc_mix === 1 && !('o' in params),
      )).toBe(true)
      expect(client.setFilesOrder).not.toHaveBeenCalled()

      for (const [index, batch] of expected.entries()) {
        list.changePage(index + 1)
        await vi.waitFor(() => expect(ids()).toEqual(batch))
        expect(list.items.value.map(item => item.is_top)).toEqual(batch.map(id => records.find(item => 'fid' in item && item.fid === id)!.is_top))
      }
      expect(list.total.value).toBe(9)
      list.changePage(2)
      await vi.waitFor(() => expect(ids()).toEqual(expected[1]))
    }
    finally {
      stop()
    }
  })

  it.each([false, true])('全为同一组时按需读取（置顶=$0）', async (pinned) => {
    const records = Array.from({ length: 32 }, (_, index) => favorite(String(index), index, Number(pinned)))
    const { list, getFiles, ids, stop } = setup(records)
    try {
      expect(await list.changeSort('star_time', 1, 0)).toBe(true)
      expect(ids()).toEqual(['0', '1'])
      expect(getFiles.mock.calls.length).toBeLessThan(8)
      list.changePage(3)
      await vi.waitFor(() => expect(ids()).toEqual(['4', '5']))
    }
    finally {
      stop()
    }
  })

  it('切换方向时取消旧请求，忽略迟到的响应', async () => {
    const { list, getFiles, ids, stop } = setup(records)
    try {
      await vi.waitFor(() => expect(ids()).toEqual(['f', 'a']))
      const original = getFiles.getMockImplementation()!
      let finish!: () => void
      getFiles.mockImplementationOnce(params => new Promise((resolve) => {
        finish = () => {
          void original(params).then(resolve)
        }
      }))

      const ascending = list.changeSort('star_time', 1, 0)
      await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
      expect(await list.changeSort('star_time', 0, 0)).toBe(true)
      expect(ids()).toEqual(['f', 'a'])
      finish()
      expect(await ascending).toBe(false)
      expect(ids()).toEqual(['f', 'a'])
    }
    finally {
      stop()
    }
  })

  it('进入和恢复收藏页时从最近收藏开始，其他排序仅用于本次访问', async () => {
    const { list, active, page, getFiles, client, ids, stop } = setup(records)
    try {
      expect(list.order.value).toBe('star_time')
      expect(list.asc.value).toBe(0)
      await vi.waitFor(() => expect(ids()).toEqual(['f', 'a']))
      expect(getFiles).toHaveBeenNthCalledWith(1, expect.objectContaining({ star: 1, asc: 0, offset: 0 }), expect.anything())
      expect(await list.changeSort('file_name', 1, 1)).toBe(true)
      expect(client.getFilesWithFallback).toHaveBeenLastCalledWith(
        expect.objectContaining({ o: 'file_name', custom_order: 1, star: 1 }),
        expect.anything(),
      )
      expect(client.setFilesOrder).not.toHaveBeenCalled()
      list.changePage(2)
      await vi.waitFor(() => expect(ids()).toEqual(['c', 'd']))
      active.value = false
      active.value = true
      expect(page.value).toBe(1)
      expect(list.order.value).toBe('star_time')
      expect(list.asc.value).toBe(0)
      await vi.waitFor(() => expect(ids()).toEqual(['f', 'a']))
    }
    finally {
      stop()
    }
  })

  it('连续加载、反向排序、筛选和刷新各使用相符的分页状态', async () => {
    const data = [...records]
    const { list, area, type, page, ids, client, stop } = setup(data, 'infinite')
    try {
      expect(await list.changeSort('star_time', 0, 0)).toBe(true)
      expect(await list.loadMore()).toBe(true)
      expect(ids()).toEqual(['f', 'a', 'b', 'c'])

      expect(await list.changeSort('star_time', 1, 0)).toBe(true)
      expect(page.value).toBe(1)
      expect(ids()).toEqual(['i', 'e'])
      expect(await list.loadMore()).toBe(true)
      expect(ids()).toEqual(['i', 'e', 'd', 'h'])

      data.push(favorite('new', -1))
      expect(await list.refresh()).toBe(true)
      expect(ids()).toEqual(['new', 'i', 'e', 'd'])
      type.value = '4'
      await vi.waitFor(() => expect(ids()).toEqual(['new', 'i']))
      expect(client.getFiles).toHaveBeenLastCalledWith(expect.objectContaining({ type: 4 }), expect.anything())

      area.value = 'all'
      await vi.waitFor(() => expect(client.getFilesWithFallback).toHaveBeenLastCalledWith(
        expect.not.objectContaining({ star: 1 }),
        expect.anything(),
      ))
      expect(await list.changeSort('star_time', 0, 0)).toBe(false)
    }
    finally {
      stop()
    }
  })
})
