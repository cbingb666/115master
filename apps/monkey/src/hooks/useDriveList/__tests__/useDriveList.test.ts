import type { Share } from '@115master/drive115'
import type { EffectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { drive115 } from '@/utils/drive115Instance'
import { getFilesItemId } from '@/utils/filesItem'
import { useDriveList } from '../index'

vi.mock('@/utils/drive115Instance', () => ({
  drive115: {
    file: {
      getFilesWithFallback: vi.fn(),
      searchFiles: vi.fn(),
      setFilesOrder: vi.fn(),
    },
  },
}))

const file = drive115.file
let scope: EffectScope

function item(fid: string): Share.Entity.FilesItem {
  return { fid, cid: '', n: `file-${fid}`, fc: 1, pc: fid } as unknown as Share.Entity.FilesItem
}

function filesRes(items: Share.Entity.FilesItem[], total = items.length) {
  return {
    state: true,
    count: total,
    file_count: items.length,
    folder_count: 0,
    is_asc: 0,
    order: 'user_ptime',
    fc_mix: 0,
    offset: 0,
    cur: 1,
    data: items,
    path: [],
  } as unknown as Awaited<ReturnType<typeof file.getFilesWithFallback>>
}

beforeEach(() => {
  scope = effectScope()
  vi.clearAllMocks()
})

afterEach(() => {
  scope.stop()
})

describe('useDriveList', () => {
  it('局部更新名称和星标时保留无关条目且不重新请求列表', async () => {
    vi.mocked(file.getFilesWithFallback).mockResolvedValue(filesRes([item('1'), item('2')]))
    const list = scope.run(() => useDriveList({
      source: { area: 'all', cid: '0' },
      page: ref(1),
      size: ref(20),
    }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(2))
    const untouched = list.items.value[1]
    const commit = list.beginMutation()
    await commit([{ id: '1', patch: { n: 'renamed.mp4', m: 1 } }])
    expect(list.items.value[0]).toMatchObject({ n: 'renamed.mp4', m: 1 })
    expect(list.items.value[1]).toBe(untouched)
    expect(list.total.value).toBe(2)
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(1)
  })

  it('删除已完整加载的条目只减少列表与总数', async () => {
    vi.mocked(file.getFilesWithFallback).mockResolvedValue(filesRes([item('1'), item('2')]))
    const list = scope.run(() => useDriveList({
      source: { area: 'all', cid: '0' },
      page: ref(1),
      size: ref(20),
    }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(2))
    const untouched = list.items.value[1]
    await list.beginMutation()([{ id: '1', remove: true }])
    expect(list.items.value).toEqual([untouched])
    expect(list.items.value[0]).toBe(untouched)
    expect(list.total.value).toBe(1)
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(1)
  })

  it('无限列表删除时仅校正受影响的后续页，继续加载不会漏项', async () => {
    const records = [item('1'), item('2'), item('3'), item('4'), item('5'), item('6')]
    vi.mocked(file.getFilesWithFallback).mockImplementation(params => Promise.resolve(
      filesRes(records.slice(params.offset, Number(params.offset) + Number(params.limit)), records.length),
    ))
    const list = scope.run(() => useDriveList({
      source: { area: 'all', cid: '0' },
      page: ref(1),
      size: ref(2),
      mode: 'infinite',
    }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(2))
    await list.loadMore()
    const untouched = list.items.value[0]
    records.splice(2, 1)
    await list.beginMutation()([{ id: '3', remove: true }])
    expect(list.items.value.map(getFilesItemId)).toEqual(['1', '2', '4', '5'])
    expect(list.items.value[0]).toBe(untouched)
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(3)
    await list.loadMore()
    expect(list.items.value.map(getFilesItemId)).toEqual(['1', '2', '4', '5', '6'])
    expect(list.total.value).toBe(5)
  })

  it('操作期间切换目录不更新新视图', async () => {
    vi.mocked(file.getFilesWithFallback).mockResolvedValue(filesRes([item('1')]))
    const cid = ref('0')
    const list = scope.run(() => useDriveList({
      source: { area: 'all', cid },
      page: ref(1),
      size: ref(20),
    }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(1))
    const commit = list.beginMutation()
    cid.value = '10'
    await expect(commit([{ id: '1', remove: true }])).resolves.toBe(false)
    await vi.waitFor(() => expect(file.getFilesWithFallback).toHaveBeenCalledTimes(2))
    expect(list.items.value).toHaveLength(1)
  })

  it.each([
    { area: 'star', tags: [], patch: { m: 0 as const } },
    { area: 'all', tags: ['a'], patch: { fl: [] } },
  ])('更新后退出当前筛选：$area / $tags', async ({ area, tags, patch }) => {
    const response = filesRes([{ ...item('1'), m: 1 }, item('2')])
    vi.mocked(file.getFilesWithFallback).mockResolvedValue(response)
    vi.mocked(file.searchFiles).mockResolvedValue(response as never)
    const list = scope.run(() => useDriveList({
      source: { area, cid: '0' },
      page: ref(1),
      size: ref(20),
      filter: { tags },
    }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(2))
    await list.beginMutation()([{ id: '1', patch }])
    expect(list.items.value.map(getFilesItemId)).toEqual(['2'])
    expect(list.total.value).toBe(1)
  })

  it.each([
    { area: 'all', search: false, expected: [] },
    { area: 'star', search: false, expected: ['1'] },
    { area: 'search', search: true, expected: ['1'] },
  ])('移动条目按视图归属更新：$area', async ({ area, search, expected }) => {
    vi.mocked(file.getFilesWithFallback).mockResolvedValue(filesRes([item('1')]))
    vi.mocked(file.searchFiles).mockResolvedValue(filesRes([item('1')]) as never)
    const list = scope.run(() => useDriveList({
      source: { area, cid: '0', search },
      page: ref(1),
      size: ref(20),
    }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(1))
    await list.beginMutation()([{ id: '1', destination: '10' }])
    expect(list.items.value.map(getFilesItemId)).toEqual(expected)
    if (expected.length)
      expect(list.items.value[0]).toMatchObject({ pid: '10' })
  })

  it('已完整加载时置顶及取消置顶只重新排列本地条目', async () => {
    vi.mocked(file.getFilesWithFallback).mockResolvedValue(filesRes([
      { ...item('1'), t: 20 },
      { ...item('2'), t: 10 },
    ]))
    const list = scope.run(() => useDriveList({
      source: { area: 'all', cid: '0' },
      page: ref(1),
      size: ref(20),
    }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(2))
    await list.beginMutation()([{ id: '2', patch: { is_top: 1 } }])
    expect(list.items.value.map(getFilesItemId)).toEqual(['2', '1'])
    await list.beginMutation()([{ id: '2', patch: { is_top: 0 } }])
    expect(list.items.value.map(getFilesItemId)).toEqual(['1', '2'])
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(1)
  })

  it('分页末页删除后退到有效页', async () => {
    const records = [item('1'), item('2'), item('3')]
    vi.mocked(file.getFilesWithFallback).mockImplementation(params => Promise.resolve(
      filesRes(records.slice(params.offset, Number(params.offset) + Number(params.limit)), records.length),
    ))
    const page = ref(2)
    const list = scope.run(() => useDriveList({ source: { area: 'all', cid: '0' }, page, size: ref(2) }))!
    await vi.waitFor(() => expect(list.items.value.map(getFilesItemId)).toEqual(['3']))
    records.pop()
    await list.beginMutation()([{ id: '3', remove: true }])
    expect(page.value).toBe(1)
    expect(list.items.value.map(getFilesItemId)).toEqual(['1', '2'])
    expect(list.total.value).toBe(2)
  })

  it('分页补查失败后重试先修复页边界再继续加载', async () => {
    const records = [item('1'), item('2'), item('3'), item('4')]
    vi.mocked(file.getFilesWithFallback).mockImplementation(params => Promise.resolve(
      filesRes(records.slice(params.offset, Number(params.offset) + Number(params.limit)), records.length),
    ))
    const list = scope.run(() => useDriveList({
      source: { area: 'all', cid: '0' },
      page: ref(1),
      size: ref(2),
      mode: 'infinite',
    }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(2))
    records.shift()
    vi.mocked(file.getFilesWithFallback).mockResolvedValueOnce({ state: false, message: 'failed' } as never)
    await list.beginMutation()([{ id: '1', remove: true }])
    expect(list.items.value.map(getFilesItemId)).toEqual(['2'])
    await list.loadMore()
    expect(list.items.value.map(getFilesItemId)).toEqual(['2', '3', '4'])
  })

  it('销毁列表后迟到的操作不再更新数据', async () => {
    vi.mocked(file.getFilesWithFallback).mockResolvedValue(filesRes([item('1')]))
    const list = scope.run(() => useDriveList({ source: { area: 'all', cid: '0' }, page: ref(1), size: ref(2) }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(1))
    const commit = list.beginMutation()
    scope.stop()
    await expect(commit([{ id: '1', remove: true }])).resolves.toBe(false)
  })

  it('跨页置顶按服务端排序校正并保留无关条目引用', async () => {
    vi.mocked(file.getFilesWithFallback).mockResolvedValue(filesRes([item('1'), item('2')], 3))
    const list = scope.run(() => useDriveList({ source: { area: 'all', cid: '0' }, page: ref(1), size: ref(2) }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(2))
    const untouched = list.items.value[0]
    vi.mocked(file.getFilesWithFallback).mockResolvedValue(filesRes([{ ...item('2'), is_top: 1 }, item('1')], 3))
    await list.beginMutation()([{ id: '2', patch: { is_top: 1 } }])
    expect(list.items.value.map(getFilesItemId)).toEqual(['2', '1'])
    expect(list.items.value[1]).toBe(untouched)
  })

  it('操作完成后忽略此前尚未返回的刷新结果', async () => {
    vi.mocked(file.getFilesWithFallback).mockResolvedValue(filesRes([item('1')]))
    const list = scope.run(() => useDriveList({ source: { area: 'all', cid: '0' }, page: ref(1), size: ref(2) }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(1))
    let resolve!: (value: ReturnType<typeof filesRes>) => void
    vi.mocked(file.getFilesWithFallback).mockReturnValueOnce(new Promise((done) => {
      resolve = done
    }))
    const refreshing = list.refresh()
    vi.mocked(file.getFilesWithFallback).mockResolvedValue(filesRes([{ ...item('1'), m: 1 }]))
    await list.beginMutation()([{ id: '1', patch: { m: 1 } }])
    resolve(filesRes([item('1')]))
    await refreshing
    expect(list.items.value[0]?.m).toBe(1)
  })

  it('搜索末页重命名退出结果后回到有效页', async () => {
    vi.mocked(file.searchFiles).mockResolvedValue(filesRes([item('3')], 3) as never)
    const page = ref(2)
    const list = scope.run(() => useDriveList({
      source: { area: 'search', cid: '0', search: true },
      page,
      size: ref(2),
      filter: { keyword: 'file' },
    }))!
    await vi.waitFor(() => expect(list.items.value.map(getFilesItemId)).toEqual(['3']))
    vi.mocked(file.searchFiles).mockImplementation(async params => filesRes(
      params.offset === 0 ? [item('1'), item('2')] : [],
      2,
    ) as never)
    await list.beginMutation()([{ id: '3', patch: { n: 'renamed' } }])
    expect(page.value).toBe(1)
    expect(list.items.value.map(getFilesItemId)).toEqual(['1', '2'])
  })

  it('将多标签作为一次 AND 搜索请求发送', async () => {
    const page = ref(1)
    const size = ref(20)
    const tags = ref(['tag-b', 'tag-a', 'tag-a'])
    vi.mocked(file.searchFiles).mockResolvedValue(filesRes([item('matched')]) as never)

    const list = scope.run(() => useDriveList({
      source: { area: 'all', cid: '0' },
      page,
      size,
      filter: { tags },
    }))!

    await vi.waitFor(() => expect(list.items.value[0]?.n).toBe('file-matched'))
    expect(file.searchFiles).toHaveBeenCalledTimes(1)
    expect(file.searchFiles).toHaveBeenCalledWith(
      expect.objectContaining({
        file_label: 'tag-a,tag-b',
        offset: 0,
        limit: 20,
      }),
      expect.anything(),
    )
    expect(file.getFilesWithFallback).not.toHaveBeenCalled()
  })

  it('标签结果排序随搜索请求发送且不修改目录排序', async () => {
    const page = ref(1)
    const size = ref(20)
    vi.mocked(file.searchFiles).mockResolvedValue(filesRes([item('matched')]) as never)

    const list = scope.run(() => useDriveList({
      source: { area: 'all', cid: '0' },
      page,
      size,
      filter: { tags: ['tag-a', 'tag-b'] },
    }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(1))

    await list.changeSort('file_size', 1, 0)

    expect(file.setFilesOrder).not.toHaveBeenCalled()
    expect(file.searchFiles).toHaveBeenLastCalledWith(
      expect.objectContaining({
        file_label: 'tag-a,tag-b',
        o: 'file_size',
        asc: 1,
        fc_mix: 0,
      }),
      expect.anything(),
    )
  })

  it('直接暴露归一化 items，并在来源变化时回到第一页', async () => {
    const cid = ref('0')
    const page = ref(2)
    const size = ref(20)
    vi.mocked(file.getFilesWithFallback).mockImplementation(params => Promise.resolve(
      filesRes([item(`${params.cid}-${params.offset}`)], 40),
    ))

    const list = scope.run(() => useDriveList({
      source: { area: 'all', cid },
      page,
      size,
    }))!

    await vi.waitFor(() => expect(list.items.value[0]?.n).toBe('file-0-20'))
    expect(page.value).toBe(2)

    cid.value = '100'

    await vi.waitFor(() => expect(list.items.value[0]?.n).toBe('file-100-0'))
    expect(page.value).toBe(1)
    expect(file.getFilesWithFallback).toHaveBeenLastCalledWith(
      expect.objectContaining({ cid: '100', offset: 0, limit: 20 }),
      expect.anything(),
    )
  })
})
