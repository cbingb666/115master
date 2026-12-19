// @vitest-environment jsdom

import type { TransferDestination } from '../destination'
import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, reactive } from 'vue'
import { useTransferEntry } from '../useTransferEntry'

const user = reactive({ state: { data: { uid: 101 } } })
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
    isSearch: false,
    query: { tags: '' },
    error: null,
    path: [root, kyoto],
    beginRefresh: () => refresh,
  })
  const forms = {
    upload: vi.fn<(target: TransferDestination, signal: AbortSignal) => void>(),
    offline: vi.fn(async (_target: TransferDestination, _signal: AbortSignal) => true),
  }
  files.mockImplementation(async ({ cid }) => ({ state: true, path: paths.get(cid) }))
  scope = effectScope()
  const side = scope.run(() => useTransferEntry('global', store, forms))!
  const header = scope.run(() => useTransferEntry('current', store, forms))!
  return { side, header, store, forms, refresh }
}

afterEach(() => {
  scope.stop()
  localStorage.clear()
  files.mockReset()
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
  expect(forms.offline.mock.calls[0]?.[0]).toMatchObject({ source: 'global', cid: '', reason: expect.stringContaining('未设置') })
  expect(forms.upload).toHaveBeenCalledTimes(3)
  for (const [target] of forms.upload.mock.calls)
    expect(target).toMatchObject({ source: 'current', cid: '', reason: expect.any(String) })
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
  const signal = forms.offline.mock.calls[0]![1]
  expect(signal.aborted).toBe(false)
  user.state.data.uid = 202
  expect(signal.aborted).toBe(true)
})
