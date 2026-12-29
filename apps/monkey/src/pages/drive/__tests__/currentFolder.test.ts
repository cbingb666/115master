import { afterEach, expect, it, vi } from 'vitest'
import { currentFolder, verifyFolder } from '../currentFolder'

const getFiles = vi.hoisted(() => vi.fn())
vi.mock('@/utils/drive115Instance', () => ({ drive115: { file: { getFiles } } }))

const root = { cid: '0', name: '全部文件', pid: '0', aid: '1' }
const parent = { ...root, cid: '10', name: 'A' }
const folder = { ...parent, cid: '20', name: 'B', pid: '10' }
const path = [root, parent, folder]
const target = currentFolder('7', '20', path)!
const item = { fc: 0, cid: '20', pid: '10', n: 'B' }
const before = { ...item, cid: '90', n: 'Z' }
const after = { ...item, cid: '12', n: 'A' }
const page = { state: true, path: [root, parent], offset: 0, count: 1, data: [item] }

afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})

it('从完整个人目录路径捕获目标，不接受根目录、错误父级、重复、非个人空间或特殊目录', () => {
  expect(currentFolder('', '20', path)).toBeUndefined()
  expect(target).toMatchObject({ id: '20', name: 'B', parent: '10' })
  expect(currentFolder('7', '0', [root])).toBeUndefined()
  expect(currentFolder('7', '21', path)).toBeUndefined()
  expect(currentFolder('7', '20', [parent, folder])).toBeUndefined()
  for (const patch of [{ aid: '0' }, { pid: '99' }, { name: ' ' }, { name: '云下载' }, { name: '最近接收' }])
    expect(currentFolder('7', '20', [root, parent, { ...folder, ...patch }])).toBeUndefined()
  expect(currentFolder('7', '10', [root, parent, { ...folder, cid: '10' }])).toBeUndefined()
})

it.each([
  [[before, item, { fc: 1, fid: '71' }, after], '12'],
  [[before, item], '90'],
  [[item], undefined],
] as const)('按服务端顺序选择同级目录，末尾回退，独项不指定焦点 %j', async (data, focus) => {
  getFiles.mockResolvedValue({ ...page, count: data.length, data })
  await expect(verifyFolder(target, new AbortController().signal)).resolves.toEqual({ focus })
})

it.each([
  { state: false },
  { data: [{ ...item, owner_id: '8' }] },
  { data: [{ ...item, is_shared: 1 }] },
  { path: [root] },
  { path: [root, { ...parent, name: '改名' }] },
  { data: [before] },
  { data: [{ ...item, pid: '0' }] },
  { data: [{ ...item, n: '改名' }] },
  { data: [item, item], count: 2 },
  { offset: 1 },
  { count: 0 },
  { data: [] },
])('拒绝无权限、陈旧或不完整的父目录响应 %j', async (change) => {
  getFiles.mockResolvedValue({ ...page, ...change })
  await expect(verifyFolder(target, new AbortController().signal)).resolves.toBeUndefined()
})

it.each([true, false])('跨页按间隔串行核对下一项，离开后停止（取消 %s）', async (abort) => {
  vi.useFakeTimers()
  const session = new AbortController()
  getFiles.mockResolvedValueOnce({ ...page, count: 3, data: [before, item] })
    .mockResolvedValueOnce({ ...page, offset: 2, count: 3, data: [after] })
  const result = verifyFolder(target, session.signal)
  await vi.advanceTimersByTimeAsync(999)
  expect(getFiles).toHaveBeenCalledTimes(1)
  if (abort)
    session.abort()
  await vi.advanceTimersByTimeAsync(1)
  expect(getFiles).toHaveBeenCalledTimes(abort ? 1 : 2)
  if (!abort)
    expect(getFiles).toHaveBeenLastCalledWith(expect.objectContaining({ cid: '10', offset: 2, natsort: 1 }), session.signal)
  await expect(result).resolves.toEqual(abort ? undefined : { focus: '12' })
})
