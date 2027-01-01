import type { MovieSourceResult, MovieTransport } from '../model/types.ts'
import type { ConfiguredMovieSource, MovieSourceConfigSnapshot } from './config.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryKeyValueCache } from '../cache/memory.ts'
import { ScraperError } from '../model/errors.ts'
import {
  DEFAULT_JAV_ORIGINS,
  DEFAULT_STASHDB_ENDPOINT,
  JAVDB_IMAGE_ORIGINS,
  STASHDB_CDN_ORIGIN,
  THE_PORN_DB_API_ORIGIN,
  THE_PORN_DB_IMAGE_ORIGINS,
  TMDB_API_ORIGIN,
  TMDB_IMAGE_ORIGIN,
} from '../registry/index.ts'
import {
  createFileOshashController,
  createMovieScraperService,
  createMovieSourceClient,
  createPauseableClock,
  DEFAULT_STASHDB_CONFIG,
  DEFAULT_THEPORNDB_CONFIG,
  formatMovieFailure,
  formatMovieFailureReason,
  isSupportedHttpsOrigin,
  MovieLookupError,
  normalizeAuthorizedSources,
  normalizeJavOriginsConfig,
  normalizeStashDBConfig,
  normalizeThePornDBConfig,
  parseRetryAfter,
  resolveConfiguredSources,
  retainAllowedMovieSnapshot,
  selectPrimaryMovieSource,
} from './index.ts'

function createSnapshot(overrides: Partial<MovieSourceConfigSnapshot> = {}): MovieSourceConfigSnapshot {
  return {
    javOrigins: DEFAULT_JAV_ORIGINS,
    stashDB: DEFAULT_STASHDB_CONFIG,
    thePornDB: DEFAULT_THEPORNDB_CONFIG,
    ...overrides,
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('配置归一化与可用来源计算', () => {
  it('正确归一化 JavOrigins、StashDB 和 ThePornDB 配置并拒绝非法地址', () => {
    expect(normalizeJavOriginsConfig(null)).toEqual(DEFAULT_JAV_ORIGINS)
    expect(normalizeJavOriginsConfig({
      JavDB: ' https://db.example.test/ ',
      JavBus: 'http://bus.example.test:8080',
    })).toEqual({
      JavDB: 'https://db.example.test',
      JavBus: 'http://bus.example.test:8080',
    })
    expect(normalizeJavOriginsConfig({
      JavDB: 'https://db.example.test/path',
      JavBus: 'ftp://bus.example.test',
    })).toEqual(DEFAULT_JAV_ORIGINS)

    expect(normalizeStashDBConfig({ endpoint: ' https://stash.example.test/graphql ', apiKey: ' key-1 ' })).toEqual({
      endpoint: 'https://stash.example.test/graphql',
      apiKey: 'key-1',
    })
    expect(normalizeStashDBConfig({ endpoint: 'https://user:pass@stash.example.test/graphql', apiKey: 'key' })).toEqual(DEFAULT_STASHDB_CONFIG)
    expect(normalizeStashDBConfig({ endpoint: '/graphql', apiKey: 'key' })).toEqual(DEFAULT_STASHDB_CONFIG)

    expect(normalizeThePornDBConfig('  tpdb-key  ')).toEqual({ apiKey: 'tpdb-key' })
    expect(normalizeThePornDBConfig({ apiKey: '  tpdb-obj  ' })).toEqual({ apiKey: 'tpdb-obj' })
    expect(normalizeThePornDBConfig('   ')).toEqual(DEFAULT_THEPORNDB_CONFIG)
  })

  it('基于注册表解析已配置来源与图床白名单，并按 HTTPS 与精确匹配裁剪授权列表', () => {
    expect(isSupportedHttpsOrigin('https://db.example.test')).toBe(true)
    expect(isSupportedHttpsOrigin('http://db.example.test')).toBe(false)
    expect(isSupportedHttpsOrigin('https://db.example.test/path')).toBe(false)

    const sources = resolveConfiguredSources(createSnapshot({
      javOrigins: { JavDB: 'https://db.example.test', JavBus: 'http://bus.example.test' },
      stashDB: { endpoint: DEFAULT_STASHDB_ENDPOINT, apiKey: 'stash-key' },
      thePornDB: { apiKey: 'tpdb-key' },
      tmdb: { configId: 'tmdb-1', getToken: () => 'tmdb-token' },
      sourceConfigIds: { JavDB: 'cfg-db' },
    }))

    expect(sources.map(item => item.id)).toEqual([
      'JavDB',
      'JavBus',
      'AVBase',
      'LibreDMM',
      'Douban',
      'JustWatch',
      'Cinemeta',
      'IMDb',
      'TVmaze',
      'Bangumi',
      'AniList',
      'TMDB',
      'StashDB',
      'ThePornDB',
    ])
    expect(sources.find(item => item.id === 'JavDB')).toEqual({
      id: 'JavDB',
      origin: 'https://db.example.test',
      allowedImageOrigins: ['https://db.example.test', ...JAVDB_IMAGE_ORIGINS],
      configId: 'cfg-db',
    })
    expect(sources.find(item => item.id === 'Cinemeta')).toEqual({
      id: 'Cinemeta',
      origin: 'https://v3-cinemeta.strem.io',
      allowedImageOrigins: ['https://live.metahub.space'],
    })
    expect(sources.find(item => item.id === 'StashDB')).toEqual({
      id: 'StashDB',
      origin: 'https://stashdb.org',
      allowedImageOrigins: ['https://stashdb.org', STASHDB_CDN_ORIGIN],
    })
    expect(sources.find(item => item.id === 'ThePornDB')).toEqual({
      id: 'ThePornDB',
      origin: THE_PORN_DB_API_ORIGIN,
      allowedImageOrigins: [...THE_PORN_DB_IMAGE_ORIGINS],
    })
    expect(sources.find(item => item.id === 'TMDB')).toEqual({
      id: 'TMDB',
      origin: TMDB_API_ORIGIN,
      allowedImageOrigins: [TMDB_IMAGE_ORIGIN],
      configId: 'tmdb-1',
    })

    const javBus = sources.find(item => item.id === 'JavBus')!
    const javDB = sources.find(item => item.id === 'JavDB')!
    const tmdb = sources.find(item => item.id === 'TMDB')!
    const normalized = normalizeAuthorizedSources(
      sources,
      [javBus, javDB, tmdb],
      ['TMDB', 'JavDB'],
      true,
    )
    expect(normalized.order.slice(0, 3)).toEqual(['TMDB', 'JavDB', 'JavBus'])
    expect(normalized.preferences.nfo).toBe(true)
    expect(normalized.preferences.online).toBe(true)
    expect(normalized.preferences.sources.map(item => item.id)).toEqual(['TMDB', 'JavDB'])
  })
})

describe('单一 Provider 工厂', () => {
  it('支持装配全部 5 个外部影片源并可按需挂载缓存中间件', async () => {
    const transport = vi.fn<MovieTransport>(async () => new Response('<html></html>', { status: 404 }))
    const cache = createMemoryKeyValueCache({ maxEntries: 16 })

    const javBus = createMovieSourceClient('JavBus', { baseUrl: 'https://bus.example.test' }, transport, { cache })
    const javDB = createMovieSourceClient('JavDB', { baseUrl: 'https://db.example.test' }, transport, { cache })
    const stashDB = createMovieSourceClient('StashDB', { endpoint: DEFAULT_STASHDB_ENDPOINT, apiKey: 'k' }, transport, { cache })
    const thePornDB = createMovieSourceClient('ThePornDB', { apiKey: 'k' }, transport, { cache })
    const tmdb = createMovieSourceClient('TMDB', { getToken: () => 't' }, transport, { cache })

    expect([javBus.id, javDB.id, stashDB.id, thePornDB.id, tmdb.id]).toEqual([
      'JavBus',
      'JavDB',
      'StashDB',
      'ThePornDB',
      'TMDB',
    ])
    expect(typeof javBus.getCached).toBe('function')
    expect(typeof javDB.getCached).toBe('function')
    expect(typeof stashDB.getCached).toBe('function')
    expect(typeof thePornDB.getCached).toBe('function')
    expect(typeof tmdb.getCached).toBe('function')
  })
})

describe('暂停感知时钟与错误脱敏 / 撤权裁剪', () => {
  it('暂停时冻结超时倒计时并在恢复后继续执行', async () => {
    vi.useFakeTimers()
    const clock = createPauseableClock()
    const controller = new AbortController()
    const deadline = clock.now() + 1000

    clock.pause(true)
    let started = false
    const pending = clock.within(deadline, controller.signal, async () => {
      started = true
      return 'ok'
    })

    await vi.advanceTimersByTimeAsync(5000)
    expect(started).toBe(false)
    expect(clock.isPaused()).toBe(true)

    clock.pause(false)
    await expect(pending).resolves.toBe('ok')
    expect(started).toBe(true)
  })

  it('超时后抛出脱敏的 MovieLookupError', async () => {
    vi.useFakeTimers()
    const clock = createPauseableClock()
    const controller = new AbortController()
    const pending = clock.within(clock.now() + 500, controller.signal, active =>
      new Promise<string>((_, reject) => active.addEventListener('abort', () => reject(active.reason))))
    const assertion = expect(pending).rejects.toMatchObject({ status: 'unavailable', reason: '请求超时' })
    await vi.advanceTimersByTimeAsync(500)
    await assertion
  })

  it('错误脱敏不泄露 URL/密钥并支持 Retry-After 解析与阶段文案拼装', () => {
    expect(parseRetryAfter('5', 1000)).toBe(6000)
    expect(parseRetryAfter('invalid', 1000, 30_000)).toBe(31_000)
    expect(formatMovieFailureReason({ status: 429 })).toBe('请求过于频繁（HTTP 429）')
    expect(formatMovieFailureReason({ status: 403 })).toBe('访问被拒绝（HTTP 403），请检查对应来源的访问权限')
    expect(formatMovieFailureReason(new Error('https://secret.example.test/?token=abc'))).not.toContain('secret')

    const formatted = formatMovieFailure('StashDB', new ScraperError('ambiguous', '重复匹配'))
    expect(formatted.error).toBeInstanceOf(MovieLookupError)
    expect(formatted.error.status).toBe('ambiguous')
    expect(formatted.detail).toBe('StashDB · 无法确认唯一匹配的影片编号')
  })

  it('撤权快照裁剪保留仍许可来源与截帧并移除被撤权来源和演员列表', () => {
    const kept = retainAllowedMovieSnapshot({
      meta: {
        status: 'ready',
        movie: { title: '海风', actors: [{ name: '演员甲' }] },
        source: 'NFO · JavDB',
        sources: ['NFO', 'JavDB'],
      },
      poster: 'blob:poster',
      posterId: 'JavDB:p1',
      items: [
        { id: 'JavDB:s1', url: 'blob:1' },
        { id: 'JavBus:s2', url: 'blob:2' },
        { id: 'frame:20', url: 'blob:f', time: 20 },
      ],
    }, {
      nfo: true,
      sources: [{ id: 'JavDB', origin: 'https://javdb.com', allowedImageOrigins: ['https://javdb.com'] }],
    })

    expect(kept).toEqual({
      meta: {
        status: 'ready',
        movie: { title: '海风', actors: undefined },
        source: 'NFO · JavDB',
        sources: ['NFO', 'JavDB'],
        stills: [],
      },
      poster: 'blob:poster',
      posterId: 'JavDB:p1',
      items: [
        { id: 'JavDB:s1', url: 'blob:1' },
        { id: 'frame:20', url: 'blob:f', time: 20 },
      ],
    })

    const dropped = retainAllowedMovieSnapshot({
      meta: {
        status: 'ready',
        movie: { title: '海风' },
        source: 'JavBus',
        sources: ['JavBus'],
      },
      poster: 'blob:poster',
      posterId: 'JavBus:p1',
      items: [{ id: 'JavBus:s1', url: 'blob:1' }],
    }, {
      nfo: false,
      sources: [],
    })
    expect(dropped).toBeUndefined()
  })
})

describe('createMovieScraperService 统一服务门面', () => {
  it('planSingleLookup 按配置排序生成计划、支持主源选择策略与 OSHASH 共享/1s 预热超时', async () => {
    vi.useFakeTimers()
    const computeOshash = vi.fn(async () => '0000000000001234')
    const stashByCode = vi.fn<() => Promise<MovieSourceResult | undefined>>(async () => undefined)
    const stashByOshash = vi.fn<() => Promise<MovieSourceResult | undefined>>(async () => ({
      movie: { title: '指纹命中' },
      provider: { id: 'StashDB', name: 'StashDB' },
      sources: ['StashDB'],
    }))
    const javDBGetInfo = vi.fn<() => Promise<MovieSourceResult | undefined>>(async () => ({
      movie: { title: 'JavDB 命中' },
      provider: { id: 'JavDB', name: 'JavDB', detailUrl: 'https://javdb.com/v/abc' },
      sources: ['JavDB'],
    }))
    const getReviews = vi.fn(async () => ({ comments: [], hasMore: false }))
    const noopTransport: MovieTransport = async () => new Response(null, { status: 404 })

    const service = createMovieScraperService({
      config: {
        getSnapshot: () => createSnapshot({
          stashDB: { endpoint: DEFAULT_STASHDB_ENDPOINT, apiKey: 'stash-key' },
          tmdb: { configId: 'tmdb-1', getToken: () => 'tmdb-token' },
          sourceOrder: ['StashDB', 'TMDB', 'JavDB', 'JavBus'],
        }),
      },
      transports: { anonymous: noopTransport, credential: noopTransport, bounded: noopTransport },
      oshash: { compute: computeOshash },
      createClient: ((id: string) => {
        if (id === 'JavDB') {
          return {
            id: 'JavDB',
            baseUrl: 'https://javdb.com',
            getInfo: javDBGetInfo,
            getSearchUrl: (code: string) => `https://javdb.com/search?q=${code}`,
            getMovieId: () => 'abc',
            getReviews,
            confirmMissingAvatar: async () => false,
          }
        }
        if (id === 'JavBus') {
          return { id: 'JavBus', baseUrl: 'https://www.javbus.com', getInfo: async () => undefined }
        }
        if (id === 'StashDB') {
          return { id: 'StashDB', baseUrl: 'https://stashdb.org', findMovieByCode: stashByCode, findMovieByOshash: stashByOshash }
        }
        return { id: 'TMDB', baseUrl: 'https://www.themoviedb.org', findMovie: async () => undefined }
      }) as never,
    })

    const plan = service.planSingleLookup({
      fileKey: 'file-1',
      size: 200000,
      filename: 'ABC-123 [tmdb-42].mp4',
      duration: 120,
    })

    expect(plan.sources.map(item => [item.id, item.lazy])).toEqual([
      ['StashDB', true],
      ['TMDB', true],
      ['JavDB', false],
      ['JavBus', false],
      ['AVBase', true],
    ])
    expect(plan.selectPrimarySource({})).toBe('TMDB')
    expect(selectPrimaryMovieSource({
      sources: [
        { id: 'StashDB', lazy: true },
        { id: 'TMDB', lazy: true, failed: true },
        { id: 'JavDB', lazy: false },
      ],
    })).toBe('JavDB')
    expect(plan.selectPrimarySource({ hasNfo: true })).toBe('NFO')

    const dbEntry = plan.sources.find(item => item.id === 'JavDB')!
    const dbResult = await dbEntry.load(new AbortController().signal)
    expect(dbResult?.movie.title).toBe('JavDB 命中')
    const loadComments = dbEntry.getCommentLoader?.(dbResult!)
    expect(loadComments).toBeDefined()
    await loadComments!(1, new AbortController().signal)
    expect(getReviews).toHaveBeenCalledWith('abc', 1, expect.any(AbortSignal))

    const stashEntry = plan.sources.find(item => item.id === 'StashDB')!
    const stashResult = await stashEntry.load(new AbortController().signal)
    expect(stashByCode).toHaveBeenCalledWith('ABC-123', expect.any(AbortSignal), 120)
    expect(computeOshash).toHaveBeenCalledOnce()
    expect(stashByOshash).toHaveBeenCalledWith('0000000000001234', expect.any(AbortSignal))
    expect(stashResult?.movie.title).toBe('指纹命中')

    const slowCompute = vi.fn(async () => '1111111111111111')
    const oshashCtrl = createFileOshashController({ fileKey: 'file-2', size: 200000 }, { compute: slowCompute })
    let resolveReady!: () => void
    const ready = new Promise<void>((resolve) => {
      resolveReady = resolve
    })
    const prep = oshashCtrl.prepare(ready, () => true, 1000)
    await vi.advanceTimersByTimeAsync(1000)
    await prep
    resolveReady()
    await vi.advanceTimersByTimeAsync(0)
    expect(slowCompute).not.toHaveBeenCalled()
  })

  it('lookupFallback 先查全部缓存再按排序回退线上源并支持取消', async () => {
    const order: string[] = []
    const dbCache = vi.fn(async () => {
      order.push('db:cache')
      return undefined
    })
    const busCache = vi.fn(async () => {
      order.push('bus:cache')
      return undefined
    })
    const dbLookup = vi.fn(async () => {
      order.push('db:net')
      throw new ScraperError('not_found', '未找到')
    })
    const busLookup = vi.fn(async () => {
      order.push('bus:net')
      return {
        movie: { title: '回退命中' },
        provider: { id: 'JavBus' as const, name: 'JavBus' },
        sources: ['JavBus'],
      }
    })
    const noopTransport: MovieTransport = async () => new Response(null, { status: 404 })

    const service = createMovieScraperService({
      config: {
        getSnapshot: () => createSnapshot(),
        getSourceOrder: async () => ['JavDB', 'JavBus'],
      },
      transports: { anonymous: noopTransport, credential: noopTransport, bounded: noopTransport },
      createClient: ((id: string) => (id === 'JavDB'
        ? { id: 'JavDB', baseUrl: 'https://javdb.com', getCached: dbCache, lookup: dbLookup }
        : { id: 'JavBus', baseUrl: 'https://www.javbus.com', getCached: busCache, lookup: busLookup })) as never,
    })

    const hit = await service.lookupFallback({ avNumber: 'ABC-123' })
    expect(hit?.movie.title).toBe('回退命中')
    expect(order).toEqual(['db:cache', 'bus:cache', 'db:net', 'bus:net'])

    const cancelled = await service.lookupFallback({ avNumber: 'ABC-123', isCancelled: () => true })
    expect(cancelled).toBeUndefined()
  })

  it('createBatchSession 支持去重、JavBus 302 冷却切源、429 冷却、坏图重试与撤权清空内存缓存', async () => {
    vi.useFakeTimers()
    const javBusSource: ConfiguredMovieSource = {
      id: 'JavBus',
      origin: 'https://bus.example.test',
      allowedImageOrigins: ['https://bus.example.test'],
    }
    const javDBSource: ConfiguredMovieSource = {
      id: 'JavDB',
      origin: 'https://db.example.test',
      allowedImageOrigins: ['https://img.example.test'],
    }
    const stashSource: ConfiguredMovieSource = {
      id: 'StashDB',
      origin: 'https://stash.example.test',
      allowedImageOrigins: ['https://stash.example.test'],
    }

    const htmlCalls: string[] = []
    const htmlTransport: MovieTransport = async (url) => {
      htmlCalls.push(url)
      if (url.startsWith('https://bus.example.test')) {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://bus.example.test/doc/driver-verify' },
        })
      }
      if (url.includes('/search?')) {
        return new Response('<div class="movie-list"><div class="item"><a href="/v/demo"><span class="uid">ABC-123</span></a></div></div>')
      }
      return new Response(`
        <div class="panel-block"><strong>番号:</strong><span class="value">ABC-123</span></div>
        <strong class="current-title">站点标题</strong>
        <div class="preview-images"><a class="tile-item" href="https://img.example.test/s1.jpg"></a></div>
      `)
    }

    let stashAttempts = 0
    const apiTransport: MovieTransport = async () => {
      stashAttempts++
      if (stashAttempts === 1) {
        return new Response('', { status: 429, headers: { 'retry-after': '5' } })
      }
      return Response.json({
        data: {
          queryScenes: {
            scenes: [{
              id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
              deleted: false,
              code: 'ABC-123',
              title: 'StashDB 备选标题',
              images: [{ url: 'https://stash.example.test/scene.jpg' }],
            }],
          },
          byTitle: { scenes: [] },
        },
      })
    }

    const permissionController = new AbortController()
    const service = createMovieScraperService({
      config: {
        getSnapshot: () => createSnapshot({
          stashDB: { endpoint: 'https://stash.example.test/graphql', apiKey: 'stash-key' },
        }),
      },
      transports: {
        anonymous: htmlTransport,
        credential: apiTransport,
        bounded: apiTransport,
      },
    })

    const session = service.createBatchSession({
      permission: {
        uid: '101',
        revision: 1,
        signal: permissionController.signal,
        preferences: { nfo: false, online: true, sources: [javBusSource, javDBSource, stashSource] },
      },
      loadLocal: async () => ({ stills: [], portraits: [] }),
      createOnlineArtworkHandle: (source, role, id, url, actor) => ({
        id: `${source.id}:${id}`,
        role,
        actor,
        source: source.id,
        online: true,
        url,
      }),
      createApiTransport: (_source, _ctx, onFailure) => async (url, init) => {
        const res = await apiTransport(url, init)
        if (res.status === 429) {
          const err = new MovieLookupError('unavailable', {
            retryAt: parseRetryAfter(res.headers.get('retry-after')),
            reason: '请求过于频繁（HTTP 429）',
          })
          onFailure(err)
          throw err
        }
        return res
      },
    })

    const item = { key: 'row-1', filename: 'ABC-123.mp4', duration: 120 }
    const ctx = { signal: new AbortController().signal }

    const first = await session.resolve(item, ctx)
    expect(first.confirmed).toBe(true)
    expect(first.payload.result?.sources).toEqual(['JavDB'])
    expect(first.payload.stills).toHaveLength(1)

    const countBefore = htmlCalls.length
    const second = await session.resolve(item, ctx)
    expect(second.payload.result?.movie.title).toBe('站点标题')
    expect(htmlCalls.length).toBe(countBefore)

    const bad = new Set([first.payload.stills[0]!.id])
    const rateLimited = await session.resolve(item, ctx, { bad })
    expect(rateLimited.confirmed).toBe(false)
    expect(rateLimited.detail).toContain('StashDB')
    expect(rateLimited.detail).toContain('429')
    expect(stashAttempts).toBe(1)

    await session.resolve(item, ctx, { bad, retry: true })
    expect(stashAttempts).toBe(1)

    await vi.advanceTimersByTimeAsync(5000)
    const recovered = await session.resolve(item, ctx, { bad, retry: true })
    expect(recovered.confirmed).toBe(true)
    expect(recovered.payload.result?.sources).toEqual(['StashDB'])
    expect(recovered.payload.stills[0]?.id).toBe('StashDB:https://stash.example.test/scene.jpg')

    permissionController.abort()
    await expect(session.resolve(item, ctx)).rejects.toThrow()
  })

  it('testConnection 统一探测全部 5 个数据源并拒绝无效草稿', async () => {
    const anonymous = vi.fn<MovieTransport>(async (url) => {
      if (url.startsWith('https://db.example.test'))
        return new Response('<div class="movie-list"><div class="item"><a href="/v/1">1</a></div></div>')
      return new Response('<a class="movie-box" href="/1">1</a>')
    })
    const credential = vi.fn<MovieTransport>(async (url) => {
      if (url.includes('/graphql'))
        return Response.json({ data: { me: { id: 'u1' } } })
      return Response.json({ data: { id: 1 } })
    })
    const bounded = vi.fn<MovieTransport>(async () => Response.json({ success: true }))

    const service = createMovieScraperService({
      config: { getSnapshot: () => createSnapshot() },
      transports: { anonymous, credential, bounded },
    })

    const signal = new AbortController().signal
    expect(await service.testConnection('JavDB', { origin: 'https://db.example.test' }, signal)).toBe('connected')
    expect(await service.testConnection('JavDB', { origin: 'invalid-url' }, signal)).toBe('invalid')
    expect(await service.testConnection('JavBus', { origin: 'https://bus.example.test' }, signal)).toBe('connected')
    expect(await service.testConnection('StashDB', { endpoint: DEFAULT_STASHDB_ENDPOINT, apiKey: 'k' }, signal)).toBe('connected')
    expect(await service.testConnection('StashDB', { endpoint: '/bad', apiKey: 'k' }, signal)).toBe('invalid')
    expect(await service.testConnection('ThePornDB', { apiKey: 'k' }, signal)).toBe('connected')
    expect(await service.testConnection('ThePornDB', { apiKey: ' ' }, signal)).toBe('invalid')
    expect(await service.testConnection('TMDB', { token: 't' }, signal)).toBe('connected')
    expect(await service.testConnection('TMDB', { token: '' }, signal)).toBe('invalid')
  })

  it('planSingleLookup 按四分类独立顺序与启用开关接入 6 个免 Key 源，并透传豆瓣 Referer；testConnection 真实探测 6 源', async () => {
    const anonymous = vi.fn<MovieTransport>(async (url) => {
      if (url.includes('subject_suggest'))
        return Response.json([{ id: '1889243', title: '星际穿越' }])
      if (url.includes('justwatch.com'))
        return Response.json({ data: { __typename: 'Query' } })
      if (url.includes('api.bgm.tv'))
        return Response.json({ data: [{ id: 1 }] })
      if (url.includes('media-imdb.com'))
        return Response.json({ d: [{ id: 'tt0816692' }] })
      if (url.includes('tvmaze.com'))
        return Response.json([{ show: { id: 169 } }])
      if (url.includes('anilist.co'))
        return Response.json({ data: { __typename: 'Query' } })
      return new Response('not found', { status: 404 })
    })
    const service = createMovieScraperService({
      config: { getSnapshot: () => createSnapshot() },
      transports: { anonymous, credential: anonymous, bounded: anonymous },
    })

    const animePlan = service.planSingleLookup(
      { filename: '[ANi] 葬送的芙莉莲 - 01 [1080P].mp4' },
      { enabledSources: ['Bangumi', 'AniList', 'Douban', 'JustWatch', 'IMDb'] },
    )
    expect(animePlan.sources.map(s => s.id)).toEqual(['Bangumi', 'AniList', 'Douban', 'JustWatch', 'IMDb'])
    expect(animePlan.sources.find(s => s.id === 'Douban')?.imageReferer).toBe('https://m.douban.com/')

    const signal = new AbortController().signal
    for (const id of ['Douban', 'JustWatch', 'Bangumi', 'IMDb', 'TVmaze', 'AniList'] as const)
      expect(await service.testConnection(id, {}, signal), id).toBe('connected')
    expect(anonymous).toHaveBeenCalledTimes(6)

    const bareEpPlan = service.planSingleLookup(
      { filename: '01.mkv', parentDirNames: ['第1季', '庆余年 (2019)'] },
      { enabledSources: ['Douban', 'JustWatch', 'TVmaze'] },
    )
    expect(bareEpPlan.identity.parsed).toMatchObject({
      category: 'tv_episode',
      title: '庆余年',
      year: 2019,
      season: 1,
      episode: 1,
    })
    expect(bareEpPlan.sources.map(s => s.id)).toEqual(['Douban', 'TVmaze', 'JustWatch'])
  })

  it('planSingleLookup 提供分类启用列表时按分类过滤免 Key、Key 与 Jav 来源', () => {
    const noop = vi.fn<MovieTransport>(async () => new Response('{}'))
    const service = createMovieScraperService({
      config: {
        getSnapshot: () => createSnapshot({
          stashDB: { endpoint: DEFAULT_STASHDB_ENDPOINT, apiKey: 'stash-key' },
          tmdb: { configId: 'tmdb-1', getToken: () => 'tmdb-token' },
        }),
      },
      transports: { anonymous: noop, credential: noop, bounded: noop },
    })
    const categoryEnabled = {
      movie: ['Douban'],
      tv_episode: ['JustWatch', 'TVmaze'],
      anime: ['Bangumi'],
      jav_code: ['JavBus'],
    }

    const moviePlan = service.planSingleLookup(
      { filename: '星际穿越 (2014).mp4' },
      { categoryEnabled, tmdbConfigId: 'tmdb-1' },
    )
    expect(moviePlan.sources.map(source => source.id)).toEqual(['Douban'])

    const tvPlan = service.planSingleLookup(
      { filename: '01.mkv', parentDirNames: ['第1季', '庆余年 (2019)'] },
      { categoryEnabled, tmdbConfigId: 'tmdb-1' },
    )
    expect(tvPlan.sources.map(source => source.id)).toEqual(['TVmaze', 'JustWatch'])

    const javPlan = service.planSingleLookup(
      { filename: 'ABC-123.mp4' },
      { categoryEnabled, tmdbConfigId: 'tmdb-1' },
    )
    expect(javPlan.sources.map(source => source.id)).toEqual(['JavBus'])
  })
})
