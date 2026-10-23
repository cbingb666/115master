import { beforeEach, expect, it, vi } from 'vitest'
import { drive115 } from '@/utils/drive115Instance'
import { fetchDriveListPage } from '../query'

vi.mock('@/utils/drive115Instance', () => ({ drive115: { file: { searchFiles: vi.fn(), getFilesWithFallback: vi.fn() } } }))
const request = { area: 'search', cid: '0', page: 1, size: 20, search: true, keyword: 'video', tags: '', date: '', star: '', suffix: '', type: '', fc: '', nf: '', order: '', asc: 0, fcMix: 0 }
beforeEach(() => vi.clearAllMocks())

it.each([{ keyword: '', type: '4' }, { keyword: '', suffix: 'mp4' }, { star: '1' }])('rejects unsupported URL filters before a request: %j', async (filter) => {
  await expect(fetchDriveListPage({ ...request, ...filter })).rejects.toThrow()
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
