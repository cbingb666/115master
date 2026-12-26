import { tmdbQuery } from '@115master/movie-code'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isScraperError } from '../../model/errors.ts'
import { createTmdbClient } from './client.ts'

afterEach(() => {
  vi.useRealTimers()
})

const film = { id: 42, release_date: '2024-01-03', title: '雾港来信', original_title: 'Mist Harbor' }

describe('tMDB provider', () => {
  it('supports bilingual search, translation verification, and standard NfoMovie output with tmdb uniqueId', async () => {
    const query = tmdbQuery('海岸来客.Coast Visitor (2024) - 1080p.WEB-DL.mkv')!
    const item = { ...film, title: '海边访客', original_title: '海の客', vote_average: 7.8, vote_count: 15, poster_path: '/poster.jpg' }
    const transport = vi.fn()
      .mockResolvedValueOnce(Response.json({ results: [] }))
      .mockResolvedValueOnce(Response.json({ results: [{ ...item, title: 'Coast Visitor' }] }))
      .mockResolvedValueOnce(Response.json({
        ...item,
        translations: { translations: [{ iso_639_1: 'en', data: { title: 'Coast Visitor' } }] },
      }))

    const client = createTmdbClient({ getToken: () => 'mock-token', transport })
    const result = await client.findMovie(query, new AbortController().signal)
    expect(result).toMatchObject({
      provider: { id: 'TMDB', name: 'TMDB', detailUrl: 'https://www.themoviedb.org/movie/42' },
      sources: ['TMDB'],
      movie: {
        kind: 'movie',
        uniqueIds: [{ type: 'tmdb', value: '42', default: true }],
        title: '海边访客',
        year: '2024',
        ratings: [{ name: 'TMDB', value: 7.8, max: 10 }],
        art: { poster: { url: 'https://image.tmdb.org/t/p/w500/poster.jpg' } },
      },
    })
  })

  it.each([true, false])('returns only verified TMDB collection members (catalogue: %s)', async (available) => {
    const summary = { id: 5, name: '港湾系列' }
    const transport = vi.fn()
      .mockResolvedValueOnce(Response.json({ ...film, belongs_to_collection: summary }))
      .mockResolvedValueOnce(available
        ? Response.json({ ...summary, parts: [film, { id: 41, title: '雾港初遇', release_date: '2020-01-01' }] })
        : new Response(null, { status: 404 }))
    const client = createTmdbClient({ getToken: () => 'mock-token', transport })

    const result = await client.findMovie({ id: 42 }, new AbortController().signal)
    expect(transport.mock.calls[1]?.[0]).toContain('/3/collection/5?')
    expect(result?.movie.collection).toEqual({
      id: '5',
      name: '港湾系列',
      ...(available ? { members: [{ tmdbId: '41', title: '雾港初遇' }, { tmdbId: '42', title: film.title }] } : {}),
    })
  })

  it('stops cleanly when token disappears mid-flight and hides sensitive errors', async () => {
    let token: string | undefined = 'tok-1'
    const transport = vi.fn()
      .mockImplementationOnce(async () => {
        token = undefined
        return Response.json({ results: [film] })
      })
      .mockRejectedValueOnce(new Error('sensitive-token-leak'))

    const client = createTmdbClient({ getToken: () => token, transport })
    expect(await client.findMovie({ title: film.title }, new AbortController().signal)).toBeUndefined()

    token = 'tok-2'
    await expect(client.findMovie({ id: 42 }, new AbortController().signal)).rejects.toThrow(/^TMDB 查询失败，请稍后重试或检查访问令牌。$/)
  })

  it('supports TMDB TV search and detail API and avoids redundant second search hop when first hit is unique', async () => {
    const query = tmdbQuery('庆余年.S01E02.2019.1080p.mkv')!
    const transport = vi.fn()
      .mockResolvedValueOnce(Response.json({
        results: [{ id: 95826, name: '庆余年', original_name: '庆余年', first_air_date: '2019-11-26' }],
        total_pages: 1,
      }))
      .mockResolvedValueOnce(Response.json({
        id: 95826,
        name: '庆余年',
        original_name: '庆余年',
        first_air_date: '2019-11-26',
        overview: '范闲初入京都的故事',
        episode_run_time: [46],
        vote_average: 8.2,
        vote_count: 150,
        poster_path: '/qyn.jpg',
        external_ids: { imdb_id: 'tt11398736' },
      }))

    const client = createTmdbClient({ getToken: () => 'mock-token', transport })
    const result = await client.findMovie(query, new AbortController().signal)
    expect(transport).toHaveBeenCalledTimes(2)
    expect(transport.mock.calls[0]?.[0]).toContain('/3/search/tv?')
    expect(transport.mock.calls[1]?.[0]).toContain('/3/tv/95826?')
    expect(result).toMatchObject({
      provider: { id: 'TMDB', detailUrl: 'https://www.themoviedb.org/tv/95826' },
      movie: {
        kind: 'tvshow',
        title: '庆余年',
        year: '2019',
        runtime: 46,
        uniqueIds: [
          { type: 'tmdb', value: '95826', default: true },
          { type: 'imdb', value: 'tt11398736', default: false },
        ],
      },
    })
  })

  it('throws rate_limited ScraperError with clamped retryAt on HTTP 429 + Retry-After', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const transport = vi.fn()
      .mockResolvedValueOnce(new Response('', { status: 429, headers: { 'Retry-After': '45' } }))
      .mockResolvedValueOnce(new Response('', { status: 429, headers: { 'Retry-After': '7200' } }))

    const client = createTmdbClient({ getToken: () => 'mock-token', transport })

    await expect(client.findMovie({ id: 42 }, new AbortController().signal)).rejects.toSatisfy((error: unknown) => (
      isScraperError(error, 'rate_limited')
      && error.httpStatus === 429
      && error.retryAt === Date.now() + 45_000
    ))

    await expect(client.findMovie({ id: 42 }, new AbortController().signal)).rejects.toSatisfy((error: unknown) => (
      isScraperError(error, 'rate_limited')
      && error.httpStatus === 429
      && error.retryAt === Date.now() + 5 * 60_000
    ))
  })
})
