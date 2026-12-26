// @vitest-environment jsdom

import type { Share } from '@115master/drive115'
import type { Pinia } from 'pinia'
import { useStorage } from '@vueuse/core'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createDriveHistory } from '@/app/driveHistory'
import { useDriveView } from '@/gallery/useDriveView'
import { useDriveListMode } from '@/hooks/useDriveListMode'
import { useFilePageSize } from '@/hooks/useFilePageSize'
import { historyAccount, historyProgress } from '@/pages/video/data/historyAccount'
import { historyPrivacy } from '@/pages/video/data/historyPrivacy'
import { drive115 } from '@/utils/drive115Instance'
import { createDriveSession } from '../index'

vi.mock('@/utils/drive115Instance', () => ({
  drive115: {
    file: {
      getFilesWithFallback: vi.fn(),
      getFiles: vi.fn(),
      searchFiles: vi.fn(),
      setFilesOrder: vi.fn(),
    },
    tag: { getLabels: vi.fn() },
  },
}))

const scopes: ReturnType<typeof effectScope>[] = []
let pinia: Pinia

function files(data: Share.Entity.FilesItem[], count = data.length): Awaited<ReturnType<typeof drive115.file.getFilesWithFallback>> {
  return {
    state: true,
    code: 0,
    message: '',
    count,
    file_count: count,
    folder_count: 0,
    offset: 0,
    cur: 1,
    data,
    path: [],
    order: 'user_ptime',
    is_asc: 0,
    fc_mix: 0,
  }
}

beforeEach(() => {
  pinia = createPinia()
  setActivePinia(pinia)
  localStorage.clear()
  localStorage.setItem('115Master_file_page_size', '2')
  vi.clearAllMocks()
  const response = files([{
    fc: 1,
    fid: '1',
    cid: '0',
    pid: '0',
    n: '文件一',
    ns: '文件一',
    pc: 'one',
    m: 0,
    s: 1,
    t: 0,
    tu: 0,
    play_long: 0,
    current_time: 0,
    sha: '',
    iv: 0,
    ico: 'txt',
    is_top: 0,
    star_time: 1,
    u: '',
    score: 0,
  }], 20)
  vi.mocked(drive115.file.getFilesWithFallback).mockResolvedValue(response)
  vi.mocked(drive115.file.getFiles).mockResolvedValue({ ...response, count: response.data.length, is_asc: 0, order: 'star_time' })
  vi.mocked(drive115.file.searchFiles).mockResolvedValue({ ...response, order: 'file_name' })
  vi.mocked(drive115.file.setFilesOrder).mockResolvedValue({ state: true, code: 0, message: '' })
  vi.mocked(drive115.tag.getLabels).mockResolvedValue({ state: true, code: 0, message: '', data: { list: [] } })
})

afterEach(() => {
  scopes.splice(0).forEach(scope => scope.stop())
  historyProgress.value = undefined
  historyAccount.value = undefined
  disposePinia(pinia)
  localStorage.clear()
})

async function setup(path = '/drive/42?page=3') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ name: 'drive', path: '/drive/:area?/:cid?', component: {} }],
  })
  await router.push(path)
  const scope = effectScope()
  scopes.push(scope)
  const history = scope.run(() => createDriveHistory(router))!
  const store = scope.run(() => createDriveSession(history.current.value!, router))!
  await vi.waitFor(() => expect(store.items).toHaveLength(1))
  return { router, history, store, scope }
}

it('一次清除类型和标签筛选并回到第一页，保留目录及无关查询', async () => {
  const { store, router, history, scope } = await setup('/drive/42?type=2&tags=tag&page=3&keep=value')
  store.selection.radio(store.items[0]!)
  vi.mocked(drive115.file.getFilesWithFallback).mockClear()
  vi.mocked(drive115.file.searchFiles).mockClear()

  await store.clearFilters()
  const cleared = scope.run(() => createDriveSession(history.current.value!, router))!
  await vi.waitFor(() => {
    expect(cleared.query.type).toBe('')
    expect(cleared.tagIds).toEqual([])
    expect(cleared.query.page).toBe(1)
    expect(cleared.loading).toBe(false)
  })

  expect(router.currentRoute.value.path).toBe('/drive/42')
  expect(router.currentRoute.value.query).toEqual({ keep: 'value' })
  expect(store.selection.count).toBe(0)
  expect(cleared.items).toHaveLength(1)
  expect(drive115.file.searchFiles).not.toHaveBeenCalled()
  expect(drive115.file.getFilesWithFallback).toHaveBeenCalledOnce()
  expect(drive115.file.getFilesWithFallback).toHaveBeenCalledWith(
    expect.objectContaining({ cid: '42', offset: 0 }),
    expect.anything(),
  )
})

it('搜索中移除单项筛选时保留关键词、范围和其他筛选，并回到第一页', async () => {
  const { store, router } = await setup('/drive/search/42?keyword=旅行&type=2&tags=travel&date=2026-10&suffix=png&page=3')
  expect(store.path[0]?.name).toBe('搜索: 旅行')
  store.selection.radio(store.items[0]!)

  await store.clearFilters('type')

  expect(router.currentRoute.value.path).toBe('/drive/search/42')
  expect(router.currentRoute.value.query).toEqual({ keyword: '旅行', tags: 'travel', date: '2026-10', suffix: 'png' })
  expect(store.selection.count).toBe(0)
})

it('刷新替换已选文件的数据后清除旧选择，避免操作不可见的旧条目', async () => {
  const { store } = await setup('/drive/42')
  store.selection.radio(store.items[0]!)
  vi.mocked(drive115.file.getFilesWithFallback).mockResolvedValue(files([
    { ...store.items[0]!, n: '重命名后的文件', ns: '重命名后的文件' },
  ]))

  await store.refresh()

  expect(store.items.map(item => item.n)).toEqual(['重命名后的文件'])
  expect(store.selection.values).toEqual([])
})

it.each(['type', 'suffix', 'star', 'page'] as const)('查询 %s 改变时立即清除原选择，不等待新列表返回', async (field) => {
  const { store } = await setup('/drive/42')
  store.selection.radio(store.items[0]!)

  if (field === 'page')
    store.changePage(2)
  else
    store.query[field] = field === 'type' ? '2' : field === 'star' ? '1' : 'jpg'

  expect(store.selection.values).toEqual([])
  await nextTick()
})

it('刷新后已不在列表中的文件不再保留选择', async () => {
  const { store } = await setup('/drive/42')
  store.selection.radio(store.items[0]!)
  vi.mocked(drive115.file.getFilesWithFallback).mockResolvedValue(files([]))

  await store.refresh()

  expect(store.items).toEqual([])
  expect(store.selection.values).toEqual([])
})

it.each(['未变化', '失败'])('刷新%s时保留仍在列表中的选择', async (result) => {
  const { store } = await setup('/drive/42')
  const selected = store.items[0]!
  store.selection.radio(selected)
  if (result === '失败')
    vi.mocked(drive115.file.getFilesWithFallback).mockRejectedValue(new Error('网络不可用'))
  else
    vi.mocked(drive115.file.getFilesWithFallback).mockResolvedValue(files([{ ...selected }]))

  await store.refresh()

  expect(store.items[0]).toBe(selected)
  expect(store.selection.values).toEqual([selected])
  expect(store.selection.has(store.items[0]!)).toBe(true)
})

it('无限加载追加文件时保留前面已选的条目', async () => {
  localStorage.setItem('115Master_drive_list_load_mode', 'infinite')
  const { store } = await setup('/drive/42')
  const selected = store.items.find(item => item.fc === 1)!
  store.selection.radio(selected)
  vi.mocked(drive115.file.getFilesWithFallback).mockResolvedValue(files([
    { ...selected, fid: '2', n: '文件二', ns: '文件二' },
  ], 3))

  await store.loadMore()

  expect(store.items.map(item => item.n)).toEqual(['文件一', '文件二'])
  expect(store.selection.values).toEqual([selected])
  expect(store.selection.has(store.items[0]!)).toBe(true)
})

it('排序重载后不保留原选择', async () => {
  const { store } = await setup('/drive/42')
  store.selection.radio(store.items[0]!)

  await store.changeSort('file_size', 1, 0)

  expect(store.items).toHaveLength(1)
  expect(store.selection.values).toEqual([])
})

it('通过 URL 替换查询后清除旧选择', async () => {
  const { store, router } = await setup('/drive/42')
  store.selection.radio(store.items[0]!)

  await router.replace('/drive/42?type=2&suffix=jpg&page=2')

  expect(store.query).toMatchObject({ type: '2', suffix: 'jpg', page: 2 })
  expect(store.selection.values).toEqual([])
})

it('后退恢复历史会话时保留该会话的有效选择', async () => {
  const { store, router } = await setup('/drive/42')
  const selected = store.items[0]!
  store.selection.radio(selected)
  await router.push('/drive/99')
  expect(store.active).toBe(false)

  router.back()

  await vi.waitFor(() => expect(store.active).toBe(true))
  expect(store.selection.values).toEqual([selected])
  expect(store.selection.has(store.items[0]!)).toBe(true)
})

it('第三页调整每页数量时只加载一次新的第一页，并同步地址', async () => {
  const { store, router } = await setup()
  expect(drive115.file.getFilesWithFallback).toHaveBeenCalledTimes(1)

  store.changeSize(3)

  await vi.waitFor(() => {
    expect(router.currentRoute.value.query.page).toBeUndefined()
    expect(store.query.page).toBe(1)
    expect(store.query.size).toBe(3)
    expect(store.loading).toBe(false)
  })
  expect(drive115.file.getFilesWithFallback).toHaveBeenCalledTimes(2)
  expect(drive115.file.getFilesWithFallback).toHaveBeenLastCalledWith(
    expect.objectContaining({ cid: '42', offset: 0, limit: 3 }),
    expect.anything(),
  )
})

it('返回缓存页同步最新布局，分页和加载模式保留原值', async () => {
  const { store, router, scope } = await setup('/drive/42')
  const settings = scope.run(() => ({
    mode: useDriveListMode(),
    size: useFilePageSize(),
    view: useStorage<'list' | 'card'>('115Master_drive_view_type', 'card'),
  }))!

  settings.mode.value = 'infinite'
  settings.size.value = 5
  settings.view.value = 'list'
  await vi.waitFor(() => {
    expect(store.mode).toBe('infinite')
    expect(store.query.size).toBe(5)
    expect(store.viewType).toBe('list')
  })
  await router.push('/drive/99')
  settings.mode.value = 'pagination'
  settings.size.value = 7
  settings.view.value = 'card'
  await nextTick()
  const requests = vi.mocked(drive115.file.getFilesWithFallback).mock.calls.length
  const returned = new Promise<void>((resolve) => {
    const remove = router.afterEach(() => {
      remove()
      resolve()
    })
  })

  router.back()
  await returned
  await nextTick()

  expect(store.active).toBe(true)
  expect(store.mode).toBe('infinite')
  expect(store.query.size).toBe(5)
  expect(store.viewType).toBe('card')
  expect(drive115.file.getFilesWithFallback).toHaveBeenCalledTimes(requests)
})

it('标签结果排序回到第一页只请求一次，随后翻页保持排序', async () => {
  const { store, router } = await setup('/drive/42?tags=tag&page=3')

  await store.changeSort('file_size', 1, 0)
  await vi.waitFor(() => {
    expect(router.currentRoute.value.query.page).toBeUndefined()
    expect(store.query.page).toBe(1)
    expect(store.loading).toBe(false)
  })
  expect(drive115.file.searchFiles).toHaveBeenCalledTimes(2)
  expect(drive115.file.searchFiles).toHaveBeenLastCalledWith(
    expect.objectContaining({ file_label: 'tag', offset: 0, limit: 2, o: 'file_size', asc: 1 }),
    expect.anything(),
  )

  store.changePage(2)
  await vi.waitFor(() => {
    expect(router.currentRoute.value.query.page).toBe('2')
    expect(store.query.page).toBe(2)
    expect(store.loading).toBe(false)
  })
  expect(drive115.file.searchFiles).toHaveBeenCalledTimes(3)
  expect(drive115.file.searchFiles).toHaveBeenLastCalledWith(
    expect.objectContaining({ file_label: 'tag', offset: 2, limit: 2, o: 'file_size', asc: 1 }),
    expect.anything(),
  )
  expect(drive115.file.setFilesOrder).not.toHaveBeenCalled()
})

it('地址替换同时改变筛选和页码时只请求目标页且不回写第一页', async () => {
  const { store, router } = await setup('/drive/42')

  await router.replace('/drive/42?tags=tag&page=3')
  await vi.waitFor(() => {
    expect(store.query.tags).toBe('tag')
    expect(store.query.page).toBe(3)
    expect(store.loading).toBe(false)
  })
  expect(router.currentRoute.value.fullPath).toBe('/drive/42?tags=tag&page=3')
  expect(drive115.file.getFilesWithFallback).toHaveBeenCalledTimes(1)
  expect(drive115.file.searchFiles).toHaveBeenCalledTimes(1)
  expect(drive115.file.searchFiles).toHaveBeenLastCalledWith(
    expect.objectContaining({ file_label: 'tag', offset: 4, limit: 2 }),
    expect.anything(),
  )
})

it('命令搜索的组合筛选传到接口，翻页后仍保留', async () => {
  const { store, scope, history, router } = await setup('/drive/search/42?keyword=旅行&type=4&suffix=mp4&tags=a,b&date=2026-10')
  const filters = { cid: '42', search_value: '旅行', type: 4, suffix: 'mp4', file_label: 'a,b', date: '2026-10' }
  expect(drive115.file.searchFiles).toHaveBeenLastCalledWith(expect.objectContaining({ ...filters, offset: 0 }), expect.anything())
  store.changePage(2)
  await vi.waitFor(() => expect(drive115.file.searchFiles).toHaveBeenLastCalledWith(
    expect.objectContaining({ ...filters, offset: 2 }),
    expect.anything(),
  ))
  await store.clearFilters()
  const cleared = scope.run(() => createDriveSession(history.current.value!, router))!
  expect(cleared.query.date).toBe('')
  expect(cleared.query.star).toBe('')
  expect(cleared.query.suffix).toBe('')
  expect(store.query.date).toBe('2026-10')
})

it('仅显示已收藏开关清除选择和页码，保留类型，并在目录导航返回后恢复', async () => {
  const { store, router, history } = await setup('/drive/42?type=4&page=3&keep=value')
  const entry = history.current.value
  store.selection.radio(store.items[0]!)
  await store.changeStar(true)
  expect(history.current.value).toBe(entry)
  expect(store.active).toBe(true)
  expect(store.query.star).toBe('1')
  expect(store.selection.count).toBe(0)
  expect(router.currentRoute.value.query).toEqual({ type: '4', star: '1', keep: 'value' })
  const starredPath = router.currentRoute.value.fullPath
  await router.push('/drive/99')
  expect(router.currentRoute.value.query.star).toBeUndefined()
  router.back()
  await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(starredPath))
  const returned = scopes[0]!.run(() => createDriveSession(history.current.value!, router))!
  await vi.waitFor(() => expect(returned.loading).toBe(false))
  expect(returned.query).toMatchObject({ star: '1', type: '4', page: 1 })
  await returned.changeStar(false)
  expect(router.currentRoute.value.query).toEqual({ type: '4', keep: 'value' })
})

it('标签与仅显示已收藏冲突时保留原筛选与选择', async () => {
  const { store, router, history, scope } = await setup('/drive/42?tags=tag')
  store.selection.radio(store.items[0]!)
  await store.changeStar(true)
  expect(router.currentRoute.value.query).toEqual({ tags: 'tag' })
  expect(store.selection.count).toBe(1)
  await router.push('/drive/42?star=1')
  const current = scope.run(() => createDriveSession(history.current.value!, router))!
  await current.changeTags(['tag'])
  expect(router.currentRoute.value.query).toEqual({ star: '1' })
})

it('直接替换收藏 URL 时复用会话并立即清除旧选择', async () => {
  const { store, router, history } = await setup('/drive/42')
  const entry = history.current.value
  store.selection.radio(store.items[0]!)
  vi.mocked(drive115.file.getFilesWithFallback).mockReturnValueOnce(new Promise(() => {}))
  await router.replace('/drive/42?star=1')
  expect(history.current.value).toBe(entry)
  expect(store.query.star).toBe('1')
  expect(store.selection.count).toBe(0)
})

it.each(['播放', '看完', '其他账号', '撤销'] as const)('从播放器返回时用同账号的本次进度更新缓存，不重载文件夹：%s', async (mode) => {
  const { store, history } = await setup('/drive/42')
  vi.mocked(drive115.file.getFilesWithFallback).mockResolvedValue(files([{ ...store.items[0]!, iv: 1, play_long: 100 }]))
  await store.refresh()
  const entry = history.current.value!
  const account = { uid: 'a', signal: new AbortController().signal }
  historyAccount.value = account
  vi.mocked(drive115.file.getFilesWithFallback).mockClear()
  entry.active.value = false
  historyProgress.value = { uid: mode === '其他账号' ? 'b' : 'a', pickCode: 'one', seconds: 35, watchedAt: 1234, done: mode === '看完' }
  await nextTick()
  if (mode === '撤销')
    historyPrivacy(account).revoke({ fid: '1' })
  expect(store.items[0]?.current_time).toBe(0)
  entry.active.value = true
  await nextTick()
  expect(store.items[0]?.current_time).toBe(mode === '播放' ? 35 : mode === '看完' ? 100 : 0)
  expect(drive115.file.getFilesWithFallback).not.toHaveBeenCalled()
})

it('主界面共享三种布局，标签页回退不改写长廊', async () => {
  const { scope, store, router } = await setup('/drive/42?type=4&star=1')
  const account = ref('a')
  const { viewType } = scope.run(() => useDriveView(store, account))!
  expect(viewType.value).toBe('card')
  viewType.value = 'list'
  viewType.value = 'gallery'
  await nextTick()
  expect(localStorage.getItem('115Master_drive_view_type')).toBe('gallery')
  await router.replace('/drive/42?tags=tag')
  expect(viewType.value).toBe('card')
  viewType.value = 'gallery'
  expect(viewType.value).toBe('card')
  await router.replace('/drive/42')
  expect(viewType.value).toBe('gallery')
  viewType.value = 'card'
  expect(viewType.value).toBe('card')
})

it('同名同 ID 更新只替换选中对象，新到项不跟选', async () => {
  const { store } = await setup('/drive/42')
  const first = store.items[0]!
  store.selection.selectAll(store.items)
  vi.mocked(drive115.file.getFilesWithFallback).mockResolvedValue(files([
    { ...first, score: 4 },
    { ...first, fc: 1, fid: '2', n: '文件二' } as Share.Entity.FileItem,
  ], 20))
  await store.refresh()
  expect(store.selection.values).toEqual([store.items[0]])
  expect(store.selection.has(first)).toBe(false)
})

it.each(['/drive/star', '/drive/search/0?keyword=示例'])('%s 迁移旧分区选择，切回列表后不会复活长廊', async (path) => {
  const { scope, store } = await setup(path)
  const account = ref('demo')
  localStorage.setItem('115Master_recent_gallery_demo', '1')
  localStorage.setItem('115Master_search_gallery_demo', '1')
  localStorage.setItem('115Master_file_browser_gallery_demo', '1')
  const { viewType } = scope.run(() => useDriveView(store, account))!
  expect(viewType.value).toBe('gallery')
  expect(localStorage.getItem('115Master_recent_gallery_demo')).toBeNull()
  expect(localStorage.getItem('115Master_search_gallery_demo')).toBeNull()
  expect(localStorage.getItem('115Master_file_browser_gallery_demo')).toBe('1')
  viewType.value = 'list'
  account.value = 'other'
  account.value = 'demo'
  expect(viewType.value).toBe('list')
})
