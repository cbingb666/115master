// @vitest-environment jsdom

import type { TransferTarget } from '@/components/TransferDestination/target'
import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, reactive } from 'vue'
import { useTransferEntry } from '../useTransferEntry'

const user = reactive({ state: { data: { uid: 101 } } })
const upload = vi.hoisted(() => vi.fn<(target: TransferTarget, signal: AbortSignal) => void>())
vi.mock('@/components/Uploads/openUploadDialog', () => ({ openUploadDialog: upload }))
const files = vi.hoisted(() => vi.fn())
vi.mock('@/store/userAq', () => ({ useUserAqStore: () => user }))
vi.mock('@/utils/drive115Instance', () => ({ drive115: { file: { getFilesWithFallback: files } } }))

const root = { cid: '0', name: '全部文件' }
const inbox = { cid: '20', name: '收件箱' }
const kyoto = { cid: '42', name: '京都' }
const paths = new Map([[root.cid, [root]], [inbox.cid, [root, inbox]], [kyoto.cid, [root, kyoto]]])
let scope: ReturnType<typeof effectScope>

function mount() {
  const refresh = vi.fn(async () => true)
  const store = reactive({
    nav: { area: 'all', cid: '42' },
    active: true,
    items: [{ ...inbox, fc: 0 }],
    refreshing: false,
    isSearch: false,
    query: { tags: '' },
    error: null,
    path: [root, kyoto],
    beginRefresh: () => refresh,
  })
  const forms = {
    upload,
    offline: vi.fn(async (_target: TransferTarget, _path?: undefined, _urls?: undefined, _signal?: AbortSignal) => true),
  }
  files.mockImplementation(async ({ cid }) => ({ state: true, path: paths.get(cid) }))
  scope = effectScope()
  const side = scope.run(() => useTransferEntry('global', () => store, forms.offline))!
  const header = scope.run(() => useTransferEntry('current', () => store, forms.offline))!
  return { side, header, store, forms, refresh }
}

afterEach(() => {
  scope.stop()
  user.state.data.uid = 101
  localStorage.clear()
  files.mockReset()
  upload.mockReset()
})

it('侧栏两项使用账号偏好，头部两项固定点击时目录，根目录直接传 0', async () => {
  localStorage.setItem('115Master_transfer_directory:101', '20')
  const { side, header, store, forms, refresh } = mount()
  await side.open('upload')
  await side.open('offline')
  await header.open('upload')
  const opening = header.open('offline')
  store.nav.cid = '0'
  store.path = [root]
  await opening
  await header.open('offline')
  expect(forms.upload.mock.calls.map(([target]) => target.cid)).toEqual(['20', '42'])
  expect(forms.offline.mock.calls.map(([target]) => [target.source, target.cid])).toEqual([
    ['global', '20'],
    ['current', '42'],
    ['current', '0'],
  ])
  expect(refresh).toHaveBeenCalledTimes(3)
  expect(side.destination.value.path).toEqual([root, inbox])
  expect(header.destination.value.path).toEqual([root])
})

it('侧栏在菜单关闭前固定目标，关闭后才打开表单', async () => {
  const key = '115Master_transfer_directory:101'
  localStorage.setItem(key, '20')
  const { side, forms } = mount()
  let close!: () => void
  const closing = new Promise<void>((resolve) => {
    close = resolve
  })
  const opening = side.open('upload', closing)
  localStorage.setItem(key, '42')
  window.dispatchEvent(new StorageEvent('storage', { key }))
  await vi.waitFor(() => expect(side.destination.value.cid).toBe('42'))
  expect(forms.upload).not.toHaveBeenCalled()
  close()
  await opening
  expect(forms.upload.mock.calls[0]?.[0].cid).toBe('20')
})

it('未设置、搜索、标签或失效页只能打开待选择目录的表单', async () => {
  const { side, header, store, forms } = mount()
  await side.open('offline')
  store.isSearch = true
  await header.open('upload')
  store.isSearch = false
  store.query.tags = '7'
  await header.open('upload')
  store.query.tags = ''
  store.active = false
  await header.open('upload')
  expect(files).not.toHaveBeenCalled()
  expect(forms.offline.mock.calls[0]?.[0]).toMatchObject({ source: 'global', cid: null, error: expect.stringContaining('未设置') })
  expect(forms.upload).toHaveBeenCalledTimes(3)
  for (const [target] of forms.upload.mock.calls)
    expect(target).toMatchObject({ source: 'current', cid: null, error: expect.any(String) })
})

it('侧栏与头部跨入口连续点击，晚到的响应不重开表单。切换账号会中止已打开的任务', async () => {
  const { side, header, forms } = mount()
  let finish!: (response: unknown) => void
  files.mockReturnValueOnce(new Promise((resolve) => {
    finish = resolve
  }))
  const old = header.open('upload')
  await side.open('offline')
  finish({ state: true, path: [root, kyoto] })
  await old
  expect(forms.upload).not.toHaveBeenCalled()
  const signal = forms.offline.mock.calls[0]![3]!
  expect(signal.aborted).toBe(false)
  user.state.data.uid = 202
  expect(signal.aborted).toBe(true)
})

it('初次预览比点击校验先完成时，较新的拒绝结果仍覆盖预览', async () => {
  localStorage.setItem('115Master_transfer_directory:101', '20')
  const { side } = mount()
  let finish!: (value: unknown) => void
  files.mockReturnValueOnce(new Promise(resolve => finish = resolve))
  const opening = side.open('upload')
  await vi.waitFor(() => expect(side.preview.value?.cid).toBe('20'))
  finish({ state: true, path: [root, inbox], writable: false })
  await opening
  expect(side.preview.value).toBeNull()
  expect(side.destination.value.error).toContain('无权写入')
})

it('文件列表刷新完成后侧栏在点击入口前回读改名后的全局目录', async () => {
  localStorage.setItem('115Master_transfer_directory:101', '20')
  const { side, store } = mount()
  await vi.waitFor(() => expect(side.preview.value?.cid).toBe('20'))
  files.mockResolvedValueOnce({ state: true, path: [root, { ...inbox, name: '归档' }] })
  store.refreshing = true
  await Promise.resolve()
  store.refreshing = false
  await vi.waitFor(() => expect(side.preview.value?.label).toBe('全部文件 / 归档'))
  expect(upload).not.toHaveBeenCalled()
})

it('当前列表移除默认目录后立即重验侧栏，不清除保存的偏好', async () => {
  const key = '115Master_transfer_directory:101'
  localStorage.setItem(key, inbox.cid)
  const { side, store } = mount()
  await vi.waitFor(() => expect(side.preview.value?.cid).toBe(inbox.cid))
  files.mockResolvedValueOnce({ state: false, message: '目录已被删除' })
  store.items = []
  await vi.waitFor(() => expect(side.preview.value).toBeNull())
  expect(localStorage.getItem(key)).toBe(inbox.cid)
})
