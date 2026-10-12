// @vitest-environment jsdom

import type { Pinia } from 'pinia'
import { useStorage } from '@vueuse/core'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createDriveHistory } from '@/app/driveHistory'
import { useDriveListMode } from '@/hooks/useDriveListMode'
import { useFilePageSize } from '@/hooks/useFilePageSize'
import { drive115 } from '@/utils/drive115Instance'
import { createDriveSession } from '../index'

vi.mock('@/utils/drive115Instance', () => ({
  drive115: {
    file: {
      getFilesWithFallback: vi.fn(),
      searchFiles: vi.fn(),
      setFilesOrder: vi.fn(),
    },
    tag: { getLabels: vi.fn() },
  },
}))

const scopes: ReturnType<typeof effectScope>[] = []
let pinia: Pinia

beforeEach(() => {
  pinia = createPinia()
  setActivePinia(pinia)
  localStorage.clear()
  localStorage.setItem('115Master_pageSize', '2')
  vi.clearAllMocks()
  const response: Awaited<ReturnType<typeof drive115.file.getFilesWithFallback>> = {
    state: true,
    code: 0,
    message: '',
    count: 20,
    file_count: 20,
    folder_count: 0,
    offset: 0,
    cur: 1,
    data: [{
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
      u: '',
      score: 0,
    }],
    path: [],
    order: 'user_ptime',
    is_asc: 0,
    fc_mix: 0,
  }
  vi.mocked(drive115.file.getFilesWithFallback).mockResolvedValue(response)
  vi.mocked(drive115.file.searchFiles).mockResolvedValue(response)
  vi.mocked(drive115.file.setFilesOrder).mockResolvedValue({ state: true, code: 0, message: '' })
  vi.mocked(drive115.tag.getLabels).mockResolvedValue({ state: true, code: 0, message: '', data: { list: [] } })
})

afterEach(() => {
  scopes.splice(0).forEach(scope => scope.stop())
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

it('当前访问响应设置变更，历史访问返回时保持自己的偏好', async () => {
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
  expect(store.viewType).toBe('list')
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
