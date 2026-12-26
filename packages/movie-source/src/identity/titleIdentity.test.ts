// @vitest-environment node
import type { MovieTransport } from '../model/types.ts'
import type { MediaLookupQuery } from '../providers/types.ts'
import { identifyMedia } from '@115master/movie-code'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryKeyValueCache } from '../cache/memory.ts'
import { createSourceCircuitBreaker } from '../orchestrator/circuitBreaker.ts'
import { createSourceRateLimiterPool } from '../orchestrator/sourcePool.ts'
import { createDefaultCategorySourceOrders, DEFAULT_JAV_ORIGINS } from '../registry/index.ts'
import { DEFAULT_STASHDB_CONFIG, DEFAULT_THEPORNDB_CONFIG } from '../service/config.ts'
import { createScraperEngine } from '../service/scraperEngine.ts'
import { createTitleIdentityResolver } from './resolver.ts'

const now = () => Date.now()
const policy = {
  version: 1,
  nfoEnabled: true,
  enabledSources: ['AniList', 'Cinemeta'] as const,
  categoryOrders: createDefaultCategorySourceOrders(),
}
const wikiQuery: MediaLookupQuery = { title: 'The Glass Orchard', category: 'movie', year: 2020 }

function stmt(value: unknown) {
  return [{ mainsnak: { datavalue: { value } } }]
}

function wikiResponse(url: string) {
  const action = new URL(url).searchParams.get('action')
  if (action === 'wbsearchentities')
    return Response.json({ search: [{ id: 'Q10001' }] })
  return Response.json({ entities: { Q10001: {
    aliases: { en: [{ value: wikiQuery.title }] },
    claims: { P31: stmt({ id: 'Q11424' }), P577: stmt({ time: '+2020-01-01T00:00:00Z', precision: 11 }), P345: stmt('tt0123456') },
  } } })
}

function engine(transport: MovieTransport, titleIdentity = {}, cache = createMemoryKeyValueCache({ now })) {
  return createScraperEngine({
    config: { getSnapshot: () => ({ javOrigins: DEFAULT_JAV_ORIGINS, stashDB: DEFAULT_STASHDB_CONFIG, thePornDB: DEFAULT_THEPORNDB_CONFIG }) },
    transports: { anonymous: transport, bounded: transport, credential: transport },
    cache: { cache },
    titleIdentity,
    now,
  })
}

function request(fileName: string, category: MediaLookupQuery['category'], priority: 0 | 3 = 3, signal = new AbortController().signal) {
  const identity = identifyMedia({ filename: fileName })
  identity.parsed.category = category
  return { input: { identity, fileName }, policy, priority, signal }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(1_760_000_000_000)
})
afterEach(() => vi.useRealTimers())

describe('local anime identities', () => {
  const source = 'bangumi-data' as const
  const offlineSource = 'anime-offline-database' as const
  const first = { schema: 1, source, version: '1', entries: [[['星沙灯塔'], 2022, 'series', { bangumi: '111', mal: '222' }]] }
  const offline = { schema: 1, source: offlineSource, version: '1', entries: [[['Star Sand Lighthouse'], 2022, 'series', { mal: '222', anilist: '333' }]] }
  const firstLoad = { source, version: '1', load: async () => first }
  const secondLoad = { source: offlineSource, version: '1', load: async () => offline }

  it('keeps NFO first and respects disabled category sources', async () => {
    const transport = vi.fn<MovieTransport>()
    const load = vi.fn(firstLoad.load)
    const scraper = engine(transport, { animeIndexes: [{ ...firstLoad, load }] })
    const anime = request('星沙灯塔 (2022) S01E01.mkv', 'anime')
    expect(await scraper.scrapeOne({
      ...anime,
      input: { ...anime.input, loadLocalNfo: async () => ({ kind: 'tvshow', title: 'NFO title' }) },
    })).toMatchObject({ status: 'matched', matchedSource: 'NFO' })
    expect(await scraper.scrapeOne({
      ...anime,
      policy: { ...policy, categoryEnabled: { anime: [], movie: ['Cinemeta'], tv_episode: [], jav_code: [] } },
    })).toMatchObject({ status: 'unmatched' })
    expect(load).not.toHaveBeenCalled()
    expect(transport).not.toHaveBeenCalled()
    scraper.dispose()
  })

  it('follows a shared external ID once per season across foreground, background, and a cancelled subscriber', async () => {
    let deliver!: () => void
    const transport = vi.fn<MovieTransport>(async (_, options) => {
      expect(JSON.parse(String(options?.body)).variables).toEqual({ id: 333 })
      await new Promise<void>((resolve) => {
        deliver = resolve
      })
      return Response.json({ data: { Page: { media: [{ id: 333, title: { english: 'Star Sand Lighthouse' }, episodes: 24 }] } } })
    })
    const scraper = engine(transport, { animeIndexes: [firstLoad, secondLoad] })
    await scraper.refreshTitleIndexes?.()
    const controller = new AbortController()
    const foreground = scraper.scrapeOne(request('星沙灯塔 (2022) S01E01.mkv', 'anime', 0, controller.signal))
    const season = Array.from({ length: 23 }, (_, index) => scraper.scrapeOne(request(`星沙灯塔 (2022) S01E${String(index + 2).padStart(2, '0')}.mkv`, 'anime')))
    const cancelled = expect(foreground).rejects.toMatchObject({ name: 'AbortError' })
    controller.abort()
    await vi.advanceTimersByTimeAsync(0)
    deliver()
    await cancelled
    expect((await Promise.all(season)).every(result => result.status === 'matched')).toBe(true)
    expect(await scraper.scrapeOne(request('星沙灯塔 (2022) S01E02.mkv', 'anime'))).toMatchObject({ status: 'matched' })
    expect(await scraper.scrapeOne(request('星沙灯塔 (2022) S02E01.mkv', 'anime'))).toMatchObject({ status: 'unmatched' })
    expect(transport).toHaveBeenCalledTimes(1)
    scraper.dispose()
  })

  it('coalesces refreshes, restores an older validated snapshot offline, and rejects ambiguous labels', async () => {
    const cache = createMemoryKeyValueCache({ now })
    const transport = vi.fn<MovieTransport>(async () => {
      throw new TypeError('offline')
    })
    const rateLimiter = createSourceRateLimiterPool({ now })
    const common = { cache, transport, rateLimiter, circuitBreaker: createSourceCircuitBreaker({ now }), now }
    const load = vi.fn(firstLoad.load)
    const initial = createTitleIdentityResolver({ ...common, animeIndexes: [{ ...firstLoad, load }, secondLoad] })
    await Promise.all([initial.refreshIndexes(), initial.refreshIndexes()])
    expect(load).toHaveBeenCalledTimes(1)
    initial.dispose()
    await vi.advanceTimersByTimeAsync(1000)

    const update = vi.fn(async () => {
      throw new TypeError('offline')
    })
    const restored = createTitleIdentityResolver({ ...common, animeIndexes: [{ ...firstLoad, version: '2', load: update }, secondLoad] })
    await restored.refreshIndexes()
    expect(update).toHaveBeenCalledTimes(1)
    expect(restored.resolveAnime({ category: 'anime', title: '星沙灯塔', year: 2022, season: 1 })).toEqual({ bangumi: '111', anilist: '333' })
    restored.dispose()

    const unrelated = { ...offline, entries: [...offline.entries, [['星沙灯塔'], 2022, 'series', { anilist: '999' }]] }
    const remakes = createTitleIdentityResolver({ ...common, cache: createMemoryKeyValueCache(), animeIndexes: [firstLoad, { ...secondLoad, load: async () => unrelated }] })
    await vi.advanceTimersByTimeAsync(1000)
    await remakes.refreshIndexes()
    expect(remakes.resolveAnime({ category: 'anime', title: '星沙灯塔', year: 2022, season: 1 })).toBeUndefined()
    expect(transport).not.toHaveBeenCalled()
    remakes.dispose()
    rateLimiter.dispose()
  })
})

describe('background Wikidata lookup', () => {
  it('does not gate foreground and keeps evidence alive for a second subtitle variant when the first caller cancels', async () => {
    const transport = vi.fn<MovieTransport>(async (url) => {
      if (url.includes('wikidata.org'))
        return wikiResponse(url)
      if (url.includes('/meta/'))
        return Response.json({ meta: { id: 'tt0123456', name: wikiQuery.title, year: '2020' } })
      return Response.json({ metas: [] })
    })
    const scraper = engine(transport, { wikidata: true })
    const film = () => request('The Glass Orchard (2020).mkv', 'movie')
    const base = await scraper.scrapeOne({ ...film(), deferTitleIdentity: true })
    expect(base.status).toBe('unmatched')
    if (base.status !== 'unmatched')
      throw new Error('Expected original lookup to miss')
    const cancelled = new AbortController()
    const first = base.completeTitleIdentity!(cancelled.signal)
    const rejected = expect(first).rejects.toMatchObject({ name: 'AbortError' })
    const second = film()
    second.input.identity.parsed.altTitle = 'Le Verger de Verre'
    const survivor = scraper.scrapeOne(second)
    await vi.advanceTimersByTimeAsync(250)
    const foreground = await scraper.scrapeOne({ ...film(), priority: 0 })
    expect(foreground.status).toBe('unmatched')
    cancelled.abort()
    await rejected
    await vi.advanceTimersByTimeAsync(1200)
    expect(await survivor).toMatchObject({ status: 'matched', matchedSource: 'Cinemeta' })
    expect(transport.mock.calls.filter(([url]) => url.includes('wikidata.org'))).toHaveLength(2)
    scraper.dispose()
  })

  it('keeps the shorter caller deadline when another subscriber can still finish', async () => {
    let deliver!: () => void
    const transport = vi.fn<MovieTransport>(async (url) => {
      if (url.includes('wikidata.org')) {
        if (url.includes('wbgetentities')) {
          await new Promise<void>((resolve) => {
            deliver = resolve
          })
        }
        return wikiResponse(url)
      }
      if (url.includes('/meta/'))
        return Response.json({ meta: { id: 'tt0123456', name: wikiQuery.title, year: '2020' } })
      return Response.json({ metas: [] })
    })
    const scraper = engine(transport, { wikidata: true })
    const film = () => request('The Glass Orchard (2020).mkv', 'movie')
    const longer = await scraper.scrapeOne({ ...film(), deferTitleIdentity: true })
    const shorter = await scraper.scrapeOne({ ...film(), policy: { ...policy, hardDeadlineMs: 1800 }, deferTitleIdentity: true })
    if (longer.status !== 'unmatched' || shorter.status !== 'unmatched')
      throw new Error('Expected both ordinary lookups to miss')
    const signal = new AbortController().signal
    const longResult = longer.completeTitleIdentity!(signal)
    const shortResult = shorter.completeTitleIdentity!(signal)
    await vi.advanceTimersByTimeAsync(1800)
    expect(await shortResult).toMatchObject({ status: 'unmatched', elapsedMs: 1800 })
    deliver()
    await vi.advanceTimersByTimeAsync(300)
    expect(await longResult).toMatchObject({ status: 'matched' })
    expect(transport.mock.calls.filter(([url]) => url.includes('wikidata.org'))).toHaveLength(2)
    scraper.dispose()
  })

  it('preserves the primary miss on a stuck provider and sends no more than two Wikidata requests', async () => {
    const transport = vi.fn<MovieTransport>(async (url) => {
      if (url.includes('wikidata.org'))
        return new Promise<Response>(() => {})
      return Response.json({ metas: [] })
    })
    const scraper = engine(transport, { wikidata: true })
    const inFlight = scraper.scrapeOne({ ...request('The Glass Orchard (2020).mkv', 'movie'), policy: { ...policy, hardDeadlineMs: 1800 } })
    await vi.advanceTimersByTimeAsync(1800)
    expect(await inFlight).toMatchObject({ status: 'unmatched', elapsedMs: 1800 })
    expect(transport.mock.calls.filter(([url]) => url.includes('wikidata.org'))).toHaveLength(1)
    scraper.dispose()
  })

  it('keeps the full Retry-After delay even after the circuit breaker cooldown expires', async () => {
    const transport = vi.fn<MovieTransport>(async () => new Response(null, { status: 429, headers: { 'Retry-After': '3600' } }))
    const rateLimiter = createSourceRateLimiterPool({ now })
    const resolver = createTitleIdentityResolver({ transport, rateLimiter, circuitBreaker: createSourceCircuitBreaker({ now }), wikidata: true, now })
    const signal = new AbortController().signal
    await expect(resolver.resolveWikidata(wikiQuery, signal)).rejects.toMatchObject({ httpStatus: 429 })
    await vi.advanceTimersByTimeAsync(3_599_999)
    await expect(resolver.resolveWikidata({ ...wikiQuery, title: 'The Paper Bridge' }, signal)).rejects.toMatchObject({ code: 'queue_timeout' })
    expect(transport).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await expect(resolver.resolveWikidata(wikiQuery, signal)).rejects.toMatchObject({ httpStatus: 429 })
    expect(transport).toHaveBeenCalledTimes(2)
    resolver.dispose()
    rateLimiter.dispose()
  })
})
