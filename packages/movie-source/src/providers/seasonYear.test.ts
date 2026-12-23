import type { MovieTransport } from '../model/types.ts'
import { describe, expect, it, vi } from 'vitest'
import { createAniListClient } from './anilist/client.ts'
import { createBangumiClient } from './bangumi/client.ts'
import { createDoubanClient } from './douban/client.ts'
import { createImdbClient } from './imdb/client.ts'
import { createJavDBClient } from './javdb/client.ts'
import { createJustWatchClient } from './justwatch/client.ts'
import { createTmdbClient } from './tmdb/client.ts'
import { createTvMazeClient } from './tvmaze/client.ts'

function json(data: unknown) {
  return Response.json(data)
}

describe('季号、年份与候选筛选规则', () => {
  it('豆瓣按季号拒绝错季记录，并标记结果季号', async () => {
    const urls: string[] = []
    const transport: MovieTransport = async (url) => {
      urls.push(url)
      if (url.includes('subject_suggest')) {
        return json([
          { id: 's1', title: '示例剧 第一季', sub_title: 'Example Show', year: '2020', type: 'movie', episode: '' },
          { id: 's2', title: '示例剧 第二季', sub_title: 'Example Show', year: '2021', type: 'tv', episode: '' },
        ])
      }
      if (url.includes('/photos'))
        return json({ photos: [] })
      if (url.includes('/rexxar/api/v2/tv/s2')) {
        return json({
          id: 's2',
          title: '示例剧 第二季',
          original_title: 'Example Show',
          year: '2021',
          type: 'tv',
          episodes_count: 10,
          rating: { value: 8.1, max: 10, count: 1000 },
        })
      }
      return json({})
    }

    const result = await createDoubanClient({ transport }).lookup(
      { media: { category: 'tv_episode', title: '示例剧', season: 2, episode: 3 } },
      { signal: new AbortController().signal },
    )
    expect(result?.movie).toMatchObject({ title: '示例剧 第二季', kind: 'tvshow', season: 2 })
    expect(urls.some(url => url.includes('/rexxar/api/v2/tv/s2'))).toBe(true)
    expect(urls.some(url => url.includes('/rexxar/api/v2/tv/s1'))).toBe(false)
  })

  it('豆瓣详情页季号与查询不符时拒绝该记录', async () => {
    const transport: MovieTransport = async (url) => {
      if (url.includes('subject_suggest')) {
        return json([
          { id: 's2', title: '示例剧 第二季', sub_title: 'Example Show', year: '2021', type: 'tv', episode: '' },
        ])
      }
      if (url.includes('/photos'))
        return json({ photos: [] })
      if (url.includes('/rexxar/api/v2/tv/s2')) {
        return json({
          id: 's2',
          title: '示例剧 第一季',
          original_title: 'Example Show Season 1',
          year: '2021',
          type: 'tv',
          episodes_count: 10,
        })
      }
      return json({})
    }

    const result = await createDoubanClient({ transport }).lookup(
      { media: { category: 'tv_episode', title: '示例剧', season: 2 } },
      { signal: new AbortController().signal },
    )
    expect(result).toBeUndefined()
  })

  it('豆瓣接受同季剧集首播年与季记录年跨度，并校验集数存在性', async () => {
    const makeTransport = (episodeCount: number): MovieTransport => async (url) => {
      if (url.includes('subject_suggest')) {
        return json([
          { id: 's3', title: '示例剧 第三季', sub_title: 'Example Show', year: '2019', type: 'tv', episode: '' },
        ])
      }
      if (url.includes('/photos'))
        return json({ photos: [] })
      if (url.includes('/rexxar/api/v2/tv/s3')) {
        return json({
          id: 's3',
          title: '示例剧 第三季',
          original_title: 'Example Show Season 3',
          year: '2019',
          type: 'tv',
          episodes_count: episodeCount,
        })
      }
      return json({})
    }

    const query = { category: 'tv_episode' as const, title: '示例剧', season: 3, year: 2015, episode: 4 }
    const accepted = await createDoubanClient({ transport: makeTransport(8) }).lookup(
      { media: query },
      { signal: new AbortController().signal },
    )
    expect(accepted?.movie).toMatchObject({ title: '示例剧 第三季', season: 3, year: '2019' })

    const rejected = await createDoubanClient({ transport: makeTransport(3) }).lookup(
      { media: query },
      { signal: new AbortController().signal },
    )
    expect(rejected).toBeUndefined()
  })

  it('豆瓣为系列级记录补齐季号并验证集数上限', async () => {
    const makeTransport = (episodeCount: number): MovieTransport => async (url) => {
      if (url.includes('subject_suggest')) {
        return json([
          { id: 'series', title: '示例剧', sub_title: 'Example Show', year: '2019', type: 'movie', episode: '' },
        ])
      }
      if (url.includes('/photos'))
        return json({ photos: [] })
      return json({
        id: 'series',
        title: '示例剧',
        original_title: 'Example Show',
        year: '2019',
        type: 'tv',
        episodes_count: episodeCount,
      })
    }

    const accepted = await createDoubanClient({ transport: makeTransport(20) }).lookup(
      { media: { category: 'tv_episode', title: '示例剧', season: 2, year: 2019, episode: 5 } },
      { signal: new AbortController().signal },
    )
    expect(accepted?.movie).toMatchObject({ title: '示例剧', kind: 'tvshow', season: 2 })

    const rejected = await createDoubanClient({ transport: makeTransport(20) }).lookup(
      { media: { category: 'tv_episode', title: '示例剧', season: 2, year: 2019, episode: 25 } },
      { signal: new AbortController().signal },
    )
    expect(rejected).toBeUndefined()
  })

  it('豆瓣 suggest 有结果但无合格候选时仍回退 Rexxar 搜索', async () => {
    const urls: string[] = []
    const transport: MovieTransport = async (url) => {
      urls.push(url)
      if (url.includes('subject_suggest')) {
        return json([
          { id: 'wrong-year', title: '示例剧', sub_title: 'Example Show', year: '1988', type: 'movie', episode: '' },
        ])
      }
      if (url.includes('/rexxar/api/v2/search/weixin')) {
        return json({
          items: [
            { target_type: 'movie', target: { id: 'old-movie', title: '示例剧', year: '1988' } },
            { target_type: 'tv', target: { id: 'series', title: '示例剧', year: '2020', rating: { value: 7.8 } } },
          ],
        })
      }
      if (url.includes('/photos'))
        return json({ photos: [] })
      if (url.includes('/rexxar/api/v2/tv/series')) {
        return json({
          id: 'series',
          title: '示例剧',
          original_title: 'Example Show',
          year: '2020',
          type: 'tv',
          episodes_count: 12,
        })
      }
      return json({})
    }

    const result = await createDoubanClient({ transport }).lookup(
      { media: { category: 'tv_episode', title: '示例剧', season: 1, year: 2020, episode: 2 } },
      { signal: new AbortController().signal },
    )
    expect(urls.some(url => url.includes('/rexxar/api/v2/search/weixin'))).toBe(true)
    expect(result?.movie).toMatchObject({ title: '示例剧', season: 1, kind: 'tvshow' })
    expect(urls.some(url => url.includes('/rexxar/api/v2/movie/old-movie'))).toBe(false)
  })

  it('imdb 拒绝错季候选，接受同季年差候选并标记季号', async () => {
    const makeTransport = (items: Array<{ id: string, l: string, qid?: string, y?: number }>): MovieTransport => async () => json({ d: items })

    const accepted = await createImdbClient({
      transport: makeTransport([
        { id: 'tt1', l: 'Example Show Season 1', qid: 'tvSeries', y: 2020 },
        { id: 'tt2', l: 'Example Show Season 2', qid: 'tvSeries', y: 2020 },
      ]),
    }).lookup(
      { media: { category: 'tv_episode', title: '示例剧', altTitle: 'Example Show', season: 2, year: 2015, episode: 1 } },
      { signal: new AbortController().signal },
    )
    expect(accepted?.movie).toMatchObject({ title: 'Example Show Season 2', season: 2 })
    expect(accepted?.movie.uniqueIds).toContainEqual(expect.objectContaining({ value: 'tt2' }))

    const rejected = await createImdbClient({
      transport: makeTransport([
        { id: 'tt1', l: 'Example Show Season 1', qid: 'tvSeries', y: 2020 },
      ]),
    }).lookup(
      { media: { category: 'tv_episode', title: '示例剧', altTitle: 'Example Show', season: 2, year: 2015, episode: 1 } },
      { signal: new AbortController().signal },
    )
    expect(rejected).toBeUndefined()
  })

  it('imdb 首个关键词未命中时回退另一个标题关键词', async () => {
    const urls: string[] = []
    const transport: MovieTransport = async (url) => {
      urls.push(url)
      if (url.includes(encodeURIComponent('Example Show')))
        return json({ d: [{ id: 'tt9', l: 'Unrelated Result', qid: 'movie', y: 2020 }] })
      return json({ d: [{ id: 'tt3', l: '示例剧', qid: 'tvSeries', y: 2020 }] })
    }

    const result = await createImdbClient({ transport }).lookup(
      { media: { category: 'tv_episode', title: '示例剧', altTitle: 'Example Show', year: 2020 } },
      { signal: new AbortController().signal },
    )
    expect(urls).toHaveLength(2)
    expect(result?.movie.uniqueIds).toContainEqual(expect.objectContaining({ value: 'tt3' }))
  })

  it('justWatch 选择同季候选、拒绝错季候选并标记季号', async () => {
    const makeTransport = (edges: unknown[]): MovieTransport => async () => json({
      data: { popularTitles: { edges } },
    })

    const accepted = await createJustWatchClient({
      transport: makeTransport([
        {
          node: {
            objectType: 'SHOW',
            content: {
              title: 'Example Show Season 1',
              originalTitle: 'Example Show Season 1',
              originalReleaseYear: 2020,
              scoring: { imdbVotes: 900_000, tmdbPopularity: 90 },
            },
          },
        },
        {
          node: {
            objectType: 'SHOW',
            content: {
              title: 'Example Show Season 2',
              originalTitle: 'Example Show Season 2',
              originalReleaseYear: 2020,
              scoring: { imdbVotes: 100_000, tmdbPopularity: 40 },
            },
          },
        },
      ]),
    }).lookup(
      { media: { category: 'tv_episode', title: 'Example Show', season: 2, year: 2020 } },
      { signal: new AbortController().signal },
    )
    expect(accepted?.movie).toMatchObject({ title: 'Example Show Season 2', kind: 'tvshow', season: 2 })

    const rejected = await createJustWatchClient({
      transport: makeTransport([
        {
          node: {
            objectType: 'SHOW',
            content: {
              title: 'Example Show Season 1',
              originalTitle: 'Example Show Season 1',
              originalReleaseYear: 2020,
              scoring: { imdbVotes: 900_000, tmdbPopularity: 90 },
            },
          },
        },
      ]),
    }).lookup(
      { media: { category: 'tv_episode', title: 'Example Show', season: 2, year: 2020 } },
      { signal: new AbortController().signal },
    )
    expect(rejected).toBeUndefined()
  })

  it('justWatch 接受电视剧同季年差，且无年份时不凭人气接受零分候选', async () => {
    const makeTransport = (payload: unknown): MovieTransport => async () => json(payload)

    const tv = await createJustWatchClient({
      transport: makeTransport({
        data: {
          popularTitles: {
            edges: [{
              node: {
                objectType: 'SHOW',
                content: {
                  title: 'Example Show Season 2',
                  originalTitle: 'Example Show Season 2',
                  originalReleaseYear: 2019,
                  scoring: { imdbVotes: 50_000, tmdbPopularity: 40 },
                },
              },
            }],
          },
        },
      }),
    }).lookup(
      { media: { category: 'tv_episode', title: 'Example Show', season: 2, year: 2024 } },
      { signal: new AbortController().signal },
    )
    expect(tv?.movie).toMatchObject({ title: 'Example Show Season 2', season: 2 })

    const candidatePayload = {
      data: {
        popularTitles: {
          edges: [{
            node: {
              objectType: 'MOVIE',
              content: {
                title: '样例译名',
                originalTitle: 'Sample Film',
                originalReleaseYear: 2024,
                scoring: { imdbVotes: 2_000_000, tmdbPopularity: 90 },
              },
            },
          }],
        },
      },
    }
    const noYear = await createJustWatchClient({ transport: makeTransport(candidatePayload) }).lookup(
      { media: { category: 'movie', title: '样例影片' } },
      { signal: new AbortController().signal },
    )
    expect(noYear).toBeUndefined()

    const withYear = await createJustWatchClient({ transport: makeTransport(candidatePayload) }).lookup(
      { media: { category: 'movie', title: '样例影片', year: 2024 } },
      { signal: new AbortController().signal },
    )
    expect(withYear?.movie.title).toBe('样例译名')
  })

  it('justWatch 首个关键词无结果时改用 altTitle 搜索', async () => {
    const bodies: string[] = []
    const transport: MovieTransport = async (_url, init) => {
      bodies.push(String(init?.body ?? ''))
      if (bodies.length === 1)
        return json({ data: { popularTitles: { edges: [] } } })
      return json({
        data: {
          popularTitles: {
            edges: [{
              node: {
                objectType: 'MOVIE',
                content: {
                  title: 'Example Movie',
                  originalTitle: 'Example Movie',
                  originalReleaseYear: 2024,
                },
              },
            }],
          },
        },
      })
    }

    const result = await createJustWatchClient({ transport }).lookup(
      { media: { category: 'movie', title: '示例电影', altTitle: 'Example Movie', year: 2024 } },
      { signal: new AbortController().signal },
    )
    expect(bodies).toHaveLength(2)
    expect(bodies[1]).toContain('Example Movie')
    expect(result?.movie.title).toBe('Example Movie')
  })

  it('tVmaze 拒绝错季候选、优先同季并标记季号，同时支持关键词回退', async () => {
    const makeTransport = (items: unknown[]): MovieTransport => async () => json(items)
    const accepted = await createTvMazeClient({
      transport: makeTransport([
        { show: { id: 1, name: 'Example Show Season 1', premiered: '2019-01-01' } },
        { show: { id: 2, name: 'Example Show Season 2', premiered: '2019-01-01' } },
      ]),
    }).lookup(
      { media: { category: 'tv_episode', title: '示例剧', altTitle: 'Example Show', season: 2, year: 2024, episode: 1 } },
      { signal: new AbortController().signal },
    )
    expect(accepted?.movie).toMatchObject({ title: 'Example Show Season 2', season: 2 })
    expect(accepted?.movie.uniqueIds).toContainEqual(expect.objectContaining({ value: '2' }))

    const rejected = await createTvMazeClient({
      transport: makeTransport([
        { show: { id: 1, name: 'Example Show Season 1', premiered: '2019-01-01' } },
      ]),
    }).lookup(
      { media: { category: 'tv_episode', title: '示例剧', altTitle: 'Example Show', season: 2, year: 2024, episode: 1 } },
      { signal: new AbortController().signal },
    )
    expect(rejected).toBeUndefined()

    const urls: string[] = []
    const fallback = await createTvMazeClient({
      transport: async (url) => {
        urls.push(url)
        if (url.includes(encodeURIComponent('Example Show')))
          return json([])
        return json([{ show: { id: 3, name: '示例剧', premiered: '2020-01-01' } }])
      },
    }).lookup(
      { media: { category: 'tv_episode', title: '示例剧', altTitle: 'Example Show', year: 2020 } },
      { signal: new AbortController().signal },
    )
    expect(urls).toHaveLength(2)
    expect(fallback?.movie.title).toBe('示例剧')
  })

  it('aniList 拒绝错季与超出集数的候选，并标记季号', async () => {
    const media = (id: number, title: string, episodes: number) => ({
      id,
      format: 'TV',
      title: { romaji: title, english: title, native: title },
      startDate: { year: 2023, month: 1, day: 1 },
      episodes,
    })
    const transport: MovieTransport = async () => json({
      data: {
        Page: {
          media: [
            media(10, 'Example Anime Season 1', 24),
            media(1, 'Example Anime Season 2', 12),
            media(2, 'Example Anime Season 2', 24),
          ],
        },
      },
    })

    const result = await createAniListClient({ transport }).lookup(
      { media: { category: 'anime', title: '示例动画', altTitle: 'Example Anime', season: 2, episode: 13, year: 2024 } },
      { signal: new AbortController().signal },
    )
    expect(result?.movie).toMatchObject({ title: 'Example Anime Season 2', season: 2 })
    expect(result?.movie.uniqueIds).toContainEqual(expect.objectContaining({ value: '2' }))
  })

  it('aniList 首个候选关键词无结果时继续尝试下一个', async () => {
    const searches: string[] = []
    const transport: MovieTransport = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { variables?: { search?: string } }
      searches.push(body.variables?.search ?? '')
      if (searches.length === 1)
        return json({ data: { Page: { media: [] } } })
      return json({
        data: {
          Page: {
            media: [{
              id: 5,
              format: 'TV',
              title: { romaji: 'Example Anime', english: 'Example Anime', native: '例のアニメ' },
              startDate: { year: 2023, month: 1, day: 1 },
              episodes: 12,
            }],
          },
        },
      })
    }

    const result = await createAniListClient({ transport }).lookup(
      { media: { category: 'anime', title: 'Example Anime', altTitle: 'Missing Keyword', year: 2023 } },
      { signal: new AbortController().signal },
    )
    expect(searches).toEqual(['Missing Keyword', 'Example Anime'])
    expect(result?.movie.uniqueIds).toContainEqual(expect.objectContaining({ value: '5' }))
  })

  it('bangumi 拒绝错季与超出集数的候选，并标记季号', async () => {
    const transport: MovieTransport = async () => json({
      data: [
        { id: 1, type: 2, name: '示例动画 第一季', name_cn: '示例动画 第一季', date: '2020-01-01', eps: 24 },
        { id: 2, type: 2, name: '示例动画 第二季', name_cn: '示例动画 第二季', date: '2021-01-01', eps: 12 },
        { id: 3, type: 2, name: '示例动画 第二季', name_cn: '示例动画 第二季', date: '2021-01-01', eps: 24 },
      ],
    })

    const result = await createBangumiClient({ transport }).lookup(
      { media: { category: 'anime', title: '示例动画', season: 2, episode: 13, year: 2020 } },
      { signal: new AbortController().signal },
    )
    expect(result?.movie).toMatchObject({ title: '示例动画 第二季', season: 2 })
    expect(result?.movie.uniqueIds).toContainEqual(expect.objectContaining({ value: '3' }))
  })

  it('bangumi 首个关键词无结果时继续尝试 altTitle', async () => {
    const keywords: string[] = []
    const transport: MovieTransport = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { keyword?: string }
      keywords.push(body.keyword ?? '')
      if (keywords.length === 1)
        return json({ data: [] })
      return json({
        data: [{ id: 9, type: 2, name: 'Example Anime', name_cn: '示例动画', date: '2023-01-01', eps: 12 }],
      })
    }

    const result = await createBangumiClient({ transport }).lookup(
      { media: { category: 'anime', title: '不存在标题', altTitle: 'Example Anime', year: 2023 } },
      { signal: new AbortController().signal },
    )
    expect(keywords).toEqual(['不存在标题', 'Example Anime'])
    expect(result?.movie.uniqueIds).toContainEqual(expect.objectContaining({ value: '9' }))
  })

  it('tMDB 年份过滤无结果时无年份重试，并校验季号与集数、标记季号', async () => {
    const urls: string[] = []
    const transport: MovieTransport = async (url) => {
      urls.push(url)
      if (url.includes('/3/search/tv')) {
        if (url.includes('first_air_date_year=2024'))
          return json({ results: [], total_pages: 1 })
        return json({
          results: [{ id: 7, name: 'Example Show', original_name: 'Example Show', first_air_date: '2019-01-01' }],
          total_pages: 1,
        })
      }
      return json({
        id: 7,
        name: 'Example Show',
        original_name: 'Example Show',
        first_air_date: '2019-01-01',
        number_of_episodes: 20,
        seasons: [
          { season_number: 1, episode_count: 10 },
          { season_number: 2, episode_count: 10 },
        ],
        vote_average: 8,
        vote_count: 5,
      })
    }

    const client = createTmdbClient({ getToken: () => 'mock-token', transport })
    const result = await client.findMovie(
      { title: 'Example Show', year: '2024', mediaType: 'tv', season: 2, episode: 3 },
      new AbortController().signal,
    )
    expect(result?.movie).toMatchObject({ kind: 'tvshow', title: 'Example Show', season: 2, year: '2019' })
    expect(urls).toHaveLength(3)
    expect(urls[0]).toContain('first_air_date_year=2024')
    expect(urls[1]).not.toContain('first_air_date_year=2024')

    const exceedingTransport: MovieTransport = async (url) => {
      if (url.includes('/3/search/tv')) {
        return json({
          results: [{ id: 7, name: 'Example Show', original_name: 'Example Show', first_air_date: '2019-01-01' }],
          total_pages: 1,
        })
      }
      return json({
        id: 7,
        name: 'Example Show',
        original_name: 'Example Show',
        first_air_date: '2019-01-01',
        number_of_episodes: 20,
        seasons: [
          { season_number: 1, episode_count: 10 },
          { season_number: 2, episode_count: 10 },
        ],
      })
    }
    const rejected = await createTmdbClient({ getToken: () => 'mock-token', transport: exceedingTransport }).findMovie(
      { title: 'Example Show', year: '2019', mediaType: 'tv', season: 2, episode: 11 },
      new AbortController().signal,
    )
    expect(rejected).toBeUndefined()
  })

  it('javDB 宽松模式按期望番号从多条搜索结果中选择对应条目', () => {
    const db = createJavDBClient({ baseUrl: 'https://db.example.test', transport: vi.fn() })
    const html = `
      <div class="movie-list">
        <div class="item"><a href="/v/other"><span class="uid">ZZZ-999</span></a></div>
        <div class="item"><a href="/v/wanted"><span class="uid">TST-123</span></a></div>
      </div>
    `
    expect(db.getDetailUrl(html, false, 'TST-123')).toBe('https://db.example.test/v/wanted')
  })

  it('正常含通用词的片名仍可匹配，泛化剪辑片名不会误配', async () => {
    const transport: MovieTransport = async (url) => {
      if (url.includes(encodeURIComponent('记忆片段'))) {
        return json({ d: [{ id: 'tt11', l: '记忆片段', qid: 'movie', y: 2020 }] })
      }
      return json({ d: [{ id: 'tt12', l: '无关影片', qid: 'movie', y: 2020 }] })
    }
    const client = createImdbClient({ transport })
    const normal = await client.lookup(
      { media: { category: 'movie', title: '记忆片段', year: 2020 } },
      { signal: new AbortController().signal },
    )
    expect(normal?.movie.title).toBe('记忆片段')

    const generic = await client.lookup(
      { media: { category: 'movie', title: '电影片段', year: 2020 } },
      { signal: new AbortController().signal },
    )
    expect(generic).toBeUndefined()
  })
})
