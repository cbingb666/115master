// @vitest-environment jsdom
import type { MediaRecordRow } from '@115master/media-library'
import type { SiteName } from '@/gallery/preferences/order'
import { createMediaKey } from '@115master/media-library'
import { identifyMedia } from '@115master/movie-code'
import { createPinia, defineStore, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, createApp, defineComponent, effectScope, h, provide, ref, shallowRef } from 'vue'
import { resetHostResilienceState } from '@/adapters/movieSource'
import { defaultCategoryOrders, movieCategoryOrdersKey, movieEnabledSourcesKey, movieSourceOrderKey } from '@/gallery/preferences/order'

const mocks = vi.hoisted(() => ({
  javDBGetInfo: vi.fn(),
  javBusGetInfo: vi.fn(),
  getLocalRecordForFile: vi.fn(),
  whenReady: vi.fn(async () => {}),
  libraryEnabled: true,
  storeUid: '1001' as string | undefined,
  hasStoredHint: vi.fn<(uid: string) => boolean>(() => true),
  hasAnyStoredHint: vi.fn<() => boolean>(() => true),
}))

vi.mock('@/adapters/movieSource/clients', async (original) => {
  const actual = await original<typeof import('@/adapters/movieSource/clients')>()
  return {
    ...actual,
    createHostJavDBClient: (baseUrl = 'https://javdb.example.test') => ({
      id: 'JavDB' as const,
      baseUrl,
      getInfo: mocks.javDBGetInfo,
      lookup: async ({ code }: { code?: string }, opts?: { signal?: AbortSignal }) => (
        code ? mocks.javDBGetInfo(code, opts?.signal) : undefined
      ),
      getSearchUrl: (code: string) => `${baseUrl}/search?q=${code}`,
      getMovieId: () => undefined,
      confirmMissingAvatar: async () => false,
    }),
    createHostJavBusClient: (baseUrl = 'https://javbus.example.test') => ({
      id: 'JavBus' as const,
      baseUrl,
      getInfo: mocks.javBusGetInfo,
      lookup: async ({ code }: { code?: string }, opts?: { signal?: AbortSignal }) => (
        code ? mocks.javBusGetInfo(code, opts?.signal) : undefined
      ),
      getSearchUrl: (code: string) => `${baseUrl}/search/${code}`,
    }),
  }
})

vi.mock('@/mediaLibrary', async () => {
  const useMediaLibraryStore = defineStore('mediaLibrary', () => {
    const enabled = shallowRef(mocks.libraryEnabled)
    const recordRevision = shallowRef(0)
    return {
      snapshot: computed(() => ({ uid: mocks.storeUid, enabled: enabled.value })),
      isEnabled: computed(() => enabled.value),
      recordRevision,
      whenReady: mocks.whenReady,
      getLocalRecordForFile: mocks.getLocalRecordForFile,
    }
  })
  return {
    hasAnyStoredMediaLibraryEnabledHint: () => mocks.hasAnyStoredHint(),
    hasStoredMediaLibraryEnabledHint: (uid: string) => mocks.hasStoredHint(uid),
    useMediaLibraryStore,
  }
})

function createBaseRecord(overrides: Partial<MediaRecordRow> = {}): MediaRecordRow {
  return {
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
    ...overrides,
  }
}

describe('useDataMovieInfo local media library reuse', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mocks.libraryEnabled = true
    mocks.storeUid = '1001'
    mocks.hasStoredHint.mockReturnValue(true)
    mocks.hasAnyStoredHint.mockReturnValue(true)
    resetHostResilienceState()
    setActivePinia(createPinia())
  })

  afterEach(() => {
    resetHostResilienceState()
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

  it('does not hijack the first online source when local record is pure NFO', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    const { useDataMovieInfo } = await import('../useDataMovieInfo')
    useMediaLibraryStore()

    mocks.getLocalRecordForFile.mockResolvedValue({
      record: createBaseRecord({
        title: '本地 NFO 标题',
        sources: ['NFO'],
      }),
    })
    mocks.javDBGetInfo.mockResolvedValue({
      provider: { id: 'JavDB', name: 'JavDB', baseUrl: 'https://javdb.example.test' },
      sources: ['JavDB'],
      movie: { title: 'DEMO-001 JavDB 在线标题' },
    })

    const scope = effectScope()
    try {
      const file = ref({
        fid: '301',
        pickCode: 'pc-301',
        size: 18297,
        identity: identifyMedia({ filename: 'DEMO-001 纯NFO影片.mp4' }),
      })
      const movieInfo = scope.run(() => useDataMovieInfo(() => file.value))!

      await vi.waitFor(() => {
        expect(mocks.javDBGetInfo).toHaveBeenCalledWith('DEMO-001', expect.any(AbortSignal))
        expect(movieInfo.sources[0]!.label).toBe('JavDB')
        expect(movieInfo.sources[0]!.info.state.value?.movie.title).toBe('DEMO-001 JavDB 在线标题')
      })
    }
    finally {
      scope.stop()
    }
  })

  it('never re-inserts disabled cached source and preserves user sourceOrder/categoryOrders', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    const { useDataMovieInfo } = await import('../useDataMovieInfo')
    const pinia = createPinia()
    setActivePinia(pinia)
    useMediaLibraryStore(pinia)

    mocks.getLocalRecordForFile.mockResolvedValue({
      record: createBaseRecord({
        sources: ['JavDB'],
        detailUrl: 'https://mirror.javdb.example.test/v/demo1',
      }),
    })
    mocks.javBusGetInfo.mockResolvedValue({
      provider: { id: 'JavBus', name: 'JavBus', baseUrl: 'https://javbus.example.test' },
      sources: ['JavBus'],
      movie: { title: 'DEMO-001 JavBus 在线结果' },
    })

    const mountWithPreferences = (options: {
      filename: string
      order: SiteName[]
      enabled: SiteName[]
      categoryOrders?: Partial<Record<'movie' | 'jav_code', SiteName[]>>
    }) => {
      let captured!: ReturnType<typeof useDataMovieInfo>
      const Child = defineComponent({
        setup() {
          const file = ref({
            fid: '401',
            pickCode: 'pc-401',
            size: 18297,
            identity: identifyMedia({ filename: options.filename }),
          })
          captured = useDataMovieInfo(() => file.value)
          return () => null
        },
      })
      const Root = defineComponent({
        setup() {
          provide(movieSourceOrderKey, () => options.order)
          provide(movieEnabledSourcesKey, () => options.enabled)
          provide(movieCategoryOrdersKey, () => ({ ...defaultCategoryOrders, ...options.categoryOrders }))
          return () => h(Child)
        },
      })
      const app = createApp(Root)
      app.use(pinia)
      const root = document.createElement('div')
      app.mount(root)
      return { movieInfo: captured, unmount: () => app.unmount() }
    }

    // 场景 1：常规电影本地缓存来自 Douban，但用户已禁用 Douban（仅启用 JustWatch）-> 绝不把 Douban 重新插回或置顶
    mocks.getLocalRecordForFile.mockResolvedValueOnce({
      record: createBaseRecord({
        mediaKey: createMediaKey('movie:interstellar'),
        mediaType: 'movie',
        title: '星际穿越 本地豆瓣缓存',
        sources: ['Douban'],
      }),
    })
    const disabledCase = mountWithPreferences({
      filename: '星际穿越.2014.mkv',
      order: ['JustWatch'],
      enabled: ['JustWatch'],
      categoryOrders: { movie: ['JustWatch'] },
    })
    try {
      await vi.waitFor(() => {
        expect(disabledCase.movieInfo.sources.map(s => s.label)).toEqual(['JustWatch'])
      })
      // 仅保留用户启用的 JustWatch，未被豆瓣缓存冒充或插回
      expect(disabledCase.movieInfo.sources[0]!.info.state.value).toBeUndefined()
    }
    finally {
      disabledCase.unmount()
    }

    // 场景 2：用户将 JavBus 排在 JavDB 之前 -> 保持 ['JavBus', 'JavDB'] 顺序，不把缓存命中的 JavDB 重新置顶
    mocks.javBusGetInfo.mockClear()
    const reorderedCase = mountWithPreferences({
      filename: 'DEMO-001 排序与禁用测试.mp4',
      order: ['JavBus', 'JavDB'],
      enabled: ['JavBus', 'JavDB'],
      categoryOrders: { jav_code: ['JavBus', 'JavDB'] },
    })
    try {
      await vi.waitFor(() => {
        expect(reorderedCase.movieInfo.sources.map(s => s.label)).toEqual(['JavBus', 'JavDB'])
      })
      const [javBusSource, javDBSource] = reorderedCase.movieInfo.sources
      expect(javBusSource!.lazy).toBe(true)
      expect(javDBSource!.lazy).toBeUndefined()
      expect(javDBSource!.info.state.value?.movie.title).toBe('DEMO-001 本地影库缓存标题')
      expect(javDBSource!.info.state.value?.provider.baseUrl).toBe('https://mirror.javdb.example.test')
      expect(mocks.javDBGetInfo).not.toHaveBeenCalled()
      expect(mocks.javBusGetInfo).not.toHaveBeenCalled()
    }
    finally {
      reorderedCase.unmount()
    }
  })

  it('fills provider.baseUrl with detailUrl origin, poster referer origin, or javOrigins fallback and respects account hint', async () => {
    const { useMediaLibraryStore } = await import('@/mediaLibrary')
    const { useDataMovieInfo } = await import('../useDataMovieInfo')
    useMediaLibraryStore()

    // 1. 无 detailUrl 时优先取 poster.referer 的 origin
    mocks.getLocalRecordForFile.mockResolvedValueOnce({
      record: createBaseRecord({
        sources: ['JavDB'],
        detailUrl: undefined,
        poster: { url: 'https://img.example.test/p.jpg', referer: 'https://ref.javdb.example.test/v/1', source: 'JavDB' },
      }),
    })
    const scope1 = effectScope()
    try {
      const file = ref({
        fid: '501',
        pickCode: 'pc-501',
        size: 18297,
        identity: identifyMedia({ filename: 'DEMO-001 referer来源.mp4' }),
      })
      const movieInfo = scope1.run(() => useDataMovieInfo(() => file.value))!
      await vi.waitFor(() => expect(movieInfo.sources[0]?.info.state.value?.provider.baseUrl).toBe('https://ref.javdb.example.test'))
    }
    finally {
      scope1.stop()
    }

    // 2. detailUrl 与 poster.referer 均无时回落到 javOrigins 默认站址
    mocks.getLocalRecordForFile.mockResolvedValueOnce({
      record: createBaseRecord({
        sources: ['JavDB'],
        detailUrl: undefined,
        poster: { url: 'https://img.example.test/p.jpg', source: 'JavDB' },
      }),
    })
    const scope2 = effectScope()
    try {
      const file = ref({
        fid: '502',
        pickCode: 'pc-502',
        size: 18297,
        identity: identifyMedia({ filename: 'DEMO-001 默认站址回落.mp4' }),
      })
      const movieInfo = scope2.run(() => useDataMovieInfo(() => file.value))!
      await vi.waitFor(() => expect(movieInfo.sources[0]?.info.state.value?.provider.baseUrl).toBe('https://javdb.com'))
    }
    finally {
      scope2.stop()
    }

    // 3. 已知当前账号未开启影库且无本账号 hint（即使其他账号有 hint）时，不等待影库就绪
    mocks.libraryEnabled = false
    mocks.storeUid = '2002'
    mocks.hasStoredHint.mockImplementation(uid => uid === '1001')
    mocks.hasAnyStoredHint.mockReturnValue(true)
    const pinia2 = createPinia()
    setActivePinia(pinia2)
    useMediaLibraryStore(pinia2)
    mocks.whenReady.mockClear()
    mocks.javDBGetInfo.mockResolvedValueOnce({
      provider: { id: 'JavDB', name: 'JavDB', baseUrl: 'https://javdb.example.test' },
      sources: ['JavDB'],
      movie: { title: 'DEMO-003 非影库账号直连结果' },
    })
    const scope3 = effectScope()
    try {
      const file = ref({
        fid: '503',
        pickCode: 'pc-503',
        size: 18297,
        identity: identifyMedia({ filename: 'DEMO-003 非影库账号.mp4' }),
      })
      const movieInfo = scope3.run(() => useDataMovieInfo(() => file.value))!
      await vi.waitFor(() => expect(movieInfo.sources[0]?.info.state.value?.movie.title).toBe('DEMO-003 非影库账号直连结果'))
      expect(mocks.hasStoredHint).toHaveBeenCalledWith('2002')
      expect(mocks.whenReady).not.toHaveBeenCalled()
    }
    finally {
      scope3.stop()
    }
  })
})
