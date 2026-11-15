import type { Share } from '@115master/drive115'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { drive115 } from '@/utils/drive115Instance'
import { usePathMenu } from '../usePathMenu'

vi.mock('@/utils/drive115Instance', () => ({ drive115: { file: { getFilesWithFallback: vi.fn() } } }))

const files = vi.mocked(drive115.file.getFilesWithFallback)
let scope = effectScope()
const target = { cid: '42', parent: '0', x: 120, y: 180 }
const folder: Share.Entity.FolderItem = {
  cid: '42',
  pid: '0',
  fc: 0,
  n: '示例目录',
  ns: '示例目录',
  m: 1,
  is_top: 1,
  pc: '',
  s: 0,
  t: 0,
  tu: 0,
  play_long: 0,
  current_time: 0,
  sha: '',
  iv: 0,
  ico: '',
  u: '',
  score: 0,
}

function response(data: Share.Entity.FilesItem[], count = data.length): Awaited<ReturnType<typeof files>> {
  return { state: true, code: 0, message: '', data, count, file_count: 0, folder_count: count, is_asc: 0, order: 'user_ptime', fc_mix: 0, offset: 0, cur: 1, path: [] }
}

function setup() {
  const active = ref(true)
  const route = ref('/drive/42')
  const menu = scope.run(() => usePathMenu({ active: () => active.value, route: () => route.value }))!
  return { ...menu, active, route }
}

beforeEach(() => {
  scope = effectScope()
  vi.resetAllMocks()
})
afterEach(() => scope.stop())

it('按需翻页找到目录，保留完整状态，并在重开时读取服务端最新状态', async () => {
  files.mockResolvedValueOnce(response([{ ...folder, cid: '41' }], 2))
    .mockResolvedValueOnce(response([folder], 2))
    .mockResolvedValueOnce(response([{ ...folder, m: 0, is_top: 0 }]))
  const menu = setup()
  expect(files).not.toHaveBeenCalled()
  const pending = menu.open(target)
  expect(menu.menu.value?.status).toBe('loading')
  await pending
  expect(files.mock.calls.map(([params]) => params.offset)).toEqual([0, 1])
  expect(files).toHaveBeenCalledWith(expect.objectContaining({ cid: '0', nf: '1' }), expect.any(AbortSignal))
  expect(menu.menu.value).toMatchObject({ status: 'ready', item: folder })
  menu.close()
  await menu.open(target)
  expect(menu.menu.value).toMatchObject({ status: 'ready', item: { m: 0, is_top: 0 } })
})

it.each(['请求异常', '接口失败', '目录不存在'])('%s 时保留失败状态，重开可以恢复', async (failure) => {
  if (failure === '请求异常')
    files.mockRejectedValueOnce(new Error('模拟网络错误'))
  else
    files.mockResolvedValueOnce({ ...response([]), state: failure !== '接口失败' })
  const menu = setup()
  await menu.open(target)
  expect(menu.menu.value).toMatchObject({ status: 'error' })
  expect(files).toHaveBeenCalledTimes(1)
  files.mockResolvedValueOnce(response([folder]))
  await menu.open(target)
  expect(menu.menu.value).toMatchObject({ status: 'ready', item: folder })
})

it.each(['关闭菜单', '切换路由', '会话失活', '卸载页面'])('%s 后取消读取，迟到结果不能重开菜单', async (action) => {
  let complete!: (value: Awaited<ReturnType<typeof files>>) => void
  files.mockImplementationOnce(() => new Promise(resolve => complete = resolve))
  const menu = setup()
  const pending = menu.open(target)
  const signal = files.mock.calls[0]![1]!
  if (action === '关闭菜单')
    menu.close()
  else if (action === '切换路由')
    menu.route.value = '/drive/84'
  else if (action === '会话失活')
    menu.active.value = false
  else
    scope.stop()
  expect(signal.aborted).toBe(true)
  complete(response([folder]))
  await pending
  expect(menu.menu.value).toBeUndefined()
})

it('连续右键不同目录时，旧请求不能覆盖新菜单', async () => {
  let complete!: (value: Awaited<ReturnType<typeof files>>) => void
  files.mockImplementationOnce(() => new Promise(resolve => complete = resolve))
    .mockResolvedValueOnce(response([{ ...folder, cid: '84', m: 0 }]))
  const menu = setup()
  const pending = menu.open(target)
  await menu.open({ ...target, cid: '84' })
  complete(response([folder]))
  await pending
  expect(menu.menu.value).toMatchObject({ status: 'ready', cid: '84', item: { cid: '84', m: 0 } })
})
