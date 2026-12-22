// @vitest-environment jsdom
import type { MediaRecordRow } from '@115master/media-library'
import { createMediaKey } from '@115master/media-library'
import { identifyMedia } from '@115master/movie-code'
import { createPinia, defineStore, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, effectScope, ref, shallowRef } from 'vue'

const mocks = vi.hoisted(() => ({
  javDBGetInfo: vi.fn(),
  javBusGetInfo: vi.fn(),
  getLocalRecordForFile: vi.fn(),
  libraryEnabled: true,
}))

vi.mock('@/adapters/movieSource/clients', async (original) => {
  const actual = await original<typeof import('@/adapters/movieSource/clients')>()
  return {
    ...actual,
    createHostJavDBClient: (baseUrl = 'https://javdb.example.test') => ({
      id: 'JavDB' as const,
      baseUrl,
      getInfo: mocks.javDBGetInfo,
      lookup: async ({ code }: { code?: string }) => code ? mocks.javDBGetInfo(code) : undefined,
      getSearchUrl: (code: string) => `${baseUrl}/search?q=${code}`,
      getMovieId: () => undefined,
      confirmMissingAvatar: async () => false,
    }),
    createHostJavBusClient: (baseUrl = 'https://javbus.example.test') => ({
      id: 'JavBus' as const,
      baseUrl,
      getInfo: mocks.javBusGetInfo,
      lookup: async ({ code }: { code?: string }) => code ? mocks.javBusGetInfo(code) : undefined,
      getSearchUrl: (code: string) => `${baseUrl}/search/${code}`,
    }),
  }
})

vi.mock('@/mediaLibrary', async () => {
  const useMediaLibraryStore = defineStore('mediaLibrary', () => {
    const enabled = shallowRef(mocks.libraryEnabled)
    const recordRevision = shallowRef(0)
    return {
      snapshot: computed(() => ({ uid: '1001', enabled: enabled.value })),
      isEnabled: computed(() => enabled.value),
      recordRevision,
      whenReady: vi.fn(async () => {}),
      getLocalRecordForFile: mocks.getLocalRecordForFile,
    }
  })
  return {
    hasAnyStoredMediaLibraryEnabledHint: () => mocks.libraryEnabled,
    hasStoredMediaLibraryEnabledHint: () => mocks.libraryEnabled,
    useMediaLibraryStore,
  }
})

describe('useDataMovieInfo local media library reuse', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mocks.libraryEnabled = true
    setActivePinia(createPinia())
  })

  afterEach(() => {
    localStorage.clear()
  })

  it('serves local MediaLibrary record with 0 network metadata requests when present', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    const { useDataMovieInfo } = await import('../useDataMovieInfo')
    // 模拟 Space 已挂载影库 Store
    useMediaLibraryStore()

    const localRecord: MediaRecordRow = {
      mediaKey: createMediaKey('jav:DEMO-001'),
      mediaType: 'jav',
      title: 'DEMO-001 本地影库缓存标题',
      aliases: [],
      year: 2026,
      ids: { javCode: 'DEMO-001' },
      genres: ['剧情'],
      tags: [],
      countries: [],
      languages: [],
      ratings: [{ source: 'JavDB', score: 8.9, max: 10, votes: 500 }],
      directors: [{ name: '林野' }],
      actors: [{ name: '星野晴', order: 0 }],
      actorNames: ['星野晴'],
      poster: { url: 'https://img.example.test/poster.jpg', source: 'JavDB' },
      stills: [],
      plot: '来自本地影库 IndexedDB 的元数据，零网络请求。',
      sources: ['JavDB'],
      schemaVersion: 2,
      scrapedAtMs: 1794873600000,
      updatedAtMs: 1794873600000,
    }
    mocks.getLocalRecordForFile.mockResolvedValue({ record: localRecord })

    const scope = effectScope()
    try {
      const file = ref({
        fid: '204',
        pickCode: 'mock-movie-video',
        size: 18297,
        identity: identifyMedia({ filename: 'DEMO-001 影片信息演示.mp4' }),
      })
      const startedAt = performance.now()
      const movieInfo = scope.run(() => useDataMovieInfo(() => file.value))!

      await vi.waitFor(() => {
        expect(movieInfo.sources.length).toBeGreaterThan(0)
        expect(movieInfo.sources[0]!.info.state.value?.movie.title).toBe('DEMO-001 本地影库缓存标题')
      }, { interval: 2 })
      const elapsedMs = performance.now() - startedAt
      expect(elapsedMs).toBeLessThan(50)

      // 关键断言：命中本地影库记录后 0 次网络元数据请求
      expect(mocks.getLocalRecordForFile).toHaveBeenCalledExactlyOnceWith('204')
      expect(mocks.javDBGetInfo).not.toHaveBeenCalled()
      expect(mocks.javBusGetInfo).not.toHaveBeenCalled()
      // 其余备选标签保持 lazy，不会自动发网请求
      for (const fallback of movieInfo.sources.slice(1))
        expect(fallback.lazy).toBe(true)
    }
    finally {
      scope.stop()
    }
  })

  it('falls back seamlessly to online scraping when file is absent from local MediaLibrary', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    const { useDataMovieInfo } = await import('../useDataMovieInfo')
    useMediaLibraryStore()

    mocks.getLocalRecordForFile.mockResolvedValue({})
    mocks.javDBGetInfo.mockResolvedValue({
      provider: { id: 'JavDB', name: 'JavDB', baseUrl: 'https://javdb.example.test' },
      sources: ['JavDB'],
      movie: { title: 'DEMO-002 在线回落结果' },
    })
    mocks.javBusGetInfo.mockResolvedValue(undefined)

    const scope = effectScope()
    try {
      const file = ref({
        fid: '999',
        pickCode: 'pc-999',
        size: 18297,
        identity: identifyMedia({ filename: 'DEMO-002 未入库影片.mp4' }),
      })
      const movieInfo = scope.run(() => useDataMovieInfo(() => file.value))!

      await vi.waitFor(() => {
        expect(mocks.javDBGetInfo).toHaveBeenCalledWith('DEMO-002', expect.any(AbortSignal))
        expect(movieInfo.sources.find(s => s.label === 'JavDB')?.info.state.value?.movie.title).toBe('DEMO-002 在线回落结果')
      })
      expect(mocks.getLocalRecordForFile).toHaveBeenCalledExactlyOnceWith('999')
    }
    finally {
      scope.stop()
    }
  })
})
