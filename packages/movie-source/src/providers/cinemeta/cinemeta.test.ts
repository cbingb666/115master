import type { MovieTransport } from '../../model/types.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isScraperError } from '../../model/errors.ts'
import { DEFAULT_MEMBER_FLOW_POLICIES, getMemberFlowPolicy } from '../../orchestrator/flowPolicy.ts'
import {
  CINEMETA_API_ORIGIN,
  CINEMETA_IMAGE_ORIGIN,
  CINEMETA_WEB_ORIGIN,
  DEFAULT_CATEGORY_SOURCE_ORDERS,
  DEFAULT_KEY_FREE_MOVIE_SOURCES,
  getMovieSourceMeta,
  isSourceSupportedForCategory,
  MOVIE_SOURCE_REGISTRY,
} from '../../registry/index.ts'
import { createMovieSourceClient } from '../../service/clientFactory.ts'
import { createCinemetaClient } from './client.ts'

afterEach(() => {
  vi.useRealTimers()
})

const SEARCH_BASE = `${CINEMETA_API_ORIGIN}/catalog`
const META_BASE = `${CINEMETA_API_ORIGIN}/meta`

function mediaSignal() {
  return new AbortController().signal
}

describe('cinemeta provider', () => {
  it('resolves English movie search and detail into a full NfoMovie with filtered image upgrades', async () => {
    const calls: Array<{ url: string, init?: RequestInit }> = []
    const transport: MovieTransport = async (url, init) => {
      calls.push({ url, init })
      if (url === `${SEARCH_BASE}/movie/top/search=Interstellar.json`) {
        return Response.json({
          metas: [
            { id: 'tt5083736', type: 'movie', name: 'Interstellar Wars', releaseInfo: '2016', poster: 'https://images.metahub.space/poster/small/tt5083736/img' },
            { id: 'tt0816692', type: 'movie', name: 'Interstellar', releaseInfo: '2014', poster: 'https://images.metahub.space/poster/small/tt0816692/img' },
          ],
        })
      }
      if (url === `${META_BASE}/movie/tt0816692.json`) {
        return Response.json({
          meta: {
            imdb_id: 'tt0816692',
            type: 'movie',
            name: 'Interstellar',
            description: '<p>In a dystopian future, a team of astronauts embarks on a mission.</p>',
            cast: ['Matthew McConaughey', 'Anne Hathaway', 'Jessica Chastain'],
            director: ['Christopher Nolan'],
            writer: ['Jonathan Nolan', 'Christopher Nolan'],
            genre: ['Adventure', 'Sci-Fi'],
            country: 'United States, United Kingdom, Canada',
            imdbRating: '8.7',
            released: '2014-11-07T00:00:00.000Z',
            year: '2014',
            runtime: '169 min',
            poster: 'https://images.metahub.space/poster/small/tt0816692/img',
            background: 'https://images.metahub.space/background/medium/tt0816692/img',
            moviedb_id: 157336,
          },
        })
      }
      throw new Error(`unexpected request ${url}`)
    }

    const result = await createCinemetaClient({ transport }).lookup(
      { media: { category: 'movie', title: 'Interstellar', year: 2014 } },
      { signal: mediaSignal() },
    )

    expect(calls).toHaveLength(2)
    expect(calls.every(call => call.init?.credentials === 'omit' && call.init?.redirect === 'error')).toBe(true)
    expect(result).toMatchObject({
      provider: {
        id: 'Cinemeta',
        name: 'Cinemeta',
        baseUrl: CINEMETA_WEB_ORIGIN,
        detailUrl: 'https://www.imdb.com/title/tt0816692/',
      },
      sources: ['Cinemeta'],
      movie: {
        kind: 'movie',
        title: 'Interstellar',
        plot: 'In a dystopian future, a team of astronauts embarks on a mission.',
        premiered: '2014-11-07',
        year: '2014',
        runtime: 169,
        countries: ['United States', 'United Kingdom', 'Canada'],
        ratings: [{ name: 'IMDb', value: 8.7, max: 10, default: true }],
        genres: [{ name: 'Adventure' }, { name: 'Sci-Fi' }],
        directors: [{ name: 'Christopher Nolan' }],
        writers: [{ name: 'Jonathan Nolan' }, { name: 'Christopher Nolan' }],
        actors: [
          { name: 'Matthew McConaughey', order: 0 },
          { name: 'Anne Hathaway', order: 1 },
          { name: 'Jessica Chastain', order: 2 },
        ],
        uniqueIds: [
          { type: 'imdb', value: 'tt0816692', default: true },
          { type: 'tmdb', value: '157336', default: false },
        ],
        art: {
          poster: { url: 'https://images.metahub.space/poster/large/tt0816692/img' },
          landscape: { url: 'https://images.metahub.space/background/medium/tt0816692/img' },
          fanart: [{ url: 'https://images.metahub.space/background/medium/tt0816692/img' }],
        },
      },
    })
  })

  it('accepts the top English result for a Chinese query only with matching year and enough title evidence', async () => {
    const transport: MovieTransport = async (url) => {
      if (url === `${SEARCH_BASE}/movie/top/search=${encodeURIComponent('星际穿越')}.json`) {
        return Response.json({
          metas: [
            { id: 'tt0816692', type: 'movie', name: 'Interstellar', releaseInfo: '2014' },
            { id: 'tt13986278', type: 'movie', name: 'The Ordinaries', releaseInfo: '2022' },
          ],
        })
      }
      if (url === `${META_BASE}/movie/tt0816692.json`)
        return Response.json({ meta: { imdb_id: 'tt0816692', name: 'Interstellar', released: '2014-11-07T00:00:00.000Z' } })
      throw new Error(`unexpected request ${url}`)
    }
    const client = createCinemetaClient({ transport })

    const hit = await client.lookup(
      { media: { category: 'movie', title: '星际穿越', year: 2014 } },
      { signal: mediaSignal() },
    )
    expect(hit?.movie.title).toBe('Interstellar')
    expect(hit?.movie.uniqueIds).toEqual([{ type: 'imdb', value: 'tt0816692', default: true }])

    await expect(client.lookup(
      { media: { category: 'movie', title: '星际穿越', year: 2010 } },
      { signal: mediaSignal() },
    )).resolves.toBeUndefined()

    const requested: string[] = []
    const lowInfoTransport: MovieTransport = async (url) => {
      requested.push(url)
      return Response.json({ metas: [{ id: 'tt0816692', type: 'movie', name: 'Interstellar', releaseInfo: '2014' }] })
    }
    const lowInfo = await createCinemetaClient({ transport: lowInfoTransport }).lookup(
      { media: { category: 'movie', title: '电影', year: 2014 } },
      { signal: mediaSignal() },
    )
    expect(lowInfo).toBeUndefined()
    expect(requested).toHaveLength(1)
  })

  it('rejects an unrelated top English result for a Chinese query without a year or with a missing candidate year', async () => {
    const requests: string[] = []
    const transport: MovieTransport = async (url) => {
      requests.push(url)
      if (url === `${SEARCH_BASE}/movie/top/search=${encodeURIComponent('情事')}.json`) {
        return Response.json({
          metas: [{ id: 'tt0145487', type: 'movie', name: 'The Affair', releaseInfo: '2014' }],
        })
      }
      throw new Error(`unexpected request ${url}`)
    }
    const client = createCinemetaClient({ transport })

    await expect(client.lookup(
      { media: { category: 'movie', title: '情事' } },
      { signal: mediaSignal() },
    )).resolves.toBeUndefined()
    expect(requests).toEqual([`${SEARCH_BASE}/movie/top/search=${encodeURIComponent('情事')}.json`])

    const missingYearRequests: string[] = []
    const missingYearTransport: MovieTransport = async (url) => {
      missingYearRequests.push(url)
      if (url === `${SEARCH_BASE}/movie/top/search=${encodeURIComponent('情事')}.json`) {
        return Response.json({
          metas: [{ id: 'tt0145487', type: 'movie', name: 'The Affair' }],
        })
      }
      throw new Error(`unexpected request ${url}`)
    }
    await expect(createCinemetaClient({ transport: missingYearTransport }).lookup(
      { media: { category: 'movie', title: '情事', year: 2024 } },
      { signal: mediaSignal() },
    )).resolves.toBeUndefined()
    expect(missingYearRequests).toEqual([`${SEARCH_BASE}/movie/top/search=${encodeURIComponent('情事')}.json`])
  })

  it('allows the top English result for a Chinese query when the candidate year is within one year', async () => {
    const transport: MovieTransport = async (url) => {
      if (url === `${SEARCH_BASE}/movie/top/search=${encodeURIComponent('星际穿越')}.json`)
        return Response.json({ metas: [{ id: 'tt0816692', type: 'movie', name: 'Interstellar', releaseInfo: '2013' }] })
      if (url === `${META_BASE}/movie/tt0816692.json`)
        return Response.json({ meta: { imdb_id: 'tt0816692', name: 'Interstellar', released: '2014-11-07T00:00:00.000Z' } })
      throw new Error(`unexpected request ${url}`)
    }

    const result = await createCinemetaClient({ transport }).lookup(
      { media: { category: 'movie', title: '星际穿越', year: 2014 } },
      { signal: mediaSignal() },
    )
    expect(result?.movie.title).toBe('Interstellar')
  })

  it('keeps Chinese sequel queries aligned with the sequel number returned by Cinemeta', async () => {
    const transport: MovieTransport = async (url) => {
      if (url === `${SEARCH_BASE}/movie/top/search=${encodeURIComponent('沙丘2')}.json`) {
        return Response.json({
          metas: [{ id: 'tt15239678', type: 'movie', name: 'Dune: Part Two', releaseInfo: '2024' }],
        })
      }
      if (url === `${META_BASE}/movie/tt15239678.json`)
        return Response.json({ meta: { imdb_id: 'tt15239678', name: 'Dune: Part Two', released: '2024-02-27T00:00:00.000Z' } })
      if (url === `${SEARCH_BASE}/movie/top/search=${encodeURIComponent('沙丘')}.json`) {
        return Response.json({
          metas: [{ id: 'tt15239678', type: 'movie', name: 'Dune: Part Two', releaseInfo: '2024' }],
        })
      }
      throw new Error(`unexpected request ${url}`)
    }
    const client = createCinemetaClient({ transport })

    const sequel = await client.lookup(
      { media: { category: 'movie', title: '沙丘2', year: 2024 } },
      { signal: mediaSignal() },
    )
    expect(sequel?.movie.title).toBe('Dune: Part Two')

    await expect(client.lookup(
      { media: { category: 'movie', title: '沙丘' } },
      { signal: mediaSignal() },
    )).resolves.toBeUndefined()
  })

  it('falls back to altTitle when the primary title search returns no match', async () => {
    const requests: string[] = []
    const transport: MovieTransport = async (url) => {
      requests.push(url)
      if (url.includes(`search=${encodeURIComponent('未译名')}`))
        return Response.json({ metas: [] })
      if (url === `${SEARCH_BASE}/movie/top/search=Dune.json`) {
        return Response.json({
          metas: [
            { id: 'tt0087182', type: 'movie', name: 'Dune', releaseInfo: '1984' },
            { id: 'tt1160419', type: 'movie', name: 'Dune', releaseInfo: '2021' },
          ],
        })
      }
      if (url === `${META_BASE}/movie/tt1160419.json`)
        return Response.json({ meta: { imdb_id: 'tt1160419', name: 'Dune', released: '2021-10-22T00:00:00.000Z', moviedb_id: 438631 } })
      throw new Error(`unexpected request ${url}`)
    }

    const result = await createCinemetaClient({ transport }).lookup(
      { media: { category: 'movie', title: '未译名', altTitle: 'Dune', year: 2021 } },
      { signal: mediaSignal() },
    )

    expect(requests).toEqual([
      `${SEARCH_BASE}/movie/top/search=${encodeURIComponent('未译名')}.json`,
      `${SEARCH_BASE}/movie/top/search=Dune.json`,
      `${META_BASE}/movie/tt1160419.json`,
    ])
    expect(result?.movie.year).toBe('2021')
    expect(result?.movie.uniqueIds).toContainEqual({ type: 'tmdb', value: '438631', default: false })
  })

  it('returns series metadata with IDs and rejects a missing requested season when episode data exists', async () => {
    let metaCalls = 0
    const transport: MovieTransport = async (url) => {
      if (url === `${SEARCH_BASE}/series/top/search=Breaking%20Bad.json`) {
        return Response.json({
          metas: [{ id: 'tt0903747', type: 'series', name: 'Breaking Bad', releaseInfo: '2008–2013' }],
        })
      }
      if (url === `${META_BASE}/series/tt0903747.json`) {
        metaCalls++
        return Response.json({
          meta: {
            imdb_id: 'tt0903747',
            type: 'series',
            name: 'Breaking Bad',
            description: 'A chemistry teacher turns to crime.',
            cast: ['Bryan Cranston', 'Aaron Paul'],
            genre: ['Crime', 'Drama'],
            imdbRating: '9.5',
            released: '2008-01-20T00:00:00.000Z',
            year: '2008–2013',
            runtime: '49 min',
            poster: 'https://images.metahub.space/poster/small/tt0903747/img',
            background: 'https://images.metahub.space/background/medium/tt0903747/img',
            moviedb_id: 1396,
            tvdb_id: 81189,
            videos: [
              { name: 'Pilot', season: 1, number: 1 },
              { name: 'Seven Thirty-Seven', season: 2, number: 1 },
            ],
          },
        })
      }
      throw new Error(`unexpected request ${url}`)
    }
    const client = createCinemetaClient({ transport })

    const result = await client.lookup(
      { media: { category: 'tv_episode', title: 'Breaking Bad', year: 2008, season: 2, episode: 1 } },
      { signal: mediaSignal() },
    )

    expect(result).toMatchObject({
      provider: { detailUrl: 'https://www.imdb.com/title/tt0903747/' },
      movie: {
        kind: 'tvshow',
        title: 'Breaking Bad',
        year: '2008',
        uniqueIds: [
          { type: 'imdb', value: 'tt0903747', default: true },
          { type: 'tmdb', value: '1396', default: false },
          { type: 'tvdb', value: '81189', default: false },
        ],
      },
    })

    await expect(client.lookup(
      { media: { category: 'tv_episode', title: 'Breaking Bad', year: 2008, season: 5, episode: 1 } },
      { signal: mediaSignal() },
    )).resolves.toBeUndefined()
    expect(metaCalls).toBe(2)
  })

  it('uses explicit IMDb IDs directly without a catalog search and normalizes the ID', async () => {
    const requests: string[] = []
    const transport: MovieTransport = async (url) => {
      requests.push(url)
      if (url === `${META_BASE}/movie/tt1375666.json`)
        return Response.json({ meta: { imdb_id: 'tt1375666', name: 'Inception', released: '2010-07-16T00:00:00.000Z' } })
      throw new Error(`unexpected request ${url}`)
    }

    const result = await createCinemetaClient({ transport }).lookup(
      { media: { category: 'movie', title: '盗梦空间', explicitIds: { imdb: 'TT1375666' } } },
      { signal: mediaSignal() },
    )

    expect(requests).toEqual([`${META_BASE}/movie/tt1375666.json`])
    expect(result?.movie.uniqueIds).toEqual([{ type: 'imdb', value: 'tt1375666', default: true }])
  })

  it('filters untrusted image origins and query-bearing URLs while keeping trusted artwork', async () => {
    let meta = {
      imdb_id: 'tt0816692',
      name: 'Interstellar',
      poster: 'https://evil.example/poster/small/tt0816692/img',
      background: 'https://images.metahub.space/background/medium/tt0816692/img?token=leak',
    }
    const transport: MovieTransport = async (url) => {
      if (url.startsWith(`${SEARCH_BASE}/`))
        return Response.json({ metas: [{ id: 'tt0816692', type: 'movie', name: 'Interstellar', releaseInfo: '2014' }] })
      if (url.startsWith(`${META_BASE}/`))
        return Response.json({ meta })
      throw new Error(`unexpected request ${url}`)
    }
    const client = createCinemetaClient({ transport })
    const query = { media: { category: 'movie' as const, title: 'Interstellar', year: 2014 } }

    const withoutArt = await client.lookup(query, { signal: mediaSignal() })
    expect(withoutArt?.movie.art).toBeUndefined()

    meta = {
      ...meta,
      poster: 'https://images.metahub.space/poster/small/tt0816692/img?auth=signed',
      background: 'https://images.metahub.space/background/medium/tt0816692/img',
    }
    const withBackground = await client.lookup(query, { signal: mediaSignal() })
    expect(withBackground?.movie.art).toEqual({
      landscape: { url: 'https://images.metahub.space/background/medium/tt0816692/img' },
      fanart: [{ url: 'https://images.metahub.space/background/medium/tt0816692/img' }],
    })
  })

  it('handles missing optional fields and malformed payloads without throwing', async () => {
    const transport: MovieTransport = async (url) => {
      if (url.startsWith(`${SEARCH_BASE}/`))
        return Response.json({ metas: [{ id: 'not-imdb', name: '' }, { id: 'tt0000001', type: 'movie', name: 'Minimal', releaseInfo: '1999' }] })
      if (url === `${META_BASE}/movie/tt0000001.json`)
        return Response.json({ meta: { imdb_id: 'tt0000001', name: 'Minimal' } })
      throw new Error(`unexpected request ${url}`)
    }
    const result = await createCinemetaClient({ transport }).lookup(
      { media: { category: 'movie', title: 'Minimal', year: 1999 } },
      { signal: mediaSignal() },
    )

    expect(result).toMatchObject({
      movie: {
        kind: 'movie',
        title: 'Minimal',
        uniqueIds: [{ type: 'imdb', value: 'tt0000001', default: true }],
      },
    })
    expect(result?.movie.art).toBeUndefined()
    expect(result?.movie.plot).toBeUndefined()
    expect(result?.movie.ratings).toBeUndefined()
    expect(result?.movie.runtime).toBeUndefined()

    const malformed = createCinemetaClient({
      transport: async (url) => {
        if (url.startsWith(`${SEARCH_BASE}/`))
          return Response.json({ metas: [{ id: 'tt0000001', name: 'Minimal' }] })
        return new Response('not-json', { status: 200 })
      },
    })
    await expect(malformed.lookup(
      { media: { category: 'movie', title: 'Minimal', year: 1999 } },
      { signal: mediaSignal() },
    )).resolves.toBeUndefined()
  })

  it('maps HTTP failures to typed ScraperErrors and treats 404 as a miss', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))

    const clientFor = (status: number, headers: Record<string, string> = {}) =>
      createCinemetaClient({
        transport: async () => new Response('', { status, headers }),
      })
    const query = { media: { category: 'movie' as const, title: 'Interstellar', year: 2014 } }

    await expect(clientFor(429, { 'Retry-After': '45' }).lookup(query, { signal: mediaSignal() })).rejects.toSatisfy((error: unknown) => (
      isScraperError(error, 'rate_limited')
      && error.httpStatus === 429
      && error.retryAt === Date.now() + 45_000
    ))
    await expect(clientFor(403).lookup(query, { signal: mediaSignal() })).rejects.toSatisfy((error: unknown) => isScraperError(error, 'challenge') && error.httpStatus === 403)
    await expect(clientFor(418).lookup(query, { signal: mediaSignal() })).rejects.toSatisfy((error: unknown) => isScraperError(error, 'challenge') && error.httpStatus === 418)
    await expect(clientFor(500).lookup(query, { signal: mediaSignal() })).rejects.toSatisfy((error: unknown) => isScraperError(error, 'network') && error.httpStatus === 500)
    await expect(clientFor(404).lookup(query, { signal: mediaSignal() })).resolves.toBeUndefined()

    const missingDetail = createCinemetaClient({
      transport: async (url) => {
        if (url.startsWith(`${SEARCH_BASE}/`))
          return Response.json({ metas: [{ id: 'tt0816692', type: 'movie', name: 'Interstellar', releaseInfo: '2014' }] })
        return new Response('', { status: 404 })
      },
    })
    await expect(missingDetail.lookup(query, { signal: mediaSignal() })).resolves.toBeUndefined()
  })

  it('ignores unsupported categories and empty queries without issuing requests', async () => {
    let calls = 0
    const transport: MovieTransport = async () => {
      calls++
      return Response.json({ metas: [] })
    }
    const client = createCinemetaClient({ transport })

    await expect(client.lookup(
      { media: { category: 'anime', title: '葬送的芙莉莲' } },
      { signal: mediaSignal() },
    )).resolves.toBeUndefined()
    await expect(client.lookup(
      { media: { category: 'movie', title: '   ' } },
      { signal: mediaSignal() },
    )).resolves.toBeUndefined()
    await expect(client.lookup({ code: 'SSIS-001' }, { signal: mediaSignal() })).resolves.toBeUndefined()
    expect(calls).toBe(0)
  })
})

describe('cinemeta registration and policy', () => {
  it('is registered as a default-enabled key-free source for movies and TV with conservative policy', () => {
    const meta = getMovieSourceMeta('Cinemeta')
    expect(meta).toMatchObject({
      name: 'Cinemeta',
      authType: 'none',
      defaultEnabledInGallery: true,
      defaultOrigin: CINEMETA_API_ORIGIN,
      categories: ['movie', 'tv_episode'],
      tripOnHttpStatuses: [403, 418, 429],
    })
    expect(DEFAULT_KEY_FREE_MOVIE_SOURCES).toContain('Cinemeta')
    expect(isSourceSupportedForCategory('Cinemeta', 'movie')).toBe(true)
    expect(isSourceSupportedForCategory('Cinemeta', 'tv_episode')).toBe(true)
    expect(isSourceSupportedForCategory('Cinemeta', 'anime')).toBe(false)
    expect(isSourceSupportedForCategory('Cinemeta', 'jav_code')).toBe(false)
    expect(DEFAULT_CATEGORY_SOURCE_ORDERS.movie.indexOf('Cinemeta')).toBe(1)
    expect(DEFAULT_CATEGORY_SOURCE_ORDERS.tv_episode.indexOf('Cinemeta')).toBe(1)

    const policy = getMemberFlowPolicy('Cinemeta')
    expect(policy).toMatchObject({
      kind: 'movie-source',
      isolationGroup: 'Cinemeta',
      concurrency: { max: 2 },
      pacing: { scope: 'http', foregroundMinIntervalMs: 350, backgroundMinIntervalMs: 500 },
      timeout: { queueBudgetMs: 3_000, requestBudgetMs: 3_500 },
      circuitBreaker: {
        failureThreshold: 3,
        baseCooldownMs: 60_000,
        maxCooldownMs: 5 * 60_000,
      },
      errorSignals: {
        rateLimitStatuses: [429],
        challengeStatuses: [403, 418],
      },
    })
    expect(MOVIE_SOURCE_REGISTRY.every(entry => Boolean(DEFAULT_MEMBER_FLOW_POLICIES[entry.id]))).toBe(true)
  })

  it('creates a client through the unified provider factory', () => {
    const transport: MovieTransport = async () => Response.json({ metas: [] })
    const client = createMovieSourceClient('Cinemeta', {}, transport)
    expect(client.id).toBe('Cinemeta')
    expect(client.baseUrl).toBe(CINEMETA_API_ORIGIN)
    expect(CINEMETA_IMAGE_ORIGIN).toBe('https://images.metahub.space')
  })
})
