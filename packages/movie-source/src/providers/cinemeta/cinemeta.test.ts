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
    expect(calls.every(call => call.init?.credentials === 'omit' && call.init?.redirect === 'follow')).toBe(true)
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
          poster: { url: 'https://live.metahub.space/poster/large/tt0816692/img' },
          landscape: { url: 'https://live.metahub.space/background/medium/tt0816692/img' },
          fanart: [{ url: 'https://live.metahub.space/background/medium/tt0816692/img' }],
        },
      },
    })
  })

  it('follows anonymous search/meta redirects and accepts live metahub artwork with search year fallback', async () => {
    const calls: Array<{ url: string, init?: RequestInit }> = []
    const transport: MovieTransport = async (url, init) => {
      calls.push({ url, init })
      if (url === `${SEARCH_BASE}/series/top/search=Example%20Show.json`) {
        return Response.json({
          metas: [{ id: 'tt9000001', type: 'series', name: 'Example Show', releaseInfo: '2024' }],
        })
      }
      if (url === `${META_BASE}/series/tt9000001.json`) {
        const response = Response.json({
          meta: {
            imdb_id: 'tt9000001',
            name: 'Example Show',
            poster: 'https://live.metahub.space/poster/small/tt9000001/img',
            background: 'https://live.metahub.space/background/medium/tt9000001/img',
            videos: [{ season: 1, number: 1 }],
          },
        })
        Object.defineProperty(response, 'url', {
          value: 'https://cinemeta-live.strem.io/meta/series/tt9000001.json',
        })
        return response
      }
      throw new Error(`unexpected request ${url}`)
    }

    const result = await createCinemetaClient({ transport }).lookup(
      { media: { category: 'tv_episode', title: 'Example Show', year: 2024, season: 1, episode: 1 } },
      { signal: mediaSignal() },
    )

    expect(calls.map(call => call.init?.redirect)).toEqual(['follow', 'follow'])
    expect(calls.every(call => call.init?.credentials === 'omit')).toBe(true)
    expect(result?.movie.year).toBe('2024')
    expect(result?.movie.art).toEqual({
      poster: { url: 'https://live.metahub.space/poster/large/tt9000001/img' },
      landscape: { url: 'https://live.metahub.space/background/medium/tt9000001/img' },
      fanart: [{ url: 'https://live.metahub.space/background/medium/tt9000001/img' }],
    })
  })

  it('rejects a top English result with no title evidence even when the year matches, and accepts an exact title alias', async () => {
    const transport: MovieTransport = async (url) => {
      if (url === `${SEARCH_BASE}/movie/top/search=${encodeURIComponent('示例电影')}.json`) {
        return Response.json({
          metas: [
            { id: 'tt9000001', type: 'movie', name: 'Localized Film', releaseInfo: '2024' },
            { id: 'tt9000002', type: 'movie', name: 'Unrelated Film', releaseInfo: '2022' },
          ],
        })
      }
      if (url === `${SEARCH_BASE}/movie/top/search=${encodeURIComponent('Localized Film')}.json`)
        return Response.json({ metas: [{ id: 'tt9000001', type: 'movie', name: 'Localized Film', releaseInfo: '2024' }] })
      if (url === `${META_BASE}/movie/tt9000001.json`)
        return Response.json({ meta: { imdb_id: 'tt9000001', name: 'Localized Film', released: '2024-03-01T00:00:00.000Z' } })
      throw new Error(`unexpected request ${url}`)
    }
    const client = createCinemetaClient({ transport })

    const withoutEvidence = await client.lookup(
      { media: { category: 'movie', title: '示例电影', year: 2024 } },
      { signal: mediaSignal() },
    )
    expect(withoutEvidence).toBeUndefined()

    const byAlias = await client.lookup(
      { media: { category: 'movie', title: '示例电影', altTitle: 'Localized Film', year: 2024 } },
      { signal: mediaSignal() },
    )
    expect(byAlias?.movie.title).toBe('Localized Film')
    expect(byAlias?.movie.uniqueIds).toEqual([{ type: 'imdb', value: 'tt9000001', default: true }])

    const requested: string[] = []
    const lowInfoTransport: MovieTransport = async (url) => {
      requested.push(url)
      return Response.json({ metas: [{ id: 'tt9000001', type: 'movie', name: 'Localized Film', releaseInfo: '2024' }] })
    }
    const lowInfo = await createCinemetaClient({ transport: lowInfoTransport }).lookup(
      { media: { category: 'movie', title: '电影', year: 2024 } },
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

  it('rejects candidates whose search year differs from the query year, even by one year or when missing', async () => {
    const requests: string[] = []
    const transport: MovieTransport = async (url) => {
      requests.push(url)
      if (url === `${SEARCH_BASE}/movie/top/search=${encodeURIComponent('星际穿越')}.json`) {
        return Response.json({ metas: [{ id: 'tt0816692', type: 'movie', name: 'Interstellar', releaseInfo: '2013' }] })
      }
      if (url === `${SEARCH_BASE}/series/top/search=Breaking%20Bad.json`) {
        return Response.json({ metas: [{ id: 'tt0903747', type: 'series', name: 'Breaking Bad', releaseInfo: '2009–2013' }] })
      }
      if (url === `${SEARCH_BASE}/movie/top/search=Missing%20Year.json`) {
        return Response.json({ metas: [{ id: 'tt7654325', type: 'movie', name: 'Missing Year' }] })
      }
      throw new Error(`unexpected request ${url}`)
    }
    const client = createCinemetaClient({ transport })

    await expect(client.lookup(
      { media: { category: 'movie', title: '星际穿越', year: 2014 } },
      { signal: mediaSignal() },
    )).resolves.toBeUndefined()
    await expect(client.lookup(
      { media: { category: 'tv_episode', title: 'Breaking Bad', year: 2008, season: 1, episode: 1 } },
      { signal: mediaSignal() },
    )).resolves.toBeUndefined()
    await expect(client.lookup(
      { media: { category: 'movie', title: 'Missing Year', year: 1999 } },
      { signal: mediaSignal() },
    )).resolves.toBeUndefined()
    expect(requests).toEqual([
      `${SEARCH_BASE}/movie/top/search=${encodeURIComponent('星际穿越')}.json`,
      `${SEARCH_BASE}/series/top/search=Breaking%20Bad.json`,
      `${SEARCH_BASE}/movie/top/search=Missing%20Year.json`,
    ])
  })

  it('records the matched search item year over a later meta release year', async () => {
    const requests: string[] = []
    const transport: MovieTransport = async (url) => {
      requests.push(url)
      if (url === `${SEARCH_BASE}/movie/top/search=${encodeURIComponent('初映年份')}.json`) {
        return Response.json({ metas: [{ id: 'tt7654321', type: 'movie', name: 'Festival Cut', releaseInfo: '2016' }] })
      }
      if (url === `${META_BASE}/movie/tt7654321.json`) {
        return Response.json({
          meta: { imdb_id: 'tt7654321', name: 'Festival Cut', released: '2017-03-10T00:00:00.000Z', year: '2017' },
        })
      }
      if (url === `${SEARCH_BASE}/series/top/search=${encodeURIComponent('初映剧集')}.json`) {
        return Response.json({ metas: [{ id: 'tt7654322', type: 'series', name: 'Festival Show', releaseInfo: '2008–2012' }] })
      }
      if (url === `${META_BASE}/series/tt7654322.json`) {
        return Response.json({
          meta: {
            imdb_id: 'tt7654322',
            name: 'Festival Show',
            released: '2009-01-05T00:00:00.000Z',
            year: '2009',
            videos: [{ name: 'Pilot', season: 1, number: 1 }],
          },
        })
      }
      throw new Error(`unexpected request ${url}`)
    }
    const client = createCinemetaClient({ transport })

    const movie = await client.lookup(
      { media: { category: 'movie', title: '初映年份', altTitle: 'Festival Cut', year: 2016 } },
      { signal: mediaSignal() },
    )
    expect(movie?.movie.year).toBe('2016')
    expect(movie?.movie.premiered).toBeUndefined()

    const series = await client.lookup(
      { media: { category: 'tv_episode', title: '初映剧集', altTitle: 'Festival Show', year: 2008, season: 1, episode: 1 } },
      { signal: mediaSignal() },
    )
    expect(series?.movie.year).toBe('2008')
    expect(series?.movie.premiered).toBeUndefined()
  })

  it('falls back to the meta year only when the matched search item has no year', async () => {
    const transport: MovieTransport = async (url) => {
      if (url.startsWith(`${SEARCH_BASE}/`))
        return Response.json({ metas: [{ id: 'tt7654323', type: 'movie', name: 'Untitled Premiere' }] })
      if (url === `${META_BASE}/movie/tt7654323.json`)
        return Response.json({ meta: { imdb_id: 'tt7654323', name: 'Untitled Premiere', released: '1998-05-01T00:00:00.000Z' } })
      throw new Error(`unexpected request ${url}`)
    }
    const result = await createCinemetaClient({ transport }).lookup(
      { media: { category: 'movie', title: 'Untitled Premiere' } },
      { signal: mediaSignal() },
    )
    expect(result?.movie.year).toBe('1998')
    expect(result?.movie.premiered).toBe('1998-05-01')
  })

  it('rejects an explicit IMDb result whose record year differs from the query year', async () => {
    let calls = 0
    const transport: MovieTransport = async (url) => {
      calls++
      if (url === `${META_BASE}/movie/tt7654324.json`)
        return Response.json({ meta: { imdb_id: 'tt7654324', name: 'Late Release', released: '2017-02-01T00:00:00.000Z', year: '2017' } })
      throw new Error(`unexpected request ${url}`)
    }
    const client = createCinemetaClient({ transport })

    await expect(client.lookup(
      { media: { category: 'movie', title: '迟到上映', explicitIds: { imdb: 'tt7654324' }, year: 2016 } },
      { signal: mediaSignal() },
    )).resolves.toBeUndefined()
    const result = await client.lookup(
      { media: { category: 'movie', title: '迟到上映', explicitIds: { imdb: 'tt7654324' } } },
      { signal: mediaSignal() },
    )
    expect(result?.movie.year).toBe('2017')
    expect(calls).toBe(2)
  })

  it('does not accept a different-titled sequel candidate without title evidence', async () => {
    const requests: string[] = []
    const transport: MovieTransport = async (url) => {
      requests.push(url)
      if (url === `${SEARCH_BASE}/movie/top/search=${encodeURIComponent('示例电影2')}.json`)
        return Response.json({ metas: [{ id: 'tt9000010', type: 'movie', name: 'Example Film: Part Two', releaseInfo: '2024' }] })
      if (url === `${SEARCH_BASE}/movie/top/search=${encodeURIComponent('示例电影')}.json`)
        return Response.json({ metas: [{ id: 'tt9000010', type: 'movie', name: 'Example Film: Part Two', releaseInfo: '2024' }] })
      throw new Error(`unexpected request ${url}`)
    }
    const client = createCinemetaClient({ transport })

    await expect(client.lookup(
      { media: { category: 'movie', title: '示例电影2', year: 2024 } },
      { signal: mediaSignal() },
    )).resolves.toBeUndefined()
    await expect(client.lookup(
      { media: { category: 'movie', title: '示例电影' } },
      { signal: mediaSignal() },
    )).resolves.toBeUndefined()
    expect(requests.some(url => url.startsWith(META_BASE))).toBe(false)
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

  it('resolves a Chinese TV title through its English altTitle with the requested season', async () => {
    const requests: string[] = []
    const transport: MovieTransport = async (url) => {
      requests.push(url)
      if (url === `${SEARCH_BASE}/series/top/search=${encodeURIComponent('超市特工')}.json`)
        return Response.json({ metas: [] })
      if (url === `${SEARCH_BASE}/series/top/search=Chuck.json`)
        return Response.json({ metas: [{ id: 'tt0934814', type: 'series', name: 'Chuck', releaseInfo: '2007–2012' }] })
      if (url === `${META_BASE}/series/tt0934814.json`) {
        return Response.json({
          meta: {
            imdb_id: 'tt0934814',
            type: 'series',
            name: 'Chuck',
            released: '2007-09-24T00:00:00.000Z',
            year: '2007–2012',
            videos: [
              { name: 'Chuck Versus the Intersect', season: 1, number: 1 },
              { name: 'Chuck Versus the Ring', season: 2, number: 22 },
              { name: 'Chuck Versus the Pink Slip', season: 3, number: 1 },
            ],
          },
        })
      }
      throw new Error(`unexpected request ${url}`)
    }
    const client = createCinemetaClient({ transport })

    const result = await client.lookup(
      { media: { category: 'tv_episode', title: '超市特工', altTitle: 'Chuck', season: 3, episode: 1 } },
      { signal: mediaSignal() },
    )
    expect(result?.movie).toMatchObject({ kind: 'tvshow', title: 'Chuck', year: '2007' })
    expect(requests).toEqual([
      `${SEARCH_BASE}/series/top/search=${encodeURIComponent('超市特工')}.json`,
      `${SEARCH_BASE}/series/top/search=Chuck.json`,
      `${META_BASE}/series/tt0934814.json`,
    ])

    await expect(client.lookup(
      { media: { category: 'tv_episode', title: '超市特工', altTitle: 'Chuck', season: 4, episode: 1 } },
      { signal: mediaSignal() },
    )).resolves.toBeUndefined()
    expect(requests.filter(url => url.startsWith(META_BASE))).toHaveLength(2)
  })

  it('rejects a requested season when the detail payload has an empty episode list', async () => {
    const transport: MovieTransport = async (url) => {
      if (url.startsWith(`${SEARCH_BASE}/`))
        return Response.json({ metas: [{ id: 'tt7654326', type: 'series', name: 'Empty Episodes', releaseInfo: '2020–2021' }] })
      if (url === `${META_BASE}/series/tt7654326.json`)
        return Response.json({ meta: { imdb_id: 'tt7654326', name: 'Empty Episodes', released: '2020-01-01T00:00:00.000Z', videos: [] } })
      throw new Error(`unexpected request ${url}`)
    }

    await expect(createCinemetaClient({ transport }).lookup(
      { media: { category: 'tv_episode', title: 'Empty Episodes', year: 2020, season: 1, episode: 1 } },
      { signal: mediaSignal() },
    )).resolves.toBeUndefined()
  })

  it('does not pick an indistinguishable title-search candidate based on poster availability', async () => {
    const title = 'Silver Orchard'
    const first = { id: 'tt9000212', type: 'movie', name: title, releaseInfo: '2015' }
    const second = { ...first, id: 'tt9000213', releaseInfo: '2005', poster: 'https://live.metahub.space/poster/sample.jpg' }
    const searches = [first, second]
    const transport: MovieTransport = async (url) => {
      if (url === `${SEARCH_BASE}/movie/top/search=Silver%20Orchard.json`)
        return Response.json({ metas: searches })
      const item = searches.find(({ id }) => url === `${META_BASE}/movie/${id}.json`)
      if (item)
        return Response.json({ meta: { imdb_id: item.id, name: title, year: item.releaseInfo } })
      throw new Error(`unexpected request ${url}`)
    }
    const client = createCinemetaClient({ transport })
    const media = { category: 'movie' as const, title }

    await expect(client.lookup({ media }, { signal: mediaSignal() })).resolves.toBeUndefined()
    const dated = await client.lookup({ media: { ...media, year: 2015 } }, { signal: mediaSignal() })
    expect(dated).toMatchObject({ movie: { uniqueIds: [{ value: first.id }] } })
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
      landscape: { url: 'https://live.metahub.space/background/medium/tt0816692/img' },
      fanart: [{ url: 'https://live.metahub.space/background/medium/tt0816692/img' }],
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

  it('aborts a hanging search transport and propagates the abort reason', async () => {
    let calls = 0
    let started!: () => void
    const transportStarted = new Promise<void>((resolve) => {
      started = resolve
    })
    const transport: MovieTransport = () => {
      calls++
      started()
      return new Promise<Response>(() => {})
    }
    const controller = new AbortController()
    const reason = new DOMException('单源请求超时', 'TimeoutError')
    const pending = createCinemetaClient({ transport }).lookup(
      { media: { category: 'movie', title: 'Hanging Search', year: 2020 } },
      { signal: controller.signal },
    )
    await transportStarted
    controller.abort(reason)
    await expect(pending).rejects.toBe(reason)
    expect(calls).toBe(1)
  })

  it('aborts a hanging meta transport after a successful search', async () => {
    const requests: string[] = []
    let metaStarted!: () => void
    const metaStartedPromise = new Promise<void>((resolve) => {
      metaStarted = resolve
    })
    const transport: MovieTransport = (url) => {
      requests.push(url)
      if (url === `${SEARCH_BASE}/movie/top/search=Hanging%20Meta.json`) {
        return Promise.resolve(Response.json({ metas: [{ id: 'tt7654327', type: 'movie', name: 'Hanging Meta', releaseInfo: '2020' }] }))
      }
      if (url === `${META_BASE}/movie/tt7654327.json`) {
        metaStarted()
        return new Promise<Response>(() => {})
      }
      return Promise.reject(new Error(`unexpected request ${url}`))
    }
    const controller = new AbortController()
    const reason = new DOMException('单源请求超时', 'TimeoutError')
    const pending = createCinemetaClient({ transport }).lookup(
      { media: { category: 'movie', title: 'Hanging Meta', year: 2020 } },
      { signal: controller.signal },
    )
    await metaStartedPromise
    controller.abort(reason)
    await expect(pending).rejects.toBe(reason)
    expect(requests).toEqual([
      `${SEARCH_BASE}/movie/top/search=Hanging%20Meta.json`,
      `${META_BASE}/movie/tt7654327.json`,
    ])
  })

  it('aborts while reading a hanging response body and does not start meta', async () => {
    let calls = 0
    let started!: () => void
    const bodyStarted = new Promise<void>((resolve) => {
      started = resolve
    })
    const response = {
      status: 200,
      ok: true,
      json: () => {
        started()
        return new Promise<unknown>(() => {})
      },
    } as unknown as Response
    const transport: MovieTransport = async () => {
      calls++
      return response
    }
    const controller = new AbortController()
    const reason = new DOMException('单源请求超时', 'TimeoutError')
    const pending = createCinemetaClient({ transport }).lookup(
      { media: { category: 'movie', title: 'Hanging Body', year: 2020 } },
      { signal: controller.signal },
    )
    await bodyStarted
    controller.abort(reason)
    await expect(pending).rejects.toBe(reason)
    expect(calls).toBe(1)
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
      concurrency: { max: 24 },
      pacing: { scope: 'http', foregroundMinIntervalMs: 25, backgroundMinIntervalMs: 25 },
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
    expect(CINEMETA_IMAGE_ORIGIN).toBe('https://live.metahub.space')
  })
})
