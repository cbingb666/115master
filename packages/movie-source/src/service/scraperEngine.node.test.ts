// @vitest-environment node
import type { WithMovieCacheOptions } from '../cache/index.ts'
import type { MovieSourceId, MovieSourceResult, MovieTransport } from '../model/types.ts'
import type { ProviderLookupQuery } from '../providers/types.ts'
import type { MovieSourceClientFactory } from './clientFactory.ts'
import type { MovieSourceConfigSnapshot } from './config.ts'
import type { ScrapePolicy } from './scraperEngine.ts'
import { identifyMedia } from '@115master/movie-code'
import { JSDOM } from 'jsdom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryKeyValueCache, withMovieCache } from '../cache/index.ts'
import { createSourceCircuitBreaker } from '../orchestrator/circuitBreaker.ts'
import { createSourceRateLimiterPool } from '../orchestrator/sourcePool.ts'
import {
  CINEMETA_API_ORIGIN,
  createDefaultCategorySourceOrders,
  DEFAULT_JAV_ORIGINS,
  IMDB_SUGGEST_ORIGIN,
} from '../registry/index.ts'
import { DEFAULT_STASHDB_CONFIG, DEFAULT_THEPORNDB_CONFIG } from './config.ts'
import { createScraperEngine } from './scraperEngine.ts'

function createSnapshot(overrides: Partial<MovieSourceConfigSnapshot> = {}): MovieSourceConfigSnapshot {
  return {
    javOrigins: DEFAULT_JAV_ORIGINS,
    stashDB: DEFAULT_STASHDB_CONFIG,
    thePornDB: DEFAULT_THEPORNDB_CONFIG,
    ...overrides,
  }
}

function createPolicy(overrides: Partial<ScrapePolicy> = {}): ScrapePolicy {
  return {
    version: 1,
    nfoEnabled: false,
    enabledSources: ['Douban', 'JustWatch', 'Bangumi', 'AniList', 'JavBus', 'JavDB'],
    categoryOrders: createDefaultCategorySourceOrders(),
    ...overrides,
  }
}

const nodeXmlParser = (raw: string) => new JSDOM(raw, { contentType: 'application/xml' }).window.document
const nodeHtmlParser = (html: string) => new JSDOM(html, { contentType: 'text/html' }).window.document

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('createScraperEngine (pure Node environment without DOMParser or DB)', () => {
  it('refreshes all applicable providers past positive and negative caches, retaining successful fields', async () => {
    const cache = createMemoryKeyValueCache()
    const transport = vi.fn<MovieTransport>(async () => new Response(null, { status: 500 }))
    const fileName = 'ABC-123.mkv'
    const input = { identity: identifyMedia({ filename: fileName }), fileName }
    const signal = new AbortController().signal
    let cached = true
    const lookup = vi.fn(async (id: MovieSourceId): Promise<MovieSourceResult | undefined> => {
      if (id === 'JavDB' && !cached)
        throw new Error('站点暂时不可用')
      if (id === 'JavBus' && cached)
        return undefined
      return {
        provider: { id, name: id },
        sources: [id],
        movie: { title: cached ? '旧资料' : '新资料', uniqueIds: [{ type: 'jav', value: 'ABC-123' }] },
      }
    })
    const makeProvider = (id: MovieSourceId) => withMovieCache({
      id,
      baseUrl: id === 'JavDB' ? DEFAULT_JAV_ORIGINS.JavDB : DEFAULT_JAV_ORIGINS.JavBus,
      lookup: () => lookup(id),
    }, { cache })
    await makeProvider('JavDB').lookup({ code: 'ABC-123' }, { signal })
    await makeProvider('JavBus').lookup({ code: 'ABC-123' }, { signal })
    lookup.mockClear()
    cached = false
    const engine = createScraperEngine({
      config: { getSnapshot: () => createSnapshot() },
      transports: { anonymous: transport, credential: transport, bounded: transport },
      createClient: makeProvider as unknown as MovieSourceClientFactory,
      cache: { cache },
    })
    try {
      const policy = createPolicy({ enabledSources: ['JavDB', 'JavBus', 'Douban'] })
      expect(await engine.scrapeOne({ input, policy, priority: 0, signal })).toMatchObject({
        status: 'matched',
        result: { movie: { title: '旧资料' } },
      })
      expect(lookup).not.toHaveBeenCalled()
      expect(await engine.scrapeOne({ input, policy, priority: 0, signal, refresh: true })).toMatchObject({
        status: 'matched',
        matchedSource: 'JavBus',
        result: { movie: { title: '新资料' } },
      })
      expect(lookup.mock.calls.flat().sort()).toEqual(['JavBus', 'JavDB'])
    }
    finally {
      engine.dispose()
    }
  })

  it('reports refresh timeout instead of falling back to an old result', async () => {
    vi.useFakeTimers()
    const transport = vi.fn<MovieTransport>((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
    }))
    const engine = createScraperEngine({
      config: { getSnapshot: () => createSnapshot() },
      transports: { anonymous: transport, credential: transport, bounded: transport },
    })
    try {
      const fileName = 'ABC-123.mkv'
      const attempt = engine.scrapeOne({
        input: { identity: identifyMedia({ filename: fileName }), fileName },
        policy: createPolicy({ enabledSources: ['JavBus'], hardDeadlineMs: 500 }),
        priority: 0,
        signal: new AbortController().signal,
        refresh: true,
      })
      await vi.advanceTimersByTimeAsync(500)
      expect(await attempt).toMatchObject({ status: 'failed', failureReason: expect.stringContaining('超时') })
    }
    finally {
      engine.dispose()
    }
  })

  it.each([false, true])('tries the next source after an incompatible work ID (cached: %s)', async (cached) => {
    const cache = createMemoryKeyValueCache()
    const transport = vi.fn<MovieTransport>(async () => new Response(null, { status: 500 }))
    const policy = createPolicy({
      enabledSources: ['Cinemeta', 'IMDb'],
      categoryOrders: { ...createDefaultCategorySourceOrders(), movie: ['Cinemeta', 'IMDb'] },
    })
    const fileName = 'Lake Crossing.2020.[imdb-tt9000101].mkv'
    const lookup = vi.fn((id: MovieSourceId): Promise<MovieSourceResult> => Promise.resolve({
      provider: { id, name: id },
      sources: [id],
      movie: {
        title: id === 'Cinemeta' ? 'Lake Crossing' : 'Lac Traversant',
        year: id === 'Cinemeta' ? '2020' : '2022',
        uniqueIds: [{ type: 'imdb', value: id === 'Cinemeta' ? 'tt9000102' : 'tt9000101' }],
      },
    }))
    const makeProvider = (id: MovieSourceId) => withMovieCache({
      id,
      baseUrl: id === 'Cinemeta' ? CINEMETA_API_ORIGIN : IMDB_SUGGEST_ORIGIN,
      lookup: () => lookup(id),
    }, { cache })
    const input = { identity: identifyMedia({ filename: fileName }), fileName }
    const signal = new AbortController().signal
    if (cached) {
      const media = { category: 'movie' as const, title: 'Lake Crossing', year: 2020, explicitIds: { imdb: 'tt9000101' } }
      await makeProvider('Cinemeta').lookup({ media }, { signal, strict: false })
      lookup.mockClear()
    }
    const engine = createScraperEngine({
      config: { getSnapshot: () => createSnapshot() },
      transports: { anonymous: transport, credential: transport, bounded: transport },
      createClient: makeProvider as unknown as MovieSourceClientFactory,
      cache: { cache },
    })
    try {
      const outcome = await engine.scrapeOne({ input, policy, priority: 0, signal })
      expect(outcome).toMatchObject({
        status: 'matched',
        matchedSource: 'IMDb',
        result: { movie: { title: 'Lac Traversant' } },
      })
      expect(lookup.mock.calls.flat()).toEqual(cached ? ['IMDb'] : ['Cinemeta', 'IMDb'])
    }
    finally {
      engine.dispose()
    }
  })

  it('runs storage-free JSON scrape with configurable Bangumi User-Agent and no global DOMParser', async () => {
    expect(typeof globalThis.DOMParser).toBe('undefined')

    const seenHeaders: Array<string | null> = []
    const transport = vi.fn<MovieTransport>(async (_url, init) => {
      seenHeaders.push(new Headers(init?.headers).get('user-agent'))
      return Response.json({
        data: [
          {
            id: 400602,
            type: 2,
            name: '葬送のフリーレン',
            name_cn: '葬送的芙莉莲',
            summary: '打倒魔王后的奇幻旅途',
            date: '2023-09-29',
            rating: { score: 8.6, total: 35000 },
            images: { large: 'https://lain.bgm.tv/pic/cover/l/13/c5/400602_12345.jpg' },
          },
        ],
      })
    })

    const engine = createScraperEngine({
      config: { getSnapshot: () => createSnapshot() },
      transports: { anonymous: transport, credential: transport, bounded: transport },
      userAgent: 'PortableCLI/2.0',
    })

    const fileName = '[ANi] 葬送的芙莉莲 - 01 [1080P].mp4'
    const outcome = await engine.scrapeOne({
      input: {
        identity: identifyMedia({ filename: fileName }),
        fileName,
      },
      policy: createPolicy({ enabledSources: ['Bangumi'] }),
      priority: 0,
      signal: new AbortController().signal,
    })

    expect(outcome.status).toBe('matched')
    if (outcome.status === 'matched') {
      expect(outcome.matchedSource).toBe('Bangumi')
      expect(outcome.result.movie).toMatchObject({
        kind: 'tvshow',
        title: '葬送的芙莉莲',
        originalTitle: '葬送のフリーレン',
        year: '2023',
      })
    }
    expect(seenHeaders).toEqual(['PortableCLI/2.0'])
    engine.dispose()
  })

  it('passes parseXml and parseHtml through without global DOMParser for NFO and HTML providers', async () => {
    expect(typeof globalThis.DOMParser).toBe('undefined')

    const javBusHtml = `
      <div class="container">
        <h3>ABC-123 纯节点测试影片</h3>
        <div class="movie">
          <div class="info"><p><span class="header">識別碼:</span><span>ABC-123</span></p></div>
        </div>
      </div>
    `
    const transport = vi.fn<MovieTransport>(async () => new Response(javBusHtml, { status: 200 }))

    const engine = createScraperEngine({
      config: { getSnapshot: () => createSnapshot() },
      transports: { anonymous: transport, credential: transport, bounded: transport },
      parseXml: nodeXmlParser,
      parseHtml: nodeHtmlParser,
    })

    const nfoXml = '<?xml version="1.0" encoding="UTF-8"?><movie><title>本地灯塔</title><year>2025</year></movie>'
    const localOutcome = await engine.scrapeOne({
      input: {
        identity: identifyMedia({ filename: '本地灯塔.2025.mkv' }),
        fileName: '本地灯塔.2025.mkv',
        loadLocalNfo: async (_signal, helpers) => helpers.parseNfo(nfoXml).movie ?? null,
      },
      policy: createPolicy({ nfoEnabled: true, enabledSources: ['Douban'] }),
      priority: 0,
      signal: new AbortController().signal,
    })

    expect(localOutcome.status).toBe('matched')
    if (localOutcome.status === 'matched') {
      expect(localOutcome.matchedSource).toBe('NFO')
      expect(localOutcome.result.movie.title).toBe('本地灯塔')
    }
    expect(transport).not.toHaveBeenCalled()

    const htmlOutcome = await engine.scrapeOne({
      input: {
        identity: identifyMedia({ filename: 'ABC-123.mp4' }),
        fileName: 'ABC-123.mp4',
      },
      policy: createPolicy({ nfoEnabled: false, enabledSources: ['JavBus'] }),
      priority: 0,
      signal: new AbortController().signal,
    })

    expect(htmlOutcome.status).toBe('matched')
    if (htmlOutcome.status === 'matched') {
      expect(htmlOutcome.matchedSource).toBe('JavBus')
      expect(htmlOutcome.result.movie.title).toBe('纯节点测试影片')
    }
    expect(transport).toHaveBeenCalledOnce()
    engine.dispose()
  })

  it('enforces registry risk metadata: Douban 418/403 cooldown + allSourcesCooldown/retryAfterMs and AniList pure CJK skip', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))

    const calls: string[] = []
    const transport = vi.fn<MovieTransport>(async (url) => {
      calls.push(url)
      if (url.includes('douban.com'))
        return new Response('', { status: 418 })
      return new Response('', { status: 404 })
    })

    const engine = createScraperEngine({
      config: { getSnapshot: () => createSnapshot() },
      transports: { anonymous: transport, credential: transport, bounded: transport },
    })

    const pureCjkAnime = await engine.scrapeOne({
      input: {
        identity: identifyMedia({ filename: '[ANi] 葬送的芙莉莲 - 01.mp4' }),
        fileName: '[ANi] 葬送的芙莉莲 - 01.mp4',
      },
      policy: createPolicy({ enabledSources: ['AniList'] }),
      priority: 2,
      signal: new AbortController().signal,
    })
    expect(pureCjkAnime.status).toBe('unmatched')
    expect(calls).toEqual([])

    const firstDouban = await engine.scrapeOne({
      input: {
        identity: identifyMedia({ filename: '星际穿越.2014.mkv' }),
        fileName: '星际穿越.2014.mkv',
      },
      policy: createPolicy({ enabledSources: ['Douban'] }),
      priority: 3,
      signal: new AbortController().signal,
    })
    expect(firstDouban.status).toBe('failed')
    if (firstDouban.status === 'failed') {
      expect(firstDouban.allSourcesCooldown).toBe(true)
      expect(firstDouban.retryAfterMs).toBe(5 * 60_000)
    }
    expect(calls).toHaveLength(1)

    const health = engine.getSourceHealth().find(item => item.id === 'Douban')
    expect(health).toMatchObject({ id: 'Douban', state: 'open', health: 'cooldown' })

    vi.advanceTimersByTime(60_000)
    const secondDouban = await engine.scrapeOne({
      input: {
        identity: identifyMedia({ filename: '盗梦空间.2010.mkv' }),
        fileName: '盗梦空间.2010.mkv',
      },
      policy: createPolicy({ enabledSources: ['Douban'] }),
      priority: 3,
      signal: new AbortController().signal,
    })
    expect(secondDouban.status).toBe('failed')
    if (secondDouban.status === 'failed') {
      expect(secondDouban.allSourcesCooldown).toBe(true)
      expect(secondDouban.retryAfterMs).toBe(4 * 60_000)
    }
    expect(calls).toHaveLength(1)
    engine.dispose()
  })

  it('deduplicates concurrent in-flight scrapes for same series/query and isolates single-caller aborts', async () => {
    let resolveNetwork!: (resp: Response) => void
    const transport = vi.fn<MovieTransport>(() => new Promise<Response>((resolve) => {
      resolveNetwork = resolve
    }))

    const engine = createScraperEngine({
      config: { getSnapshot: () => createSnapshot() },
      transports: { anonymous: transport, credential: transport, bounded: transport },
    })

    const policy = createPolicy({ enabledSources: ['Bangumi'] })
    const abortA = new AbortController()
    const abortB = new AbortController()

    const reqA = engine.scrapeOne({
      input: {
        identity: identifyMedia({ filename: '[ANi] 葬送的芙莉莲 - 01 [1080P].mp4' }),
        fileName: '[ANi] 葬送的芙莉莲 - 01 [1080P].mp4',
      },
      policy,
      priority: 2,
      signal: abortA.signal,
    })
    const reqB = engine.scrapeOne({
      input: {
        identity: identifyMedia({ filename: '[ANi] 葬送的芙莉莲 - 02 [1080P].mp4' }),
        fileName: '[ANi] 葬送的芙莉莲 - 02 [1080P].mp4',
      },
      policy,
      priority: 2,
      signal: abortB.signal,
    })
    const reqC = engine.scrapeOne({
      input: {
        identity: identifyMedia({ filename: '[ANi] 葬送的芙莉莲 - 03 [1080P].mp4' }),
        fileName: '[ANi] 葬送的芙莉莲 - 03 [1080P].mp4',
      },
      policy,
      priority: 0,
      signal: new AbortController().signal,
    })

    expect(transport).toHaveBeenCalledOnce()

    abortA.abort(new DOMException('caller A aborted', 'AbortError'))
    await expect(reqA).rejects.toThrow()

    resolveNetwork(Response.json({
      data: [{
        id: 400602,
        type: 2,
        name: '葬送のフリーレン',
        name_cn: '葬送的芙莉莲',
        date: '2023-09-29',
      }],
    }))

    const [resB, resC] = await Promise.all([reqB, reqC])
    expect(resB.status).toBe('matched')
    expect(resC.status).toBe('matched')
    expect(transport).toHaveBeenCalledOnce()
    engine.dispose()
  })

  it('isolates in-flight and cached scrapes across seasons while sharing same-season episode lookups', async () => {
    const cache = createMemoryKeyValueCache()
    const pending = new Map<number, () => void>()
    const lookup = vi.fn((query: ProviderLookupQuery) => {
      const season = query.media?.season ?? 0
      return new Promise<MovieSourceResult>((resolve) => {
        pending.set(season, () => resolve({
          provider: { id: 'Cinemeta', name: 'Cinemeta' },
          sources: ['Cinemeta'],
          movie: { title: `风骚律师 第${season}季`, year: '2015' },
        }))
      })
    })
    const createClient = ((
      sourceId: MovieSourceId,
      _config: unknown,
      _transport: MovieTransport,
      cacheOptions?: WithMovieCacheOptions,
    ) => withMovieCache({
      id: sourceId,
      baseUrl: 'https://cinemeta.example.test',
      lookup: (query: ProviderLookupQuery) => lookup(query),
    }, { cache: cacheOptions?.cache ?? cache })) as unknown as MovieSourceClientFactory
    const transport = vi.fn<MovieTransport>(async () => new Response('', { status: 500 }))
    const engine = createScraperEngine({
      config: { getSnapshot: () => createSnapshot() },
      transports: { anonymous: transport, credential: transport, bounded: transport },
      cache: { cache },
      createClient,
    })
    const policy = createPolicy({ enabledSources: ['Cinemeta'] })
    const scrape = (fileName: string) => engine.scrapeOne({
      input: { identity: identifyMedia({ filename: fileName }), fileName },
      policy,
      priority: 0,
      signal: new AbortController().signal,
    })

    const season5 = scrape('风骚律师.S05E01.2015.mkv')
    const season6 = scrape('风骚律师.S06E01.2015.mkv')
    await vi.waitFor(() => expect(lookup).toHaveBeenCalledTimes(2))
    expect(lookup.mock.calls.map(([query]) => query.media?.season).sort()).toEqual([5, 6])
    pending.get(5)!()
    pending.get(6)!()
    const [result5, result6] = await Promise.all([season5, season6])
    expect(result5.status).toBe('matched')
    expect(result6.status).toBe('matched')
    if (result5.status === 'matched')
      expect(result5.result.movie.title).toBe('风骚律师 第5季')
    if (result6.status === 'matched')
      expect(result6.result.movie.title).toBe('风骚律师 第6季')

    const episode2 = await scrape('风骚律师.S05E02.2015.mkv')
    expect(episode2.status).toBe('matched')
    if (episode2.status === 'matched')
      expect(episode2.result.movie.title).toBe('风骚律师 第5季')
    const season6Episode2 = await scrape('风骚律师.S06E02.2015.mkv')
    expect(season6Episode2.status).toBe('matched')
    if (season6Episode2.status === 'matched')
      expect(season6Episode2.result.movie.title).toBe('风骚律师 第6季')
    expect(lookup).toHaveBeenCalledTimes(2)
    engine.dispose()
  })

  it('supports stateless computeOshash closure without leaking host storage identifiers', async () => {
    const computeOshash = vi.fn(async () => '0123456789abcdef')
    const transport = vi.fn<MovieTransport>(async (_url, init) => {
      const body = String(init?.body ?? '')
      if (body.includes('findScenesBySceneFingerprints')) {
        return Response.json({
          data: {
            findScenesBySceneFingerprints: [[{
              id: '11111111-1111-4111-8111-111111111111',
              deleted: false,
              title: '指纹命中影片',
              code: 'TST-999',
              fingerprints: [{ hash: '0123456789abcdef', algorithm: 'OSHASH' }],
            }]],
          },
        })
      }
      return Response.json({
        data: { queryScenes: { scenes: [] }, byTitle: { scenes: [] } },
      })
    })

    const engine = createScraperEngine({
      config: {
        getSnapshot: () => createSnapshot({
          stashDB: { endpoint: 'https://stashdb.org/graphql', apiKey: 'test-key' },
        }),
      },
      transports: { anonymous: transport, credential: transport, bounded: transport },
    })

    const outcome = await engine.scrapeOne({
      input: {
        identity: identifyMedia({ filename: 'TST-999.mp4' }),
        fileName: 'TST-999.mp4',
        durationSec: 120,
        computeOshash,
      },
      policy: createPolicy({ enabledSources: ['StashDB'] }),
      priority: 0,
      signal: new AbortController().signal,
    })

    expect(outcome.status).toBe('matched')
    if (outcome.status === 'matched') {
      expect(outcome.matchedSource).toBe('StashDB')
      expect(outcome.result.movie.title).toBe('指纹命中影片')
    }
    expect(computeOshash).toHaveBeenCalledOnce()
    engine.dispose()
  })

  it('automatically applies Douban HTTP-level background pacing and maxInFlight <= 1 for P3 scrapes inside ScraperEngine', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))

    const requestTimestamps: number[] = []
    let inFlight = 0
    let maxInFlight = 0
    const transport = vi.fn<MovieTransport>(async (url) => {
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      requestTimestamps.push(Date.now())
      try {
        await new Promise(resolve => setTimeout(resolve, 40))
        if (url.includes('subject_suggest')) {
          return Response.json([
            { id: '1889243', title: '星际穿越', sub_title: 'Interstellar', year: '2014', type: 'movie', episode: '' },
          ])
        }
        if (url.includes('/photos'))
          return Response.json({ photos: [] })
        return Response.json({
          id: '1889243',
          title: '星际穿越',
          year: '2014',
          rating: { value: 9.4, max: 10, count: 1000 },
        })
      }
      finally {
        inFlight--
      }
    })

    const engine = createScraperEngine({
      config: { getSnapshot: () => createSnapshot() },
      transports: { anonymous: transport, credential: transport, bounded: transport },
    })
    const policy = createPolicy({ enabledSources: ['Douban'] })

    const firstPromise = engine.scrapeOne({
      input: { identity: identifyMedia({ filename: '星际穿越.2014.mkv' }), fileName: '星际穿越.2014.mkv' },
      policy,
      priority: 3,
      signal: new AbortController().signal,
    })

    await vi.advanceTimersByTimeAsync(1_700)
    const first = await firstPromise
    expect(first.status).toBe('matched')
    expect(maxInFlight).toBe(1)
    expect(requestTimestamps).toHaveLength(3)
    const baseTime = requestTimestamps[0]!
    expect(requestTimestamps.map(t => t - baseTime)).toEqual([0, 800, 1_600])

    const secondPromise = engine.scrapeOne({
      input: { identity: identifyMedia({ filename: '星际穿越2.2014.mkv' }), fileName: '星际穿越2.2014.mkv' },
      policy,
      priority: 3,
      signal: new AbortController().signal,
    })

    await vi.advanceTimersByTimeAsync(699)
    expect(requestTimestamps).toHaveLength(3)

    await vi.advanceTimersByTimeAsync(1)
    expect(requestTimestamps).toHaveLength(4)
    expect(requestTimestamps[3]! - baseTime).toBe(2_400)

    await vi.advanceTimersByTimeAsync(2_000)
    await secondPromise
    expect(maxInFlight).toBe(1)
    engine.dispose()
  })

  it('keeps Douban circuitBreaker closed on weixin fallback 403 and lets next movie succeed via subject_suggest', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))

    let weixinCalls = 0
    const transport = vi.fn<MovieTransport>(async (url) => {
      if (url.includes('subject_suggest')) {
        if (url.includes(encodeURIComponent('星际穿越'))) {
          return Response.json([
            { id: '1889243', title: '星际穿越', sub_title: 'Interstellar', year: '2014', type: 'movie', episode: '' },
          ])
        }
        return Response.json([])
      }
      if (url.includes('/rexxar/api/v2/search/weixin')) {
        weixinCalls++
        return new Response('forbidden', { status: 403 })
      }
      if (url.includes('media-imdb.com')) {
        return Response.json({
          d: [{ id: 'tt9999999', l: 'Unlisted Film', qid: 'movie', y: 2024 }],
        })
      }
      if (url.includes('/photos'))
        return Response.json({ photos: [] })
      return Response.json({
        id: '1889243',
        title: '星际穿越',
        year: '2014',
        rating: { value: 9.4, max: 10, count: 1000 },
      })
    })

    const circuitBreaker = createSourceCircuitBreaker()
    const engine = createScraperEngine({
      config: { getSnapshot: () => createSnapshot() },
      transports: { anonymous: transport, credential: transport, bounded: transport },
      circuitBreaker,
    })

    const onlyDoubanPromise = engine.scrapeOne({
      input: { identity: identifyMedia({ filename: '冷门片.2024.mkv' }), fileName: '冷门片.2024.mkv' },
      policy: createPolicy({ enabledSources: ['Douban'] }),
      priority: 3,
      signal: new AbortController().signal,
    })
    await vi.advanceTimersByTimeAsync(1_000)
    const onlyDouban = await onlyDoubanPromise
    expect(onlyDouban.status).toBe('unmatched')
    expect(weixinCalls).toBe(1)
    expect(circuitBreaker.getHealth('Douban').state).toBe('closed')

    await vi.advanceTimersByTimeAsync(1_000)
    const nextMoviePromise = engine.scrapeOne({
      input: { identity: identifyMedia({ filename: '星际穿越.2014.mkv' }), fileName: '星际穿越.2014.mkv' },
      policy: createPolicy({ enabledSources: ['Douban'] }),
      priority: 3,
      signal: new AbortController().signal,
    })
    await vi.advanceTimersByTimeAsync(2_000)
    const nextMovie = await nextMoviePromise
    expect(nextMovie.status).toBe('matched')
    if (nextMovie.status === 'matched') {
      expect(nextMovie.matchedSource).toBe('Douban')
      expect(nextMovie.result.movie.title).toBe('星际穿越')
    }
    expect(circuitBreaker.getHealth('Douban').state).toBe('closed')

    await vi.advanceTimersByTimeAsync(1_000)
    const fallbackToImdbPromise = engine.scrapeOne({
      input: { identity: identifyMedia({ filename: 'Unlisted Film.2024.mkv' }), fileName: 'Unlisted Film.2024.mkv' },
      policy: createPolicy({ enabledSources: ['Douban', 'IMDb', 'Bangumi', 'JustWatch'] }),
      priority: 3,
      signal: new AbortController().signal,
    })
    await vi.advanceTimersByTimeAsync(1_000)
    const fallbackToImdb = await fallbackToImdbPromise
    expect(fallbackToImdb.status).toBe('matched')
    if (fallbackToImdb.status === 'matched')
      expect(fallbackToImdb.matchedSource).toBe('IMDb')
    expect(weixinCalls).toBe(1)
    expect(circuitBreaker.getHealth('Douban').state).toBe('closed')
    engine.dispose()
  })

  it('returns cached movie results in 0ms inside ScraperEngine even when source circuit breaker is open without occupying limiter', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))

    const cache = createMemoryKeyValueCache({ now: () => Date.now() })
    const rateLimiter = createSourceRateLimiterPool()
    const circuitBreaker = createSourceCircuitBreaker()
    const scheduleSpy = vi.spyOn(rateLimiter, 'schedule')

    const transport = vi.fn<MovieTransport>(async () => Response.json({
      data: [{
        id: 400602,
        type: 2,
        name: '葬送のフリーレン',
        name_cn: '葬送的芙莉莲',
        date: '2023-09-29',
      }],
    }))

    const engine = createScraperEngine({
      config: { getSnapshot: () => createSnapshot() },
      transports: { anonymous: transport, credential: transport, bounded: transport },
      cache: { cache },
      rateLimiter,
      circuitBreaker,
    })

    const fileName = '[ANi] 葬送的芙莉莲 - 01 [1080P].mp4'
    const first = await engine.scrapeOne({
      input: { identity: identifyMedia({ filename: fileName }), fileName },
      policy: createPolicy({ enabledSources: ['Bangumi'] }),
      priority: 0,
      signal: new AbortController().signal,
    })
    expect(first.status).toBe('matched')
    expect(transport).toHaveBeenCalledTimes(1)
    expect(scheduleSpy).toHaveBeenCalledTimes(1)

    circuitBreaker.recordFailure('Bangumi', { httpStatus: 429 })
    expect(circuitBreaker.canAttempt('Bangumi')).toBe(false)
    const lastStartedBefore = rateLimiter.getLastStartedAt('Bangumi')

    vi.advanceTimersByTime(100)
    const cachedHit = await engine.scrapeOne({
      input: { identity: identifyMedia({ filename: fileName }), fileName },
      policy: createPolicy({ enabledSources: ['Bangumi'] }),
      priority: 3,
      signal: new AbortController().signal,
    })

    expect(cachedHit.status).toBe('matched')
    expect(cachedHit.elapsedMs).toBe(0)
    expect(transport).toHaveBeenCalledTimes(1)
    expect(scheduleSpy).toHaveBeenCalledTimes(1)
    expect(rateLimiter.getLastStartedAt('Bangumi')).toBe(lastStartedBefore)
    engine.dispose()
  })
  it('classifies negative-cache plus open circuit cooldown as allSourcesCooldown without fake timeout, then probes and recovers', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))

    const cache = createMemoryKeyValueCache({ now: () => Date.now() })
    const circuitBreaker = createSourceCircuitBreaker({ random: () => 0 })
    let bangumiCalls = 0
    let imdbCalls = 0
    let bangumiMode: 'timeout' | 'ok' = 'timeout'

    const transport = vi.fn<MovieTransport>(async (url, init) => {
      if (url.includes('api.bgm.tv')) {
        bangumiCalls += 1
        if (bangumiMode === 'timeout') {
          return await new Promise<Response>((_resolve, reject) => {
            const signal = init?.signal
            if (!signal) {
              reject(new Error('missing abort signal'))
              return
            }
            if (signal.aborted) {
              reject(signal.reason)
              return
            }
            signal.addEventListener('abort', () => reject(signal.reason), { once: true })
          })
        }
        return Response.json({
          data: [{ id: 400602, type: 2, name: 'Test Show A', name_cn: 'Test Show A', date: '2024-01-01' }],
        })
      }
      if (url.includes('v3.sg.media-imdb.com')) {
        imdbCalls += 1
        return Response.json({ d: [] })
      }
      throw new Error(`unexpected transport url: ${url}`)
    })

    const engine = createScraperEngine({
      config: { getSnapshot: () => createSnapshot() },
      transports: { anonymous: transport, credential: transport, bounded: transport },
      cache: { cache },
      circuitBreaker,
    })
    const policy = createPolicy({ enabledSources: ['Bangumi', 'IMDb'] })
    const makeRequest = (letter: string) => {
      const fileName = `[ANi] Test Show ${letter} - 01 [1080P].mp4`
      return {
        input: { identity: identifyMedia({ filename: fileName }), fileName },
        policy,
        priority: 3 as const,
        signal: new AbortController().signal,
      }
    }

    for (const letter of ['A', 'B', 'C']) {
      const pending = engine.scrapeOne(makeRequest(letter))
      await vi.advanceTimersByTimeAsync(3_000)
      const failed = await pending
      expect(failed.status).toBe('failed')
      if (failed.status === 'failed') {
        expect(failed.failureReason).toBe('请求超时')
        expect(failed.elapsedMs).toBeGreaterThanOrEqual(2_799)
      }
    }
    expect(imdbCalls).toBe(3)
    expect(circuitBreaker.getHealth('Bangumi').state).toBe('open')
    expect(circuitBreaker.canAttempt('Bangumi')).toBe(false)

    const transportCallsBefore = transport.mock.calls.length
    const bangumiCallsBefore = bangumiCalls
    const skippedPromise = engine.scrapeOne(makeRequest('A'))
    await vi.advanceTimersByTimeAsync(0)
    const skipped = await skippedPromise
    expect(skipped.status).toBe('failed')
    if (skipped.status === 'failed') {
      expect(skipped.allSourcesCooldown).toBe(true)
      expect(skipped.matchedSource).toBe('Bangumi')
      expect(skipped.failureReason).toBe('Bangumi冷却中，稍后重试')
      expect(skipped.failureReason).not.toContain('超时')
      expect(skipped.retryAfterMs).toBeGreaterThan(0)
      expect(skipped.retryAfterMs).toBeLessThanOrEqual(60_000)
    }
    expect(transport.mock.calls.length).toBe(transportCallsBefore)
    expect(bangumiCalls).toBe(bangumiCallsBefore)

    const newTitle = engine.scrapeOne(makeRequest('D'))
    await vi.advanceTimersByTimeAsync(1_000)
    const mixed = await newTitle
    expect(mixed).toMatchObject({ status: 'failed', matchedSource: 'Bangumi', failureReason: 'Bangumi冷却中，稍后重试' })
    expect(mixed).toHaveProperty('retryAfterMs', expect.any(Number))
    expect(mixed).not.toHaveProperty('allSourcesCooldown')
    expect(bangumiCalls).toBe(bangumiCallsBefore)
    expect(imdbCalls).toBe(4)

    bangumiMode = 'ok'
    const cooldownUntil = circuitBreaker.getCooldownUntil('Bangumi')!
    expect(cooldownUntil).toBeGreaterThan(Date.now())
    await vi.advanceTimersByTimeAsync(cooldownUntil - Date.now() + 1)
    const recoveryPromise = engine.scrapeOne(makeRequest('A'))
    await vi.advanceTimersByTimeAsync(100)
    const recovered = await recoveryPromise
    expect(recovered.status).toBe('matched')
    if (recovered.status === 'matched')
      expect(recovered.matchedSource).toBe('Bangumi')
    expect(bangumiCalls).toBe(bangumiCallsBefore + 1)
    expect(circuitBreaker.getHealth('Bangumi').state).toBe('closed')
    engine.dispose()
  })

  it('attempts both Douban and Bangumi once for a pure Chinese title without amplifying successful paths', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))

    const calls: string[] = []
    const transport = vi.fn<MovieTransport>(async (url) => {
      calls.push(url)
      if (url.includes('movie.douban.com'))
        return Response.json([])
      if (url.includes('m.douban.com'))
        return Response.json({ items: [] })
      if (url.includes('api.bgm.tv'))
        return Response.json({ data: [] })
      throw new Error(`unexpected transport url: ${url}`)
    })

    const engine = createScraperEngine({
      config: { getSnapshot: () => createSnapshot() },
      transports: { anonymous: transport, credential: transport, bounded: transport },
    })
    const fileName = '示例剧集.S01E01.mkv'
    const pending = engine.scrapeOne({
      input: { identity: identifyMedia({ filename: fileName }), fileName },
      policy: createPolicy({ enabledSources: ['Douban', 'Bangumi'] }),
      priority: 3,
      signal: new AbortController().signal,
    })
    for (let i = 0; i < 40; i += 1)
      await vi.advanceTimersByTimeAsync(100)
    const outcome = await pending
    expect(outcome.status).toBe('unmatched')
    expect(calls.filter(url => url.includes('movie.douban.com/j/subject_suggest'))).toHaveLength(1)
    expect(calls.filter(url => url.includes('api.bgm.tv'))).toHaveLength(1)

    engine.dispose()
  })

  it('does not let a single-source 403 cooldown block another season of the same show with a distinct dedupe key', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))

    const cache = createMemoryKeyValueCache({ now: () => Date.now() })
    const circuitBreaker = createSourceCircuitBreaker({ random: () => 0 })
    let imdbCalls = 0
    let doubanCalls = 0
    const transport = vi.fn<MovieTransport>(async (url) => {
      if (url.includes('douban.com')) {
        doubanCalls += 1
        return new Response('', { status: 403 })
      }
      if (url.includes('v3.sg.media-imdb.com')) {
        imdbCalls += 1
        if (imdbCalls === 1)
          return Response.json({ d: [] })
        return Response.json({
          d: [{ id: 'tt1000001', l: 'Show A', qid: 'tvSeries', y: 2024 }],
        })
      }
      throw new Error(`unexpected transport url: ${url}`)
    })

    const engine = createScraperEngine({
      config: { getSnapshot: () => createSnapshot() },
      transports: { anonymous: transport, credential: transport, bounded: transport },
      cache: { cache },
      circuitBreaker,
    })
    const policy = createPolicy({ enabledSources: ['Douban', 'IMDb'] })
    const scrape = (fileName: string) => engine.scrapeOne({
      input: { identity: identifyMedia({ filename: fileName }), fileName },
      policy,
      priority: 0,
      signal: new AbortController().signal,
    })

    const firstPending = scrape('Show A.S01E01.mkv')
    await vi.advanceTimersByTimeAsync(1_000)
    const first = await firstPending
    expect(first.status).toBe('failed')
    if (first.status === 'failed') {
      expect(first.failureReason).toBe('豆瓣触发风控冷却')
      expect(first.allSourcesCooldown).toBeUndefined()
      expect(first.retryAfterMs).toBeGreaterThan(0)
    }
    expect(doubanCalls).toBe(1)
    expect(imdbCalls).toBe(1)
    expect(circuitBreaker.getHealth('Douban').state).toBe('open')

    const secondPending = scrape('Show A.S02E01.mkv')
    await vi.advanceTimersByTimeAsync(1_000)
    const second = await secondPending
    expect(second.status).toBe('matched')
    if (second.status === 'matched') {
      expect(second.matchedSource).toBe('IMDb')
      expect(second.result.movie.title).toBe('Show A')
    }
    expect(imdbCalls).toBe(2)
    expect(doubanCalls).toBe(1)
    engine.dispose()
  })

  it('chains JavDB 403 into circuit cooldown with bounded half-open probes, never treats 403 as success, and recovers after cooldown', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))

    let javdbMode: '403' | 'ok' = '403'
    const calls: string[] = []
    const searchHtml = '<div class="movie-list"><div class="item"><a href="/v/demo123"></a></div></div>'
    const detailHtml = '<div class="container"><strong class="current-title">SSIS-001 测试影片</strong><nav class="panel movie-panel-info"><div class="panel-block"><strong>番號:</strong><span class="value">SSIS-001</span></div></nav></div>'
    const transport = vi.fn<MovieTransport>(async (url) => {
      calls.push(url)
      if (url.startsWith('https://javdb.com')) {
        if (javdbMode === '403')
          return new Response('', { status: 403 })
        return new Response(url.includes('/search') ? searchHtml : detailHtml, { status: 200 })
      }
      if (url.startsWith('https://www.javbus.com'))
        return new Response('', { status: 403 })
      throw new Error(`unexpected transport url: ${url}`)
    })

    const circuitBreaker = createSourceCircuitBreaker({ random: () => 0 })
    const engine = createScraperEngine({
      config: { getSnapshot: () => createSnapshot() },
      transports: { anonymous: transport, credential: transport, bounded: transport },
      circuitBreaker,
      parseHtml: nodeHtmlParser,
    })
    const policy = createPolicy({ enabledSources: ['JavDB', 'JavBus'] })
    const scrape = async (code: string, advanceMs = 0) => {
      const fileName = `${code}.mp4`
      const pending = engine.scrapeOne({
        input: { identity: identifyMedia({ filename: fileName }), fileName },
        policy,
        priority: 3,
        signal: new AbortController().signal,
      })
      await vi.advanceTimersByTimeAsync(advanceMs)
      return pending
    }

    const first = await scrape('SSIS-001', 100)
    expect(first.status).toBe('failed')
    if (first.status === 'failed') {
      expect(first.allSourcesCooldown).toBe(true)
      expect(first.matchedSource).toBe('JavDB')
      expect(first.failureReason).toBe('JavDB触发风控冷却')
      expect(first.retryAfterMs).toBeGreaterThan(50_000)
      expect(first.retryAfterMs).toBeLessThanOrEqual(60_000)
    }
    expect(calls).toHaveLength(2)
    expect(calls[0]).toContain('javdb.com')
    expect(calls[1]).toContain('javbus.com')
    expect(circuitBreaker.getHealth('JavDB')).toMatchObject({ state: 'open', health: 'cooldown' })
    expect(circuitBreaker.getHealth('JavBus')).toMatchObject({ state: 'open', health: 'cooldown' })

    const callsDuringCooldown = calls.length
    const duringCooldown = await scrape('SSIS-002')
    expect(calls.length).toBe(callsDuringCooldown)
    expect(duringCooldown.status).toBe('failed')
    if (duringCooldown.status === 'failed') {
      expect(duringCooldown.allSourcesCooldown).toBe(true)
      expect(duringCooldown.failureReason).toBe('JavDB触发风控冷却')
      expect(duringCooldown.retryAfterMs).toBeGreaterThan(0)
    }

    const firstCooldownEnd = circuitBreaker.getCooldownUntil('JavDB')!
    await vi.advanceTimersByTimeAsync(firstCooldownEnd - Date.now() + 1)
    const javdbBeforeProbe = calls.filter(url => url.includes('javdb.com')).length
    const javbusBeforeProbe = calls.filter(url => url.includes('javbus.com')).length
    const probe = await scrape('SSIS-001', 200)
    expect(probe.status).toBe('failed')
    if (probe.status === 'failed') {
      expect(probe.allSourcesCooldown).toBe(true)
      expect(probe.failureReason).toBe('JavDB触发风控冷却')
      expect(probe.retryAfterMs).toBeGreaterThan(100_000)
      expect(probe.retryAfterMs).toBeLessThanOrEqual(120_000)
    }
    expect(calls.filter(url => url.includes('javdb.com')).length).toBe(javdbBeforeProbe + 1)
    expect(calls.filter(url => url.includes('javbus.com')).length).toBe(javbusBeforeProbe)
    expect(circuitBreaker.getHealth('JavDB').state).toBe('open')

    const callsBeforeSecondCooldown = calls.length
    const duringSecondCooldown = await scrape('SSIS-003')
    expect(calls.length).toBe(callsBeforeSecondCooldown)
    expect(duringSecondCooldown.status).toBe('failed')
    if (duringSecondCooldown.status === 'failed')
      expect(duringSecondCooldown.allSourcesCooldown).toBe(true)

    const secondCooldownEnd = circuitBreaker.getCooldownUntil('JavDB')!
    await vi.advanceTimersByTimeAsync(secondCooldownEnd - Date.now() + 1)
    javdbMode = 'ok'
    const callsBeforeRecovery = calls.length
    const recovered = await scrape('SSIS-001', 200)
    expect(recovered.status).toBe('matched')
    if (recovered.status === 'matched') {
      expect(recovered.matchedSource).toBe('JavDB')
      expect(recovered.result.movie.title).toContain('测试影片')
    }
    expect(calls.length).toBe(callsBeforeRecovery + 2)
    expect(calls.slice(callsBeforeRecovery).every(url => url.includes('javdb.com'))).toBe(true)
    expect(circuitBreaker.getHealth('JavDB').state).toBe('closed')
    engine.dispose()
  })

  it('enforces hard deadline with truthful elapsedMs and timeout reason for hung sources', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))

    const transport = vi.fn<MovieTransport>(async (_url, init) => await new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal
      if (!signal) {
        reject(new Error('missing abort signal'))
        return
      }
      if (signal.aborted) {
        reject(signal.reason)
        return
      }
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    }))
    const engine = createScraperEngine({
      config: { getSnapshot: () => createSnapshot() },
      transports: { anonymous: transport, credential: transport, bounded: transport },
    })
    const policy = createPolicy({ enabledSources: ['Bangumi'], hardDeadlineMs: 2_000 })
    const fileName = '[ANi] Test Show A - 01 [1080P].mp4'
    const pending = engine.scrapeOne({
      input: { identity: identifyMedia({ filename: fileName }), fileName },
      policy,
      priority: 3,
      signal: new AbortController().signal,
    })
    await vi.advanceTimersByTimeAsync(2_000)
    const failed = await pending
    expect(failed.status).toBe('failed')
    if (failed.status === 'failed') {
      expect(failed.failureReason).toBe('超时 2s')
      expect(failed.elapsedMs).toBeGreaterThanOrEqual(1_999)
      expect(failed.elapsedMs).toBeLessThanOrEqual(2_050)
    }
    engine.dispose()
  })

  it('reports shared in-flight elapsedMs truthfully to both leader and later deduped subscriber', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))

    let resolveNetwork!: (response: Response) => void
    const transport = vi.fn<MovieTransport>(() => new Promise<Response>((resolve) => {
      resolveNetwork = resolve
    }))
    const engine = createScraperEngine({
      config: { getSnapshot: () => createSnapshot() },
      transports: { anonymous: transport, credential: transport, bounded: transport },
    })
    const policy = createPolicy({ enabledSources: ['Bangumi'] })
    const makeRequest = (episode: number) => {
      const fileName = `[ANi] 葬送的芙莉莲 - 0${episode} [1080P].mp4`
      return {
        input: { identity: identifyMedia({ filename: fileName }), fileName },
        policy,
        priority: 2 as const,
        signal: new AbortController().signal,
      }
    }

    const reqA = engine.scrapeOne(makeRequest(1))
    await vi.advanceTimersByTimeAsync(0)
    expect(transport).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1_000)
    const reqB = engine.scrapeOne(makeRequest(2))
    await vi.advanceTimersByTimeAsync(0)
    expect(transport).toHaveBeenCalledOnce()

    resolveNetwork(Response.json({
      data: [{
        id: 400602,
        type: 2,
        name: '葬送のフリーレン',
        name_cn: '葬送的芙莉莲',
        date: '2023-09-29',
      }],
    }))
    const [resA, resB] = await Promise.all([reqA, reqB])
    expect(resA.status).toBe('matched')
    expect(resB.status).toBe('matched')
    expect(resA.elapsedMs).toBeGreaterThanOrEqual(1_000)
    expect(resB.elapsedMs).toBeGreaterThanOrEqual(1_000)
    expect(Math.abs(resA.elapsedMs - resB.elapsedMs)).toBeLessThanOrEqual(50)
    engine.dispose()
  })

  it('leaves generic filename unmatched when IMDb only returns a top-ranked unrelated film, while keeping exact title match', async () => {
    const transport = vi.fn<MovieTransport>(async (url) => {
      if (url.includes(encodeURIComponent('Sometimes I Want to Be a Porn Star'))) {
        return Response.json({
          d: [{
            id: 'tt6072380',
            l: 'Sometimes I Want to Be a Porn Star',
            qid: 'movie',
            y: 2015,
          }],
        })
      }
      return Response.json({
        d: [{
          id: 'tt0082085',
          l: 'Blow Out',
          qid: 'movie',
          y: 1981,
        }],
      })
    })

    const engine = createScraperEngine({
      config: { getSnapshot: () => createSnapshot() },
      transports: { anonymous: transport, credential: transport, bounded: transport },
    })
    const policy = createPolicy({ enabledSources: ['IMDb'] })

    const genericName = '剪辑.mp4'
    const generic = await engine.scrapeOne({
      input: { identity: identifyMedia({ filename: genericName }), fileName: genericName },
      policy,
      priority: 0,
      signal: new AbortController().signal,
    })
    expect(generic.status).toBe('unmatched')

    const exactName = 'Sometimes.I.Want.to.Be.a.Porn.Star.mp4'
    const exact = await engine.scrapeOne({
      input: { identity: identifyMedia({ filename: exactName }), fileName: exactName },
      policy,
      priority: 0,
      signal: new AbortController().signal,
    })
    expect(exact.status).toBe('matched')
    if (exact.status === 'matched') {
      expect(exact.matchedSource).toBe('IMDb')
      expect(exact.result.movie).toMatchObject({
        kind: 'movie',
        title: 'Sometimes I Want to Be a Porn Star',
        year: '2015',
      })
    }
    engine.dispose()
  })

  it.each([
    { title: 'Trailer', releaseYear: undefined, expected: 'unmatched' },
    { title: 'Trailer', releaseYear: 2020, expected: 'matched' },
    { title: 'Copper Harbor', releaseYear: undefined, expected: 'matched' },
  ])('checks the requested year when the exact title $title lacks identifying information (source year: $releaseYear)', async ({ title, releaseYear, expected }) => {
    const transport: MovieTransport = async () => Response.json({
      data: { popularTitles: { edges: [{
        node: { objectType: 'MOVIE', content: {
          title,
          originalReleaseYear: releaseYear,
          externalIds: { imdbId: 'tt9000231' },
        } },
      }] } },
    })
    const engine = createScraperEngine({
      config: { getSnapshot: () => createSnapshot() },
      transports: { anonymous: transport, credential: transport, bounded: transport },
    })
    const fileName = `${title}.2020.mkv`

    try {
      const outcome = await engine.scrapeOne({
        input: { identity: identifyMedia({ filename: fileName }), fileName },
        policy: createPolicy({ enabledSources: ['JustWatch'] }),
        priority: 0,
        signal: new AbortController().signal,
      })
      expect(outcome.status).toBe(expected)
    }
    finally {
      engine.dispose()
    }
  })

  it('applies parent directory year/season context when the caller only passes parentDirNames with a stale identity', async () => {
    const requested: string[] = []
    const transport = vi.fn<MovieTransport>(async (url) => {
      requested.push(url)
      if (url.includes('subject_suggest')) {
        return Response.json([
          { id: '1', title: '星港纪事 第五季', sub_title: 'Better Call Saul', year: '1988', type: 'movie', episode: '' },
          { id: '2', title: '星港纪事 第五季', sub_title: 'Better Call Saul', year: '2015', type: 'movie', episode: '' },
        ])
      }
      if (url.includes('/photos'))
        return Response.json({ photos: [] })
      if (url.includes('/tv/2')) {
        return Response.json({
          id: '2',
          title: '星港纪事 第五季',
          original_title: 'Better Call Saul',
          year: '2015',
          type: 'tv',
          episodes_count: 10,
          pic: { large: 'https://img3.doubanio.com/view/photo/s_ratio_poster/public/p2250000002.jpg' },
        })
      }
      return Response.json({ id: '1', title: '星港纪事 第五季', year: '1988', type: 'tv' })
    })

    const engine = createScraperEngine({
      config: { getSnapshot: () => createSnapshot() },
      transports: { anonymous: transport, credential: transport, bounded: transport },
    })
    const fileName = '星港纪事 - S05E01 - 1080p.mkv'
    const outcome = await engine.scrapeOne({
      input: {
        identity: identifyMedia({ filename: fileName }),
        fileName,
        parentDirNames: ['Season 5', '星港纪事 (2015)'],
      },
      policy: createPolicy({ enabledSources: ['Douban'] }),
      priority: 0,
      signal: new AbortController().signal,
    })
    expect(outcome.status).toBe('matched')
    expect(requested.some(url => url.includes('/tv/2'))).toBe(true)
    if (outcome.status === 'matched')
      expect(outcome.result.movie.title).toBe('星港纪事 第五季')
    engine.dispose()
  })
})

it('prioritizes NFO and can match from the local catalog with all online sources disabled', async () => {
  const transport = vi.fn<MovieTransport>()
  const lookupOffline = vi.fn(async (): Promise<MovieSourceResult> => ({
    movie: { title: 'Offline' },
    provider: { id: 'R18.dev', name: 'R18.dev' },
    sources: ['R18.dev'],
  }))
  const engine = createScraperEngine({
    config: { getSnapshot: () => createSnapshot() },
    transports: { anonymous: transport, credential: transport, bounded: transport },
    lookupOffline,
  })
  try {
    const fileName = 'ABC-123.mkv'
    const request = {
      input: { fileName, identity: identifyMedia({ filename: fileName }), loadLocalNfo: async () => ({ title: 'NFO' }) },
      signal: new AbortController().signal,
      priority: 0 as const,
      policy: createPolicy({ nfoEnabled: true, enabledSources: [] }),
    }
    expect(await engine.scrapeOne(request)).toMatchObject({ matchedSource: 'NFO' })
    expect(lookupOffline).not.toHaveBeenCalled()
    request.policy.nfoEnabled = false
    expect(await engine.scrapeOne(request)).toMatchObject({ matchedSource: 'R18.dev' })
    expect(transport).not.toHaveBeenCalled()
  }
  finally {
    engine.dispose()
  }
})
