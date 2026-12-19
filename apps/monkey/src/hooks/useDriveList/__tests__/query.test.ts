import { Core } from '@115master/drive115'
import { beforeEach, expect, it, vi } from 'vitest'
import { drive115 } from '@/utils/drive115Instance'
import { fetchDriveListPage } from '../query'

vi.mock('@/utils/drive115Instance', () => ({ drive115: { file: { searchFiles: vi.fn(), getFiles: vi.fn(), getFilesWithFallback: vi.fn() } } }))
const request = { area: 'search', cid: '0', page: 1, size: 20, search: true, keyword: 'video', tags: '', date: '', star: '', suffix: '', type: '', fc: '', nf: '', order: '', asc: 0, fcMix: 0 }
beforeEach(() => vi.clearAllMocks())

it.each([
  { filter: { keyword: '', type: '4' }, message: '请补充搜索关键词，或选择标签、创建日期后搜索' },
  { filter: { keyword: '', suffix: 'mp4' }, message: '请补充搜索关键词，或选择标签、创建日期后搜索' },
  { filter: { star: '1' }, message: '搜索暂不支持按收藏状态筛选，请使用侧栏「收藏」入口' },
])('rejects unsupported URL filters before a request: $filter', async ({ filter, message }) => {
  const rejected = fetchDriveListPage({ ...request, ...filter })
  await expect(rejected).rejects.toBeInstanceOf(Core.Drive115Error)
  await expect(rejected).rejects.toThrow(message)
  expect(drive115.file.searchFiles).not.toHaveBeenCalled()
})

it('rejects a successful response with missing pagination instead of showing an empty result', async () => {
  vi.mocked(drive115.file.searchFiles).mockResolvedValue({ state: true, data: [] } as never)
  await expect(fetchDriveListPage(request)).rejects.toThrow('响应不完整')
})

it.each([{ date: '2026-10' }, { tags: '123' }])('allows supported standalone filters: %j', async (filter) => {
  vi.mocked(drive115.file.searchFiles).mockResolvedValue({ state: true, count: 0, data: [], order: 'user_otime', is_asc: 1, offset: 0 } as never)
  await expect(fetchDriveListPage({ ...request, keyword: '', ...filter })).resolves.toMatchObject({ items: [], total: 0, page: 1 })
})

it.each([
  { area: 'all', star: '1', expected: { star: 1, cur: 1 } },
  { area: 'star', star: '', expected: { star: 1 } },
  { area: 'all', star: '', expected: {} },
])('keeps directory and global starred scopes distinct: $area / $star', async ({ area, star, expected }) => {
  vi.mocked(drive115.file.getFilesWithFallback).mockResolvedValue({ state: true, count: 0, data: [], order: 'user_otime', is_asc: 1 } as never)
  await fetchDriveListPage({ ...request, area, star, search: false, cid: '42', type: '4', suffix: 'mp4' })
  const params = vi.mocked(drive115.file.getFilesWithFallback).mock.calls[0]![0]
  expect(params).toMatchObject({ cid: '42', type: 4, suffix: 'mp4', ...expected })
  if (area === 'star' || !star)
    expect(params).not.toHaveProperty('cur')
  if (area === 'all' && !star)
    expect(params).not.toHaveProperty('star')
})

it('preview requests use one cancellable endpoint without APS fallback', async () => {
  const signal = new AbortController().signal
  vi.mocked(drive115.file.getFiles).mockResolvedValue({ state: false, message: '请求过于频繁' } as never)
  await expect(fetchDriveListPage({ ...request, area: 'all', search: false }, signal, { singleEndpoint: true })).rejects.toThrow('请求过于频繁')
  expect(drive115.file.getFiles).toHaveBeenCalledExactlyOnceWith(expect.any(Object), signal)
  expect(drive115.file.getFilesWithFallback).not.toHaveBeenCalled()
})
