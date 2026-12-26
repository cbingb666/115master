import type { Share } from '@115master/drive115'
import type { EffectScope } from 'vue'
import { Core } from '@115master/drive115'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { drive115 } from '@/utils/drive115Instance'
import { getFilesItemId } from '@/utils/filesItem'
import { useDriveList } from '../index'

vi.mock('@/utils/drive115Instance', () => ({
  drive115: {
    file: {
      getFilesWithFallback: vi.fn(),
      getFiles: vi.fn(),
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
  it.each(['pagination', 'infinite'] as const)('按文件 ID 定位到目录后续页，保持既有 %s 加载方式', async (mode) => {
    const records = [item('1'), item('2'), item('3'), item('4')]
    vi.mocked(file.getFilesWithFallback).mockImplementation(async params => filesRes(
      records.slice(Number(params.offset), Number(params.offset) + Number(params.limit)),
      records.length,
    ))
    const page = ref(1)
    const list = scope.run(() => useDriveList({ source: { area: 'all', cid: '42' }, page, size: ref(2), mode }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(2))
    expect(await list.locateFile('4', new AbortController().signal)).toBe(true)
    await vi.waitFor(() => expect(list.items.value.map(getFilesItemId)).toContain('4'))
    expect(page.value).toBe(mode === 'pagination' ? 2 : 1)
    expect(list.items.value).toHaveLength(mode === 'pagination' ? 2 : 4)
  })

  it('定位时切换目录不会跳转到旧文件所在页', async () => {
    const page = ref(1)
    const active = ref(true)
    vi.mocked(file.getFilesWithFallback).mockResolvedValueOnce(filesRes([item('1')], 2)).mockResolvedValueOnce(filesRes([item('1'), item('2')], 2))
    const list = scope.run(() => useDriveList({ source: { area: 'all', cid: '42' }, page, size: ref(1), active }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(1))
    const lookup = list.locateFile('2', new AbortController().signal)
    active.value = false
    expect(await lookup).toBe(false)
    expect(page.value).toBe(1)
  })

  it('筛选结果不变时不重新请求，筛选条件改变时仍加载新结果', async () => {
    vi.mocked(file.getFilesWithFallback).mockResolvedValue(filesRes([item('subtitle')]))
    const onPickFile = ref<(() => void) | undefined>(() => {})
    const list = scope.run(() => useDriveList({
      source: { area: 'all', cid: '42' },
      page: ref(1),
      size: ref(20),
      filter: {
        fc: () => onPickFile.value ? '' : 1,
        nf: () => onPickFile.value ? '' : '1',
      },
    }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(1))
    onPickFile.value = () => {}
    await nextTick()
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(1)

    onPickFile.value = undefined
    await vi.waitFor(() => expect(file.getFilesWithFallback).toHaveBeenCalledTimes(2))
    expect(file.getFilesWithFallback).toHaveBeenLastCalledWith(expect.objectContaining({ cid: '42', nf: '1' }), expect.anything())
  })

  it('提升后删除页外的原目录时也校正隐藏父目录当前页的偏移与总数', async () => {
    const records = [item('folder'), item('b'), item('c'), item('d')]
    vi.mocked(file.getFilesWithFallback).mockImplementation(async params => filesRes(
      records.slice(Number(params.offset), Number(params.offset) + Number(params.limit)),
      records.length,
    ))
    const active = ref(true)
    const page = ref(2)
    const list = scope.run(() => useDriveList({ source: { area: 'all', cid: '0' }, page, size: ref(2), active }))!
    await vi.waitFor(() => expect(list.items.value.map(getFilesItemId)).toEqual(['c', 'd']))
    const original = list.items.value[1]
    active.value = false
    records.shift()
    await list.applyMove({ items: [], destination: '0', removed: 'folder' })
    expect(list.items.value).toEqual([original])
    expect(list.items.value[0]).toBe(original)
    expect(list.total.value).toBe(3)
    expect(page.value).toBe(2)
    active.value = true
    await nextTick()
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(2)
    expect(file.getFilesWithFallback).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 2, limit: 2 }), expect.anything())
  })

  it.each([{ suffix: 'mp4' }, { type: '4' }, { tags: ['video'] }])('移动文件时由目标视图的原筛选决定成员，不直接插入不匹配文件：%j', async (filter) => {
    vi.mocked(file.getFilesWithFallback).mockResolvedValue(filesRes([item('video')]))
    vi.mocked(file.searchFiles).mockResolvedValue(filesRes([item('video')]) as never)
    const active = ref(true)
    const list = scope.run(() => useDriveList({ source: { area: 'all', cid: '0' }, page: ref(1), size: ref(20), active, filter }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(1))
    const original = list.items.value[0]
    active.value = false
    await list.applyMove({ items: [{ ...item('text'), n: 'text.txt', cid: '42' }], destination: '0' })
    expect(list.items.value).toEqual([original])
    expect(list.items.value[0]).toBe(original)
    expect(list.total.value).toBe(1)
    const api = filter.tags ? file.searchFiles : file.getFilesWithFallback
    expect(api).toHaveBeenCalledTimes(2)
    expect(api).toHaveBeenLastCalledWith(expect.objectContaining(filter.tags ? { file_label: 'video' } : filter.type ? { type: 4 } : { suffix: 'mp4' }), expect.anything())
    active.value = true
    await nextTick()
    expect(api).toHaveBeenCalledTimes(2)
  })

  it.each(['pagination', 'infinite'] as const)('移动完成时只校正隐藏目标的已加载页，保持原排序和分页：%s', async (mode) => {
    const records = [item('a'), item('b'), item('c'), item('d'), item('e'), item('f')]
    vi.mocked(file.getFilesWithFallback).mockImplementation(async params => ({
      ...filesRes(records.slice(Number(params.offset), Number(params.offset) + Number(params.limit)), records.length),
      order: 'file_name',
      is_asc: 1,
      fc_mix: 1,
    }))
    const active = ref(true)
    const page = ref(mode === 'pagination' ? 2 : 1)
    const list = scope.run(() => useDriveList({ source: { area: 'all', cid: '0' }, page, size: ref(2), mode, active }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(2))
    if (mode === 'infinite')
      await list.loadMore()
    active.value = false
    const original = list.items.value.find(value => getFilesItemId(value) === 'c')
    vi.mocked(file.getFilesWithFallback).mockClear()
    records.unshift(item('new'))
    await list.applyMove({ items: [{ ...item('new'), cid: '42' }], destination: '0' })
    expect(list.items.value.map(getFilesItemId)).toEqual(mode === 'pagination' ? ['b', 'c'] : ['new', 'a', 'b', 'c'])
    expect(list.items.value[list.items.value.length - 1]).toBe(original)
    expect(list.total.value).toBe(7)
    expect(page.value).toBe(mode === 'pagination' ? 2 : 1)
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(mode === 'pagination' ? 1 : 2)
    expect(file.getFilesWithFallback).toHaveBeenLastCalledWith(expect.objectContaining({ cid: '0', offset: 2, limit: 2, o: 'file_name', asc: 1, fc_mix: 1 }), expect.anything())
    active.value = true
    await nextTick()
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(mode === 'pagination' ? 1 : 2)
    expect(list.loading.value).toBe(false)
    expect(list.refreshing.value).toBe(false)
  })

  it('隐藏目标校正完成后，再次离开仍取消普通加载更多并拒绝迟到页面', async () => {
    vi.mocked(file.getFilesWithFallback).mockResolvedValue(filesRes([item('1'), item('2')], 4))
    const active = ref(true)
    const list = scope.run(() => useDriveList({
      source: { area: 'all', cid: '0' },
      page: ref(1),
      size: ref(2),
      mode: 'infinite',
      active,
    }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(2))
    active.value = false
    vi.mocked(file.getFilesWithFallback).mockResolvedValueOnce(filesRes([item('new'), item('1')], 5))
    await list.applyMove({ items: [{ ...item('new'), cid: '42' }], destination: '0' })
    expect(list.items.value.map(getFilesItemId)).toEqual(['new', '1'])
    active.value = true
    await nextTick()
    const previous = list.items.value
    let resolve!: (value: ReturnType<typeof filesRes>) => void
    vi.mocked(file.getFilesWithFallback).mockReturnValueOnce(new Promise((done) => {
      resolve = done
    }))
    const pending = list.loadMore()
    const signal = vi.mocked(file.getFilesWithFallback).mock.lastCall?.[1]
    expect(list.loadingMore.value).toBe(true)
    active.value = false
    resolve(filesRes([item('2'), item('3')], 5))
    const accepted = await pending
    expect(signal?.aborted).toBe(true)
    expect(accepted).toBe(false)
    expect(list.items.value).toBe(previous)
    expect(list.items.value.map(getFilesItemId)).toEqual(['new', '1'])
    expect(list.loadingMore.value).toBe(false)
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(3)
  })

  it.each(['pagination', 'infinite'] as const)('向已完整加载的隐藏父目录移动文件时按原排序合入，保留无关条目：%s', async (mode) => {
    vi.mocked(file.getFilesWithFallback).mockResolvedValue(filesRes([
      { ...item('folder'), fc: 0, cid: 'folder', pid: '0', t: 5 },
      { ...item('old'), cid: '0', t: 10 },
    ]))
    const active = ref(true)
    const list = scope.run(() => useDriveList({
      source: { area: 'all', cid: '0' },
      page: ref(1),
      size: ref(20),
      mode,
      active,
    }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(2))
    const original = [...list.items.value]
    active.value = false
    const move = { items: [{ ...item('new'), cid: '42', t: 20 }], destination: '0' }
    await list.applyMove(move)
    await list.applyMove(move)
    expect(list.items.value.map(getFilesItemId)).toEqual(['folder', 'new', 'old'])
    expect(list.items.value[0]).toBe(original[0])
    expect(list.items.value[2]).toBe(original[1])
    expect(list.items.value[1]).toMatchObject({ cid: '0', pid: '0' })
    expect(list.total.value).toBe(3)
    active.value = true
    await nextTick()
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(1)
  })

  it('历史会话暂停后保留已加载列表，恢复只读取原数据', async () => {
    vi.mocked(file.getFilesWithFallback).mockResolvedValue(filesRes([item('1'), item('2')], 4))
    const active = ref(true)
    const cid = ref('0')
    const list = scope.run(() => useDriveList({
      source: { area: 'all', cid },
      page: ref(1),
      size: ref(2),
      mode: 'infinite',
      active,
    }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(2))
    const previous = list.items.value

    active.value = false
    await nextTick()
    await expect(list.refresh()).resolves.toBe(false)
    await expect(list.loadMore()).resolves.toBe(false)
    cid.value = '10'
    await nextTick()
    expect(list.items.value).toBe(previous)
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(1)

    active.value = true
    await nextTick()
    expect(list.items.value).toBe(previous)
    expect(list.loading.value).toBe(false)
    expect(list.refreshing.value).toBe(false)
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(1)

    await list.refresh()
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(2)
    expect(file.getFilesWithFallback).toHaveBeenLastCalledWith(
      expect.objectContaining({ cid: '10' }),
      expect.anything(),
    )
  })

  it.each(['refresh', 'loadMore'] as const)('历史会话暂停时取消 %s 并忽略恢复后的迟到响应', async (method) => {
    vi.mocked(file.getFilesWithFallback).mockResolvedValue(filesRes([item('1'), item('2')], 4))
    const active = ref(true)
    const list = scope.run(() => useDriveList({
      source: { area: 'all', cid: '0' },
      page: ref(1),
      size: ref(2),
      mode: 'infinite',
      active,
    }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(2))
    const previous = list.items.value
    let resolve!: (value: ReturnType<typeof filesRes>) => void
    vi.mocked(file.getFilesWithFallback).mockReturnValueOnce(new Promise((done) => {
      resolve = done
    }))
    const pending = list[method]()
    const signal = vi.mocked(file.getFilesWithFallback).mock.lastCall?.[1]

    active.value = false
    expect(signal?.aborted).toBe(true)
    expect(list.loading.value).toBe(false)
    expect(list.refreshing.value).toBe(false)
    expect(list.loadingMore.value).toBe(false)
    active.value = true
    resolve(filesRes([item('3'), item('4')], 4))

    await expect(pending).resolves.toBe(false)
    await nextTick()
    expect(list.items.value).toBe(previous)
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(2)
  })

  it.each([false, true])('历史会话重查离开前的变更（响应前已恢复：%s）', async (restored) => {
    const records = [item('1'), item('2'), item('3'), item('4')]
    vi.mocked(file.getFilesWithFallback).mockImplementation(async ({ offset, limit }) => filesRes(
      records.slice(offset, offset + Number(limit)),
      records.length,
    ))
    const active = ref(true)
    const list = scope.run(() => useDriveList({
      source: { area: 'all', cid: '0' },
      page: ref(1),
      size: ref(2),
      mode: 'infinite',
      active,
    }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(2))
    await list.loadMore()
    const selected = list.items.value[1]
    const commit = list.beginMutation()

    active.value = false
    if (restored) {
      active.value = true
      await nextTick()
    }
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(2)
    records[2] = { ...records[2]!, n: 'server-name.mp4' }
    await expect(commit([{ id: '3', patch: { n: 'local-name.mp4' } }])).resolves.toBe(false)
    if (!restored) {
      expect(list.items.value[2]?.n).toBe('file-3')
      expect(file.getFilesWithFallback).toHaveBeenCalledTimes(2)
      active.value = true
    }

    await vi.waitFor(() => expect(list.items.value[2]?.n).toBe('server-name.mp4'))
    expect(list.items.value.map(getFilesItemId)).toEqual(['1', '2', '3', '4'])
    expect(list.items.value[1]).toBe(selected)
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(4)
    expect(vi.mocked(file.getFilesWithFallback).mock.calls.slice(2).map(([params]) => params.offset)).toEqual([0, 2])
  })

  it('历史会话暂停时的空操作不触发重查', async () => {
    vi.mocked(file.getFilesWithFallback).mockResolvedValue(filesRes([item('1'), item('2')]))
    const active = ref(true)
    const list = scope.run(() => useDriveList({
      source: { area: 'all', cid: '0' },
      page: ref(1),
      size: ref(20),
      active,
    }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(2))
    const previous = list.items.value
    const commit = list.beginMutation()

    active.value = false
    await expect(commit([])).resolves.toBe(false)
    active.value = true
    await nextTick()

    expect(list.items.value).toBe(previous)
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(1)
    await expect(list.beginMutation()([{ id: '1', patch: { m: 1 } }])).resolves.toBe(true)
    expect(list.items.value[0]).toMatchObject({ n: 'file-1', m: 1 })
  })

  it.each([false, true])('历史会话恢复后重查已完成的创建类操作（响应前已恢复：%s）', async (restored) => {
    vi.mocked(file.getFilesWithFallback).mockResolvedValue(filesRes([item('1')]))
    const active = ref(true)
    const list = scope.run(() => useDriveList({
      source: { area: 'all', cid: '0' },
      page: ref(1),
      size: ref(20),
      active,
    }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(1))
    const previous = list.items.value
    const complete = list.beginRefresh()

    active.value = false
    if (restored) {
      active.value = true
      await nextTick()
    }
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(1)

    vi.mocked(file.getFilesWithFallback).mockResolvedValue(filesRes([item('1'), item('2')]))
    await expect(complete()).resolves.toBe(false)
    if (!restored) {
      expect(list.items.value).toBe(previous)
      expect(file.getFilesWithFallback).toHaveBeenCalledTimes(1)
      active.value = true
    }
    await vi.waitFor(() => expect(list.items.value.map(getFilesItemId)).toEqual(['1', '2']))
    expect(list.items.value[0]).toBe(previous[0])
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(2)

    active.value = false
    active.value = true
    await nextTick()
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(2)
  })

  it('确认创建后的重查被离开打断时，恢复历史会话后继续重查', async () => {
    vi.mocked(file.getFilesWithFallback).mockResolvedValue(filesRes([item('1')]))
    const active = ref(true)
    const list = scope.run(() => useDriveList({
      source: { area: 'all', cid: '0' },
      page: ref(1),
      size: ref(20),
      active,
    }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(1))
    const complete = list.beginRefresh()
    let finishRefresh!: (result: ReturnType<typeof filesRes>) => void
    vi.mocked(file.getFilesWithFallback).mockReturnValueOnce(new Promise((resolve) => {
      finishRefresh = resolve
    }))

    const pending = complete()
    const signal = vi.mocked(file.getFilesWithFallback).mock.lastCall?.[1]
    active.value = false
    expect(signal?.aborted).toBe(true)
    finishRefresh(filesRes([item('1')]))
    await expect(pending).resolves.toBe(false)

    vi.mocked(file.getFilesWithFallback).mockResolvedValue(filesRes([item('1'), item('2')]))
    active.value = true
    await vi.waitFor(() => expect(list.items.value.map(getFilesItemId)).toEqual(['1', '2']))
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(3)
  })

  it.each(['success', 'failure', 'restored-failure'] as const)('首次请求未完成时离开，原请求 %s 后恢复不发起新请求', async (outcome) => {
    let resolve!: (value: ReturnType<typeof filesRes>) => void
    let reject!: (cause: Error) => void
    vi.mocked(file.getFilesWithFallback)
      .mockResolvedValue(filesRes([item('unexpected')]))
      .mockReturnValueOnce(new Promise((done, fail) => {
        resolve = done
        reject = fail
      }))
    const active = ref(true)
    const list = scope.run(() => useDriveList({
      source: { area: 'all', cid: '0' },
      page: ref(1),
      size: ref(20),
      active,
    }))!
    const signal = vi.mocked(file.getFilesWithFallback).mock.lastCall?.[1]
    expect(list.loading.value).toBe(true)

    active.value = false
    expect(signal?.aborted).toBe(false)
    if (outcome === 'restored-failure')
      active.value = true
    if (outcome === 'success')
      resolve(filesRes([item('1')]))
    if (outcome !== 'success')
      reject(new Core.Drive115Error('连接失败', Core.Drive115ErrorCode.NetworkError, { retryable: true }))
    await vi.waitFor(() => expect(list.loading.value).toBe(false))
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(1)
    expect(list.items.value.map(getFilesItemId)).toEqual(outcome === 'success' ? ['1'] : [])
    expect(list.error.value?.message).toBe(outcome === 'success' ? undefined : '连接失败')

    active.value = true
    await nextTick()
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(1)
    expect(list.loading.value).toBe(false)
  })

  it('排序保存期间离开并返回时保留原列表和页码', async () => {
    vi.mocked(file.getFilesWithFallback).mockResolvedValue(filesRes([item('3'), item('4')], 4))
    const active = ref(true)
    const page = ref(2)
    const list = scope.run(() => useDriveList({
      source: { area: 'all', cid: '0' },
      page,
      size: ref(2),
      active,
    }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(2))
    const previous = list.items.value
    let resolve!: (value: Awaited<ReturnType<typeof file.setFilesOrder>>) => void
    vi.mocked(file.setFilesOrder).mockReturnValueOnce(new Promise((done) => {
      resolve = done
    }))
    const sorting = list.changeSort('file_size', 1, 0)

    active.value = false
    active.value = true
    resolve({ state: true } as Awaited<ReturnType<typeof file.setFilesOrder>>)

    await expect(sorting).resolves.toBe(false)
    await nextTick()
    expect(list.items.value).toBe(previous)
    expect(page.value).toBe(2)
    expect(list.order.value).toBe('user_ptime')
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(1)
  })

  it.each([false, true])('连续目录排序按意图顺序保存并应用最后一次排序（首次写入失败：%s）', async (fails) => {
    let persistedOrder = 'user_ptime'
    vi.mocked(file.getFilesWithFallback).mockImplementation(async (params) => {
      const effectiveOrder = params.o ?? persistedOrder
      const order = effectiveOrder === 'file_name' || effectiveOrder === 'file_size' ? effectiveOrder : 'user_ptime'
      return { ...filesRes([item(order)]), order }
    })
    let finishFirst!: () => void
    let finishLatest!: () => void
    const latestResponse = new Promise<void>((resolve) => {
      finishLatest = resolve
    })
    const saved = { state: true, code: 0, message: '' }
    vi.mocked(file.setFilesOrder)
      .mockImplementationOnce(params => new Promise((resolve, reject) => {
        finishFirst = () => {
          if (fails) {
            reject(new Error('首次保存失败'))
            return
          }
          persistedOrder = params.user_order
          resolve(saved)
        }
      }))
      .mockImplementationOnce(async (params) => {
        await latestResponse
        persistedOrder = params.user_order
        return saved
      })
    const page = ref(2)
    const list = scope.run(() => useDriveList({
      source: { area: 'all', cid: '42' },
      page,
      size: ref(2),
    }))!
    await vi.waitFor(() => expect(list.order.value).toBe('user_ptime'))

    const first = list.changeSort('file_size', 1, 0)
    const latest = list.changeSort('file_name', 0, 1)
    const results = Promise.allSettled([first, latest])
    const writesBeforeFirstFinished = vi.mocked(file.setFilesOrder).mock.calls.length
    finishFirst()
    await vi.waitFor(() => expect(file.setFilesOrder).toHaveBeenCalledTimes(2))
    finishLatest()

    const [firstResult, latestResult] = await results
    expect(latestResult).toEqual({ status: 'fulfilled', value: true })
    expect(writesBeforeFirstFinished).toBe(1)
    expect(firstResult).toEqual({ status: 'fulfilled', value: false })
    expect(file.setFilesOrder).toHaveBeenNthCalledWith(1, { file_id: '42', user_order: 'file_size', user_asc: 1, fc_mix: 0 })
    expect(file.setFilesOrder).toHaveBeenNthCalledWith(2, { file_id: '42', user_order: 'file_name', user_asc: 0, fc_mix: 1 })
    expect(persistedOrder).toBe('file_name')
    expect(list.order.value).toBe('file_name')
    expect(list.items.value.map(getFilesItemId)).toEqual(['file_name'])
    expect(page.value).toBe(1)
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(2)
    expect(file.getFilesWithFallback).toHaveBeenLastCalledWith(
      expect.objectContaining({ cid: '42', offset: 0, o: 'file_name', asc: 0, fc_mix: 1 }),
      expect.anything(),
    )
  })

  it('局部更新名称和收藏时保留无关条目且不重新请求列表', async () => {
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
    let original = [item('1')]
    const destination = [item('2')]
    vi.mocked(file.getFilesWithFallback).mockImplementation(async ({ cid }) => filesRes(cid === '0' ? original : destination))
    const cid = ref('0')
    const list = scope.run(() => useDriveList({
      source: { area: 'all', cid },
      page: ref(1),
      size: ref(20),
    }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(1))
    const commit = list.beginMutation()
    cid.value = '10'
    await vi.waitFor(() => expect(list.items.value.map(getFilesItemId)).toEqual(['2']))
    original = []
    await expect(commit([{ id: '1', remove: true }])).resolves.toBe(false)
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(2)
    expect(list.items.value.map(getFilesItemId)).toEqual(['2'])

    cid.value = '0'
    await nextTick()
    await vi.waitFor(() => expect(list.loading.value).toBe(false))
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(3)
    expect(list.items.value).toEqual([])
  })

  it.each([
    { area: 'star', tags: [], star: '', patch: { m: 0 as const } },
    { area: 'all', tags: [], star: '1', patch: { m: 0 as const } },
    { area: 'all', tags: ['a'], star: '', patch: { fl: [] } },
  ])('更新后退出当前筛选：$area / $tags', async ({ area, tags, star, patch }) => {
    const response = filesRes([{ ...item('1'), m: 1, star_time: 2 }, { ...item('2'), star_time: 1 }])
    if (area === 'star')
      vi.mocked(file.getFiles).mockResolvedValueOnce({ ...response, order: 'star_time' })
    vi.mocked(file.getFilesWithFallback).mockResolvedValue(response)
    vi.mocked(file.searchFiles).mockResolvedValue(response as never)
    const list = scope.run(() => useDriveList({
      source: { area, cid: '0', search: area === 'search' },
      page: ref(1),
      size: ref(20),
      filter: { tags, star },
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
    if (area === 'star')
      vi.mocked(file.getFiles).mockResolvedValueOnce({ ...filesRes([{ ...item('1'), star_time: 1 }]), order: 'star_time' })
    const list = scope.run(() => useDriveList({
      source: { area, cid: '0', search },
      page: ref(1),
      size: ref(20),
      filter: { keyword: search ? 'file' : '' },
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

  it.each(['pagination', 'infinite'] as const)('后续页与取消收藏补页保留当前目录筛选：%s', async (mode) => {
    const records = ['1', '2', '3', '4', '5'].map(id => ({ ...item(id), m: 1 as const }))
    vi.mocked(file.getFilesWithFallback).mockImplementation(params => Promise.resolve(
      filesRes(records.slice(params.offset, Number(params.offset) + Number(params.limit)), records.length),
    ))
    const page = ref(1)
    const list = scope.run(() => useDriveList({
      source: { area: 'all', cid: '42' },
      page,
      size: ref(2),
      mode,
      filter: { star: '1', type: '4' },
    }))!
    await vi.waitFor(() => expect(list.items.value.map(getFilesItemId)).toEqual(['1', '2']))
    if (mode === 'infinite') {
      await list.loadMore()
    }
    else {
      list.changePage(2)
      await vi.waitFor(() => expect(list.items.value.map(getFilesItemId)).toEqual(['3', '4']))
    }
    const filters = { cid: '42', star: 1, cur: 1, type: 4, limit: 2 }
    expect(file.getFilesWithFallback).toHaveBeenLastCalledWith(expect.objectContaining({ ...filters, offset: 2 }), expect.anything())
    const removed = list.items.value[0]!
    records.splice(records.findIndex(record => getFilesItemId(record) === getFilesItemId(removed)), 1)
    vi.mocked(file.getFilesWithFallback).mockClear()
    await list.beginMutation()([{ id: getFilesItemId(removed), patch: { m: 0 } }])
    expect(list.total.value).toBe(4)
    expect(list.items.value.map(getFilesItemId)).toEqual(mode === 'infinite' ? ['2', '3', '4', '5'] : ['4', '5'])
    const offsets = vi.mocked(file.getFilesWithFallback).mock.calls.map(([params]) => params.offset)
    expect(offsets).toEqual(mode === 'infinite' ? [0, 2] : [2])
    for (const [params] of vi.mocked(file.getFilesWithFallback).mock.calls)
      expect(params).toMatchObject(filters)
  })

  it.each([false, true])('分页末页删除或取消收藏后退到有效页：%s', async (starred) => {
    const records = [item('1'), item('2'), item('3')]
    vi.mocked(file.getFilesWithFallback).mockImplementation(params => Promise.resolve(
      filesRes(records.slice(params.offset, Number(params.offset) + Number(params.limit)), records.length),
    ))
    const page = ref(2)
    const list = scope.run(() => useDriveList({ source: { area: 'all', cid: '0' }, page, size: ref(2), filter: { star: starred ? '1' : '' } }))!
    await vi.waitFor(() => expect(list.items.value.map(getFilesItemId)).toEqual(['3']))
    records.pop()
    await list.beginMutation()([{ id: '3', ...(starred ? { patch: { m: 0 as const } } : { remove: true }) }])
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

  it('搜索排序保留筛选并回到第一页，不修改所在目录的排序偏好', async () => {
    const page = ref(2)
    vi.mocked(file.searchFiles).mockResolvedValue(filesRes([item('matched')], 83) as never)
    const list = scope.run(() => useDriveList({
      source: { area: 'search', cid: '42', search: true },
      page,
      size: ref(80),
      filter: { keyword: '旅行', tags: ['travel'], type: '2', date: '2026-10' },
    }))!
    await vi.waitFor(() => expect(list.items.value).toHaveLength(1))
    await list.changeSort('file_size', 0, 1)
    expect(page.value).toBe(1)
    expect(file.setFilesOrder).not.toHaveBeenCalled()
    expect(file.searchFiles).toHaveBeenLastCalledWith(expect.objectContaining({
      cid: '42',
      search_value: '旅行',
      file_label: 'travel',
      type: 2,
      date: '2026-10',
      offset: 0,
      o: 'file_size',
      asc: 0,
      fc_mix: 1,
    }), expect.anything())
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

it('preview snapshots reuse loaded infinite pages and never change the list page', async () => {
  vi.mocked(file.getFilesWithFallback).mockImplementation(async params => filesRes(
    Number(params.offset) === 0 ? [item('1'), item('2')] : [item('3'), item('4')],
    6,
  ))
  const page = ref(1)
  const list = scope.run(() => useDriveList({ source: { area: 'all', cid: '42' }, page, size: ref(2), mode: 'infinite' }))!
  await vi.waitFor(() => expect(list.items.value).toHaveLength(2))
  await list.loadMore()
  const preview = list.createImagePreviewSource(list.items.value[2]!)
  expect(preview.initialPage).toBe(2)
  await expect(preview.load(-1, new AbortController().signal)).resolves.toMatchObject({ page: 1 })
  expect(file.getFiles).not.toHaveBeenCalled()
  expect(file.getFilesWithFallback).toHaveBeenCalledTimes(2)
  expect(page.value).toBe(1)
  expect(list.items.value).toHaveLength(4)
})

it('deactivating the list invalidates its preview snapshot immediately', async () => {
  vi.mocked(file.getFilesWithFallback).mockResolvedValue(filesRes([item('1'), item('2')], 4))
  const active = ref(true)
  const list = scope.run(() => useDriveList({ source: { area: 'all', cid: '42' }, page: ref(1), size: ref(2), active }))!
  await vi.waitFor(() => expect(list.items.value).toHaveLength(2))
  const preview = list.createImagePreviewSource(list.items.value[0]!)
  active.value = false
  expect(preview.signal.aborted).toBe(true)
  await expect(preview.load(1, new AbortController().signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(file.getFiles).not.toHaveBeenCalled()
})

it('reuses preview counting metadata until the list is refreshed', async () => {
  const records = ['1', '2', '3', '4'].map(id => ({ ...item(id), u: `https://example.test/${id}.jpg` }))
  const respond = async (params: { offset: number, limit: number }) => filesRes(
    records.slice(params.offset, params.offset + params.limit),
    records.length,
  )
  vi.mocked(file.getFilesWithFallback).mockImplementation(respond)
  vi.mocked(file.getFiles).mockImplementation(respond)
  const list = scope.run(() => useDriveList({ source: { area: 'all', cid: '42' }, page: ref(1), size: ref(2) }))!
  await vi.waitFor(() => expect(list.items.value).toHaveLength(2))

  const first = list.createImagePreviewSource(list.items.value[0]!)
  await first.prepareImagePositions?.()
  expect(first.getImagePosition?.('1')).toMatchObject({ index: 1, total: 4 })
  expect(file.getFiles).toHaveBeenCalledTimes(1)
  expect(list.items.value).toHaveLength(2)
  first.dispose()

  const reopened = list.createImagePreviewSource(list.items.value[0]!)
  await reopened.prepareImagePositions?.()
  expect(reopened.getImagePosition?.('1')).toMatchObject({ index: 1, total: 4 })
  expect(reopened.getImagePosition?.('2')).toMatchObject({ index: 2, total: 4 })
  expect(file.getFiles).toHaveBeenCalledTimes(1)

  const selected = list.items.value[0]!
  const [moved] = records.splice(1, 1)
  records.splice(2, 0, moved!)
  await list.refresh()
  expect(reopened.signal.aborted).toBe(true)
  expect(list.items.value[0]).toBe(selected)
  const reordered = list.createImagePreviewSource(selected)
  await reordered.prepareImagePositions?.()
  expect(reordered.getImagePosition?.('2')).toMatchObject({ index: 3, total: 4 })
  expect(file.getFiles).toHaveBeenCalledTimes(2)

  records.push({ ...item('5'), u: 'https://example.test/5.jpg' })
  await list.refresh()
  expect(reordered.signal.aborted).toBe(true)
  const refreshed = list.createImagePreviewSource(list.items.value[0]!)
  await refreshed.prepareImagePositions?.()
  expect(refreshed.getImagePosition?.('1')).toMatchObject({ index: 1, total: 5 })
  expect(file.getFiles).toHaveBeenCalledTimes(3)
})

it.each([false, true])('无限滚动删除整页后仅移除越界空尾页，仍有未加载文件=%s', async (more) => {
  const records = ['a', 'b', 'c', 'd', 'e', 'f', ...(more ? ['g', 'h'] : [])].map(item)
  const load = vi.mocked(file.getFilesWithFallback).mockImplementation(async params =>
    filesRes(records.slice(Number(params.offset), Number(params.offset) + Number(params.limit)), records.length))
  const list = scope.run(() => useDriveList({
    source: { area: 'all', cid: '0' },
    page: ref(1),
    size: ref(2),
    mode: 'infinite',
  }))!
  await vi.waitFor(() => expect(list.items.value).toHaveLength(2))
  await list.loadMore()
  await list.loadMore()
  const removed = records.splice(4, 2)
  await list.beginMutation()(removed.map(record => ({ id: getFilesItemId(record), remove: true })))
  expect(list.items.value).toEqual(records)
  load.mockClear()
  await list.refresh()
  await list.refresh()
  expect(load.mock.calls.map(([args]) => args.offset)).toEqual(more ? [0, 2, 4, 0, 2, 4] : [0, 2, 0, 2])
})
