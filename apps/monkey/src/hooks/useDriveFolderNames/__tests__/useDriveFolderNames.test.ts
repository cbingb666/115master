import type { Share } from '@115master/drive115'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { drive115 } from '@/utils/drive115Instance'
import { useDriveFolderNames } from '../index'

vi.mock('@/utils/drive115Instance', () => ({ drive115: { file: { getFileInfo: vi.fn(), getFilesWithFallback: vi.fn() } } }))

let scope = effectScope()
const info = vi.mocked(drive115.file.getFileInfo)
const files = vi.mocked(drive115.file.getFilesWithFallback)

function listing(path: Pick<Share.Entity.PathItem, 'cid' | 'name'>[]): Awaited<ReturnType<typeof files>> {
  return {
    state: true,
    code: 0,
    message: '',
    count: 0,
    file_count: 0,
    folder_count: 0,
    order: 'file_name',
    is_asc: 1,
    fc_mix: 0,
    offset: 0,
    cur: 1,
    data: [],
    path: path.map((item, index) => {
      const pid = path[index - 1]?.cid ?? '0'
      return { aid: '1', pid, p_cid: pid, isp: '0', iss: '0', fv: '0', fvs: '0', ...item }
    }),
  }
}

beforeEach(() => {
  scope = effectScope()
  vi.resetAllMocks()
})
afterEach(() => scope.stop())

it('resolves the containing folder of a search result when file properties are unavailable', async () => {
  info.mockRejectedValue(new Error('属性不可用'))
  files.mockResolvedValue(listing([
    { cid: '0', name: '根目录' },
    { cid: '42', name: '旅行归档' },
    { cid: '7', name: '海岸' },
  ]))
  const names = scope.run(() => useDriveFolderNames(() => true))!
  names.resolve('7')
  await vi.waitFor(() => expect(names.folders.get('7')).toEqual({ name: '海岸', path: '全部文件 / 旅行归档 / 海岸' }))
  expect(files).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cid: '7', limit: 1 }), expect.any(AbortSignal))
})

it('deduplicates folder reads and reuses ancestor names from the returned path', async () => {
  files.mockResolvedValue(listing([
    { cid: '0', name: '根目录' },
    { cid: '42', name: '资料' },
    { cid: '7', name: '草稿' },
  ]))
  const names = scope.run(() => useDriveFolderNames(() => true))!
  names.resolve('7')
  names.resolve('7')
  await vi.waitFor(() => expect(names.folders.has('7')).toBe(true))
  names.resolve('42')
  expect(names.folders.get('42')).toEqual({ name: '资料', path: '全部文件 / 资料' })
  names.resolve('0')
  expect(names.folders.get('0')?.name).toBe('全部文件')
  expect(files).toHaveBeenCalledTimes(1)
})

it('keeps an unrelated listing path out of the folder cache', async () => {
  files.mockResolvedValue(listing([
    { cid: '0', name: '根目录' },
    { cid: '42', name: '资料' },
    { cid: '7', name: '草稿' },
  ]))
  const names = scope.run(() => useDriveFolderNames(() => true))!
  names.resolve('42')
  await Promise.resolve()
  expect(names.folders.has('42')).toBe(false)
  expect(names.folders.has('7')).toBe(false)
})

it('limits concurrent folder reads without requesting any folder before it is needed', async () => {
  const finish: (() => void)[] = []
  files.mockImplementation(({ cid }) => new Promise(resolve => finish.push(() => resolve(listing([{ cid: cid!, name: '目录' }])))))
  const names = scope.run(() => useDriveFolderNames(() => true))!
  expect(files).not.toHaveBeenCalled()
  ;['1', '2', '3', '4'].forEach(names.resolve)
  expect(files).toHaveBeenCalledTimes(3)
  finish[0]!()
  await vi.waitFor(() => expect(files).toHaveBeenCalledTimes(4))
})

it('aborts reads while inactive and resumes unresolved names without accepting stale responses', async () => {
  const active = ref(true)
  const finish: ((name: string) => void)[] = []
  files.mockImplementation(() => new Promise(resolve => finish.push(name => resolve(listing([{ cid: '42', name }])))))
  const names = scope.run(() => useDriveFolderNames(() => active.value))!
  names.resolve('42')
  const signal = files.mock.calls[0]![1]!
  active.value = false
  expect(signal.aborted).toBe(true)
  finish[0]!('过期目录')
  await Promise.resolve()
  expect(names.folders.has('42')).toBe(false)
  active.value = true
  await vi.waitFor(() => expect(files).toHaveBeenCalledTimes(2))
  finish[1]!('旅行归档')
  await vi.waitFor(() => expect(names.folders.get('42')?.name).toBe('旅行归档'))
})

it('keeps failed folder reads local and does not retry on every result render', async () => {
  files.mockRejectedValue(new Error('offline'))
  const names = scope.run(() => useDriveFolderNames(() => true))!
  names.resolve('42')
  await Promise.resolve()
  names.resolve('42')
  expect(names.folders.has('42')).toBe(false)
  expect(files).toHaveBeenCalledTimes(1)
})
