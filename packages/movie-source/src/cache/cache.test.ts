import type { MovieSourceResult } from '../model/types.ts'
import { createMemoryDataCache } from '@115master/shared'
import { describe, expect, it, vi } from 'vitest'
import { ScraperError } from '../model/errors.ts'
import { lookupWithCacheFallback } from '../orchestrator/single.ts'
import { createJavBusClient } from '../providers/javbus/client.ts'
import { createJavDBClient } from '../providers/javdb/client.ts'
import { createStashDBClient } from '../providers/stashdb/client.ts'
import { createThePornDBClient } from '../providers/theporndb/client.ts'
import { createTmdbClient } from '../providers/tmdb/client.ts'
import {
  createCachedMovieLookup,
  getMovieCacheKey,
  getMovieCodeCacheKey,
  withMovieCache,
} from './index.ts'

const javBusHtml = `
  <div class="container">
    <h3>TST-123 示例影片</h3>
    <div class="movie">
      <div class="info"><p><span class="header">識別碼:</span><span>TST-123</span></p></div>
    </div>
  </div>
`

const javDBSearchHtml = '<div class="movie-list"><div class="item"><a href="/v/demo"><span class="uid">TST-123</span></a></div></div>'
const javDBDetailHtml = `
  <div class="container">
    <strong class="current-title">示例影片</strong>
    <nav class="panel movie-panel-info">
      <div class="panel-block"><strong>番号:</strong><span class="value">TST-123</span></div>
    </nav>
  </div>
`

describe('@115master/movie-source/cache', () => {
  it('builds isolated cache keys across all 5 providers, custom origins, strict mode, and query types', () => {
    expect(getMovieCodeCacheKey('JavBus', 'tst-123')).toBe('JavBus|code=TST-123')
    expect(getMovieCodeCacheKey('JavBus', 'TST-123', 'https://custom.bus.test')).toBe('JavBus|origin=https://custom.bus.test|code=TST-123')
    expect(getMovieCacheKey('JavBus', { code: 'TST-123' }, undefined, true)).toBe('JavBus|strict|code=TST-123')
    expect(getMovieCacheKey('StashDB', { code: 'TST-123', duration: 120 })).toBe('StashDB|code=TST-123|dur=120')
    expect(getMovieCacheKey('StashDB', { oshash: 'ABCDEF0123456789' })).toBe('StashDB|oshash=abcdef0123456789')
    expect(getMovieCacheKey('ThePornDB', { oshash: '0123456789abcdef' })).toBe('ThePornDB|oshash=0123456789abcdef')
    expect(getMovieCacheKey('TMDB', { tmdb: { id: 550 } })).toBe('TMDB|tmdb-id=550')
    expect(getMovieCacheKey('TMDB', { tmdb: { title: '海风', year: '2024' } })).toBe('TMDB|tmdb-title=["海风","","2024"]')
  })

  it('keeps JavBus and JavDB providers stateless without middleware and caches via withMovieCache', async () => {
    const busTransport = vi.fn(async () => new Response(javBusHtml))
    const statelessBus = createJavBusClient({ transport: busTransport })
    expect(statelessBus.getCached).toBeUndefined()
    await statelessBus.getInfo('TST-123')
    await statelessBus.getInfo('TST-123')
    expect(busTransport).toHaveBeenCalledTimes(2)

    const cache = createMemoryDataCache()
    const cachedBus = withMovieCache(statelessBus, { cache })
    await cachedBus.getInfo('TST-123')
    await cachedBus.getInfo('TST-123')
    expect(busTransport).toHaveBeenCalledTimes(3)
    expect((await cachedBus.getCached?.('TST-123'))?.movie.title).toBe('示例影片')

    const dbTransport = vi.fn(async (url: string) =>
      new Response(url.includes('/search') ? javDBSearchHtml : javDBDetailHtml))
    const statelessDB = createJavDBClient({ transport: dbTransport })
    const cachedDB = withMovieCache(statelessDB, { cache })
    const signal = new AbortController().signal
    const [first, second] = await Promise.all([
      cachedDB.getInfo('TST-123', signal),
      cachedDB.getInfo('TST-123', signal),
    ])
    expect(first?.movie.title).toBe('示例影片')
    expect(second?.movie.title).toBe('示例影片')
    // 并发合并只执行一次 search + detail 两次请求
    expect(dbTransport).toHaveBeenCalledTimes(2)
  })

  it('caches StashDB, ThePornDB, and TMDB through the same middleware with negative cache & TTL', async () => {
    let clock = 10_000
    const cache = createMemoryDataCache({ now: () => clock })
    const lookupHelper = createCachedMovieLookup({ cache, ttlMs: 60_000, negativeTtlMs: 5_000 })
    const signal = new AbortController().signal

    /** StashDB (by code & negative cache on empty match) */
    const stashTransport = vi.fn()
      .mockResolvedValueOnce(Response.json({ data: { queryScenes: { scenes: [] }, byTitle: { scenes: [] } } }))
      .mockResolvedValueOnce(Response.json({
        data: {
          findScenesBySceneFingerprints: [[{
            id: '11111111-1111-4111-8111-111111111111',
            deleted: false,
            title: '指纹片',
            code: 'ABC-123',
            fingerprints: [{ hash: '0123456789abcdef', algorithm: 'OSHASH' }],
          }]],
        },
      }))
    const stash = lookupHelper.wrap(createStashDBClient({ endpoint: 'https://stashdb.org/graphql', apiKey: 'key' }, stashTransport))
    expect(await stash.findMovieByCode('ABC-123', signal)).toBeUndefined()
    // 命中短负缓存不再请求网络
    expect(await stash.findMovieByCode('ABC-123', signal)).toBeUndefined()
    expect(stashTransport).toHaveBeenCalledTimes(1)
    expect((await stash.findMovieByOshash('0123456789abcdef', signal))?.movie.title).toBe('指纹片')
    expect((await stash.findMovieByOshash('0123456789abcdef', signal))?.movie.title).toBe('指纹片')
    expect(stashTransport).toHaveBeenCalledTimes(2)

    /** ThePornDB */
    const tpTransport = vi.fn().mockResolvedValueOnce(Response.json({
      data: [{ id: 'tp1', code: 'ABC-123', sku: 'ABC-123', title: 'TP 片', duration: 120 }],
    }))
    const tp = lookupHelper.wrap(createThePornDBClient('tp-key', tpTransport))
    expect((await tp.findMovieByCode('ABC-123', signal, 120))?.movie.title).toBe('TP 片')
    expect((await tp.findMovieByCode('ABC-123', signal, 120))?.movie.title).toBe('TP 片')
    expect(tpTransport).toHaveBeenCalledOnce()

    /** TMDB */
    const tmdbTransport = vi.fn().mockResolvedValueOnce(Response.json({
      id: 550,
      title: '搏击俱乐部',
      release_date: '1999-10-15',
    }))
    const tmdb = lookupHelper.wrap(createTmdbClient({ getToken: () => 'tok', transport: tmdbTransport }))
    expect((await tmdb.findMovie({ id: 550 }, signal))?.movie.title).toBe('搏击俱乐部')
    expect((await tmdb.findMovie({ id: 550 }, signal))?.movie.title).toBe('搏击俱乐部')
    expect(tmdbTransport).toHaveBeenCalledOnce()

    // 负缓存过期后重新查询
    clock += 6_000
    stashTransport.mockResolvedValueOnce(Response.json({ data: { queryScenes: { scenes: [] }, byTitle: { scenes: [] } } }))
    expect(await stash.findMovieByCode('ABC-123', signal)).toBeUndefined()
    expect(stashTransport).toHaveBeenCalledTimes(3)
  })

  it('negative-caches not_found ScraperError, skips caching network errors, and integrates with lookupWithCacheFallback', async () => {
    const cache = createMemoryDataCache()
    const busTransport = vi.fn()
      .mockResolvedValueOnce(new Response('Not Found', { status: 404 }))
      .mockResolvedValueOnce(new Response('Server Error', { status: 500 }))
      .mockResolvedValueOnce(new Response(javBusHtml))

    const bus = withMovieCache(createJavBusClient({ transport: busTransport }), { cache, negativeTtlMs: 60_000 })
    const signal = new AbortController().signal

    // 404 -> 负缓存返回 undefined，第二次不请求
    expect(await bus.lookup({ code: 'MISS-1' }, { signal })).toBeUndefined()
    expect(await bus.lookup({ code: 'MISS-1' }, { signal })).toBeUndefined()
    expect(busTransport).toHaveBeenCalledTimes(1)

    // 500 -> 不缓存并抛出异常；再次请求命中真实结果
    await expect(bus.lookup({ code: 'TST-123' }, { signal })).rejects.toThrow(ScraperError)
    expect((await bus.lookup({ code: 'TST-123' }, { signal }))?.movie.title).toBe('示例影片')
    expect(busTransport).toHaveBeenCalledTimes(3)

    /** lookupWithCacheFallback 先读缓存命中 */
    const emptyLookup = vi.fn<() => Promise<MovieSourceResult | undefined>>().mockResolvedValue(undefined)
    const emptyProvider = withMovieCache({
      id: 'JavDB' as const,
      baseUrl: 'https://javdb.com',
      lookup: emptyLookup,
    }, { cache })
    const hit = await lookupWithCacheFallback([emptyProvider, bus], { avNumber: 'TST-123', signal })
    expect(hit?.movie.title).toBe('示例影片')
    expect(emptyLookup).not.toHaveBeenCalled()
  })

  it('clears gallery memory cache immediately on AbortSignal revocation', async () => {
    const controller = new AbortController()
    const memoryCache = createMemoryDataCache({ maxEntries: 32, signal: controller.signal })
    const transport = vi.fn(async () => new Response(javBusHtml))
    const bus = withMovieCache(createJavBusClient({ transport }), { cache: memoryCache })

    await bus.lookup({ code: 'TST-123' }, { signal: new AbortController().signal, strict: true })
    await bus.lookup({ code: 'TST-123' }, { signal: new AbortController().signal, strict: true })
    expect(transport).toHaveBeenCalledOnce()

    controller.abort()
    // 撤权后内存缓存立即可见为空，后续写入被忽略
    await bus.lookup({ code: 'TST-123' }, { signal: new AbortController().signal, strict: true })
    expect(transport).toHaveBeenCalledTimes(2)
  })
})
