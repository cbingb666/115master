import { describe, expect, it, vi } from 'vitest'
import { tmdbQuery } from '../../identify/tmdbQuery.ts'
import { createTmdbClient } from './client.ts'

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
})
