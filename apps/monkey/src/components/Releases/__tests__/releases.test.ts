import { beforeEach, expect, it, vi } from 'vitest'
import { loadCurrentRelease, loadPreviewRelease, loadReleasePage, mergeReleases } from '../releases'

const mocks = vi.hoisted(() => ({
  cache: new Map<string, unknown>(),
  get: vi.fn(),
}))
vi.mock('vite-plugin-monkey/dist/client', () => ({ GM_info: { script: { version: '1.2.3' } } }))
vi.mock('@/utils/request/gmRequest', () => ({ GMRequestInstance: { get: mocks.get } }))
vi.mock('@/utils/cache', () => ({
  DATA_CACHE_NAMESPACES: { http: 'http' },
  HTTP_CACHE_TTL_MS: 3600000,
  dataCache: {
    get: async (_ns: string, key: string) => mocks.cache.get(key),
    set: async (_ns: string, key: string, value: unknown) => { mocks.cache.set(key, value) },
  },
}))

const current = {
  id: 1,
  tag_name: 'v1.2.3',
  published_at: '2026-01-10T00:00:00Z',
  html_url: 'https://github.com/cbingb666/115master/releases/tag/v1.2.3',
  draft: false,
  prerelease: false,
  body: '## 安装与升级\n\n- 保留正文',
}
const next = { ...current, id: 2, tag_name: 'v1.3.0', published_at: '2026-02-01T00:00:00Z', prerelease: true }

beforeEach(() => {
  mocks.get.mockReset()
  mocks.cache.clear()
})

it('only requests the running tag anonymously, sharing in-flight and cached results', async () => {
  mocks.get.mockResolvedValueOnce(Response.json(current))
  expect(await Promise.all([loadCurrentRelease(), loadCurrentRelease()])).toEqual([current, current])
  expect(await loadCurrentRelease()).toEqual(current)
  expect(mocks.get).toHaveBeenCalledOnce()
  expect(mocks.get).toHaveBeenCalledWith('https://api.github.com/repos/cbingb666/115master/releases/tags/v1.2.3', {
    credentials: 'omit',
    redirect: 'error',
    signal: expect.any(AbortSignal),
  })
})

it.each([next, { ...current, draft: true }, { ...current, body: ' ' }, { ...current, body: null }, { ...current, html_url: 'javascript:alert(1)' }])('does not cache an unusable upgrade and retries on next entry (%#)', async (invalid) => {
  mocks.get.mockResolvedValueOnce(Response.json(invalid)).mockResolvedValueOnce(Response.json(current))
  await expect(loadCurrentRelease()).rejects.toThrow()
  expect(await loadCurrentRelease()).toEqual(current)
  expect(mocks.get).toHaveBeenCalledTimes(2)
})

it('loads whole public pages, follows pagination without using remote URLs and deduplicates by release id', async () => {
  mocks.get.mockResolvedValueOnce(Response.json([current, { ...next, draft: true }, next], {
    headers: { link: '<https://invalid.example/>; rel="next"' },
  })).mockResolvedValueOnce(Response.json([{ ...current, body: '更正' }], {
    headers: { link: '<https://invalid.example/>; rel="prev"' },
  }))
  const first = await loadReleasePage(1)
  expect(first.more).toBe(true)
  expect(first.items).toEqual([current, next])
  expect(await loadCurrentRelease()).toEqual(current)
  expect(mocks.get).toHaveBeenCalledOnce()
  const last = await loadReleasePage(2)
  expect(last.more).toBe(false)
  expect(mocks.get.mock.calls[1][0]).toBe('https://api.github.com/repos/cbingb666/115master/releases?per_page=10&page=2')
  expect(mergeReleases(first.items, last.items)).toEqual([next, { ...current, body: '更正' }])
})

it('preserves cached history when a manual refresh fails', async () => {
  mocks.get.mockResolvedValueOnce(Response.json([current])).mockResolvedValueOnce(new Response(null, { status: 403 }))
  const page = await loadReleasePage(1)
  await expect(loadReleasePage(1, true)).rejects.toThrow()
  expect(await loadReleasePage(1)).toEqual(page)
  expect(mocks.get).toHaveBeenCalledTimes(2)
})

it('sorts the rolling preview release by updated_at when updated in place after newer stable releases', async () => {
  const preview = {
    id: 99,
    tag_name: 'preview',
    published_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-03-05T12:00:00Z',
    html_url: 'https://github.com/cbingb666/115master/releases/tag/preview',
    draft: false as const,
    prerelease: true,
    body: '当前预览版本为 `v1.3.1-canary.5`',
  }
  mocks.get.mockResolvedValueOnce(Response.json([next, current, preview]))
  const page = await loadReleasePage(1)
  expect(mergeReleases([], page.items).map(item => item.tag_name)).toEqual(['preview', 'v1.3.0', 'v1.2.3'])
})

it('loads the rolling preview release by tag with caching and returns undefined on 404 or error', async () => {
  const preview = {
    id: 99,
    tag_name: 'preview',
    published_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-03-05T12:00:00Z',
    html_url: 'https://github.com/cbingb666/115master/releases/tag/preview',
    draft: false as const,
    prerelease: true,
    body: '当前预览版本为 `v1.3.1-canary.5`',
  }
  mocks.get.mockResolvedValueOnce(new Response(null, { status: 404 }))
  expect(await loadPreviewRelease()).toBeUndefined()

  mocks.get.mockResolvedValueOnce(Response.json(preview))
  expect(await loadPreviewRelease()).toEqual(preview)
  expect(await loadPreviewRelease()).toEqual(preview)
  expect(mocks.get).toHaveBeenCalledTimes(2)
  expect(mocks.get).toHaveBeenLastCalledWith('https://api.github.com/repos/cbingb666/115master/releases/tags/preview', {
    credentials: 'omit',
    redirect: 'error',
    signal: expect.any(AbortSignal),
  })
})
