import type { Api } from '@115master/drive115'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { drive115 } from '@/utils/drive115Instance'
import { useDriveFolderNames } from '../index'

vi.mock('@/utils/drive115Instance', () => ({ drive115: { file: { getFileInfo: vi.fn() } } }))

let scope = effectScope()
const info = vi.mocked(drive115.file.getFileInfo)
const response = (data: Api.FileApi.Res.FileInfoData) => ({ state: true, code: 0, message: '', data })

beforeEach(() => {
  scope = effectScope()
  vi.resetAllMocks()
})
afterEach(() => scope.stop())

it('deduplicates folder reads and reuses ancestor names from the returned path', async () => {
  info.mockResolvedValue(response({ file_name: '海岸', file_category: 0, paths: [{ file_id: '0', file_name: '根目录' }, { file_id: '42', file_name: '旅行归档' }] }))
  const names = scope.run(() => useDriveFolderNames(() => true))!
  names.resolve('7')
  names.resolve('7')
  await vi.waitFor(() => expect(names.folders.get('7')?.path).toBe('全部文件 / 旅行归档 / 海岸'))
  names.resolve('42')
  expect(names.folders.get('42')?.name).toBe('旅行归档')
  expect(info).toHaveBeenCalledTimes(1)
  names.resolve('0')
  expect(names.folders.get('0')?.name).toBe('全部文件')
})

it('limits concurrent metadata reads without requesting any folder before it is needed', async () => {
  const finish: (() => void)[] = []
  info.mockImplementation(() => new Promise(resolve => finish.push(() => resolve(response({ file_name: '目录' })))))
  const names = scope.run(() => useDriveFolderNames(() => true))!
  expect(info).not.toHaveBeenCalled()
  ;['1', '2', '3', '4'].forEach(names.resolve)
  expect(info).toHaveBeenCalledTimes(3)
  finish[0]!()
  await vi.waitFor(() => expect(info).toHaveBeenCalledTimes(4))
})

it('aborts reads while inactive and resumes unresolved names without accepting stale responses', async () => {
  const active = ref(true)
  const finish: ((name: string) => void)[] = []
  info.mockImplementation(() => new Promise(resolve => finish.push(name => resolve(response({ file_name: name })))))
  const names = scope.run(() => useDriveFolderNames(() => active.value))!
  names.resolve('42')
  const signal = info.mock.calls[0]![1]!
  active.value = false
  expect(signal.aborted).toBe(true)
  finish[0]!('过期目录')
  await Promise.resolve()
  expect(names.folders.has('42')).toBe(false)
  active.value = true
  await vi.waitFor(() => expect(info).toHaveBeenCalledTimes(2))
  finish[1]!('旅行归档')
  await vi.waitFor(() => expect(names.folders.get('42')?.name).toBe('旅行归档'))
})

it('keeps optional metadata failures local and does not retry on every result render', async () => {
  info.mockRejectedValue(new Error('offline'))
  const names = scope.run(() => useDriveFolderNames(() => true))!
  names.resolve('42')
  await vi.waitFor(() => expect(info).toHaveBeenCalledTimes(1))
  await Promise.resolve()
  names.resolve('42')
  expect(names.folders.has('42')).toBe(false)
  expect(info).toHaveBeenCalledTimes(1)
})
