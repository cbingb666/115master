import type { MovieTransport } from '../model/types.ts'
import type { MediaLookupQuery } from './types.ts'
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

  it('豆瓣在 title 无合格候选时继续用 altTitle 命中精确年份剧集记录', async () => {
    const requested: string[] = []
    const transport: MovieTransport = async (url) => {
      const decoded = decodeURIComponent(url)
      requested.push(decoded)
      if (url.includes('subject_suggest')) {
        if (decoded.includes('q=TianDao')) {
          return json([
            { id: 'wrong-year', title: 'TianDao', sub_title: '', year: '2010', type: 'tv', episode: '' },
          ])
        }
        if (decoded.includes('q=天道')) {
          return json([
            { id: 'td', title: '天道', sub_title: 'Tian Dao', year: '2006', type: 'tv', episode: '' },
          ])
        }
        return json([])
      }
      if (url.includes('/photos'))
        return json({ photos: [] })
      if (url.includes('/rexxar/api/v2/tv/td')) {
        return json({
          id: 'td',
          title: '天道',
          original_title: 'Tian Dao',
          year: '2006',
          type: 'tv',
          episodes_count: 24,
        })
      }
      return json({})
    }

    const result = await createDoubanClient({ transport }).lookup(
      { media: { category: 'tv_episode', title: 'TianDao', altTitle: '天道', year: 2006, season: 1, episode: 1 } },
      { signal: new AbortController().signal },
    )
    expect(result?.movie).toMatchObject({ title: '天道', kind: 'tvshow', season: 1 })
    expect(requested.some(url => url.includes('q=TianDao'))).toBe(true)
    expect(requested.some(url => url.includes('q=天道'))).toBe(true)
    expect(requested.some(url => url.includes('wrong-year'))).toBe(false)
  })

  it('豆瓣纯中文无年份查询经 weixin 精确标题可命中，但拒绝仅共享长前缀的异译名', async () => {
    const makeTransport = (candidateTitle: string): MovieTransport => async (url) => {
      if (url.includes('subject_suggest'))
        return json([])
      if (url.includes('/rexxar/api/v2/search/weixin')) {
        return json({
          items: [
            { target_type: 'tv', target: { id: 'candidate', title: candidateTitle, year: '2022' } },
          ],
        })
      }
      if (url.includes('/photos'))
        return json({ photos: [] })
      if (url.includes('/rexxar/api/v2/tv/candidate')) {
        return json({
          id: 'candidate',
          title: candidateTitle,
          original_title: 'Example Cabinet',
          year: '2022',
          type: 'tv',
          episodes_count: 8,
        })
      }
      return json({})
    }
    const signal = new AbortController().signal
    const query = { category: 'tv_episode' as const, title: '示例导演之秘柜', season: 1, episode: 1 }

    const exact = await createDoubanClient({ transport: makeTransport('示例导演之秘柜') }).lookup(
      { media: query },
      { signal },
    )
    expect(exact?.movie).toMatchObject({ title: '示例导演之秘柜', kind: 'tvshow', season: 1 })

    const variant = await createDoubanClient({ transport: makeTransport('示例导演的奇想') }).lookup(
      { media: query },
      { signal },
    )
    expect(variant).toBeUndefined()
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

  it('tMDB 年份过滤无结果时仅在同一季标记记录上无年份重试，并拒绝跨季与无季标记错年', async () => {
    const urls: string[] = []
    const transport: MovieTransport = async (url) => {
      urls.push(url)
      if (url.includes('/3/search/tv')) {
        if (url.includes('first_air_date_year=2024'))
          return json({ results: [], total_pages: 1 })
        return json({
          results: [{ id: 7, name: 'Example Show Season 2', original_name: 'Example Show Season 2', first_air_date: '2019-01-01' }],
          total_pages: 1,
        })
      }
      return json({
        id: 7,
        name: 'Example Show Season 2',
        original_name: 'Example Show Season 2',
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
      { title: 'Example Show Season 2', year: '2024', mediaType: 'tv', season: 2, episode: 3 },
      new AbortController().signal,
    )
    expect(result?.movie).toMatchObject({ kind: 'tvshow', title: 'Example Show Season 2', season: 2, year: '2019' })
    expect(urls).toHaveLength(3)
    expect(urls[0]).toContain('first_air_date_year=2024')
    expect(urls[1]).not.toContain('first_air_date_year=2024')

    const noSeasonUrls: string[] = []
    const noSeasonTransport: MovieTransport = async (url) => {
      noSeasonUrls.push(url)
      if (url.includes('/3/search/tv')) {
        if (url.includes('first_air_date_year=2024'))
          return json({ results: [], total_pages: 1 })
        return json({
          results: [{ id: 8, name: 'Example Show', original_name: 'Example Show', first_air_date: '2019-01-01' }],
          total_pages: 1,
        })
      }
      return json({
        id: 8,
        name: 'Example Show',
        original_name: 'Example Show',
        first_air_date: '2019-01-01',
        seasons: [{ season_number: 2, episode_count: 10 }],
      })
    }
    const wrongYear = await createTmdbClient({ getToken: () => 'mock-token', transport: noSeasonTransport }).findMovie(
      { title: 'Example Show', year: '2024', mediaType: 'tv', season: 2, episode: 3 },
      new AbortController().signal,
    )
    expect(wrongYear).toBeUndefined()
    expect(noSeasonUrls.some(url => url.includes('/3/tv/8'))).toBe(false)

    const missingDateTransport: MovieTransport = async (url) => {
      if (url.includes('/3/search/tv')) {
        return json({
          results: [{ id: 10, name: 'Example Show', original_name: 'Example Show' }],
          total_pages: 1,
        })
      }
      return json({
        id: 10,
        name: 'Example Show',
        original_name: 'Example Show',
        seasons: [{ season_number: 2, episode_count: 10 }],
      })
    }
    const missingDate = await createTmdbClient({ getToken: () => 'mock-token', transport: missingDateTransport }).findMovie(
      { title: 'Example Show', year: '2020', mediaType: 'tv', season: 2, episode: 3 },
      new AbortController().signal,
    )
    expect(missingDate?.movie).toMatchObject({ kind: 'tvshow', title: 'Example Show', season: 2 })

    const wrongSeasonTransport: MovieTransport = async (url) => {
      if (url.includes('/3/search/tv')) {
        return json({
          results: [{ id: 9, name: 'Example Show', original_name: 'Example Show', first_air_date: '2019-01-01' }],
          total_pages: 1,
        })
      }
      return json({
        id: 9,
        name: 'Example Show',
        original_name: 'Example Show',
        first_air_date: '2019-01-01',
        seasons: [{ season_number: 1, episode_count: 10 }],
      })
    }
    const wrongSeason = await createTmdbClient({ getToken: () => 'mock-token', transport: wrongSeasonTransport }).findMovie(
      { title: 'Example Show', year: '2019', mediaType: 'tv', season: 2, episode: 3 },
      new AbortController().signal,
    )
    expect(wrongSeason).toBeUndefined()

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

  it('豆瓣按显式季号与查询标题季号拒绝后季或错季记录', async () => {
    const detailUrls: string[] = []
    const makeTransport = (items: unknown[]): MovieTransport => async (url) => {
      if (url.includes('subject_suggest'))
        return json(items)
      if (url.includes('/photos'))
        return json({ photos: [] })
      if (url.includes('/rexxar/api/v2/search/weixin'))
        return json({ items: [] })
      detailUrls.push(url)
      if (url.includes('/rexxar/api/v2/tv/s6')) {
        return json({
          id: 's6',
          title: '示例剧 第六季',
          original_title: 'Example Show',
          year: '2022',
          type: 'tv',
          episodes_count: 10,
        })
      }
      return json({
        id: 's5',
        title: '示例剧 第五季',
        original_title: 'Example Show',
        year: '2020',
        type: 'tv',
        episodes_count: 10,
      })
    }
    const signal = new AbortController().signal

    const wrongSeason = await createDoubanClient({
      transport: makeTransport([
        { id: 's6', title: '示例剧 第六季', sub_title: 'Example Show', year: '2022', type: 'tv', episode: '' },
      ]),
    }).lookup(
      { media: { category: 'tv_episode', title: '示例剧', season: 5 } },
      { signal },
    )
    expect(wrongSeason).toBeUndefined()
    expect(detailUrls).toHaveLength(0)

    const viaTitleSeason = await createDoubanClient({
      transport: makeTransport([
        { id: 's6', title: '示例剧 第六季', sub_title: 'Example Show', year: '2022', type: 'tv', episode: '' },
      ]),
    }).lookup(
      { media: { category: 'tv_episode', title: '示例剧 第五季' } },
      { signal },
    )
    expect(viaTitleSeason).toBeUndefined()

    const firstSeasonRejected = await createDoubanClient({
      transport: makeTransport([
        { id: 's6', title: '示例剧 第二季', sub_title: 'Example Show', year: '2020', type: 'tv', episode: '' },
      ]),
    }).lookup(
      { media: { category: 'tv_episode', title: '示例剧', season: 1 } },
      { signal },
    )
    expect(firstSeasonRejected).toBeUndefined()

    const accepted = await createDoubanClient({
      transport: makeTransport([
        { id: 's5', title: '示例剧 第五季', sub_title: 'Example Show', year: '2020', type: 'tv', episode: '' },
      ]),
    }).lookup(
      { media: { category: 'tv_episode', title: '示例剧 第五季' } },
      { signal },
    )
    expect(accepted?.movie).toMatchObject({ title: '示例剧 第五季', season: 5, kind: 'tvshow' })
  })

  it('imdb 严格年份拒绝错年候选，仅同季标记记录放行', async () => {
    const makeTransport = (items: unknown[]): MovieTransport => async () => json({ d: items })
    const signal = new AbortController().signal

    const wrongYear = await createImdbClient({
      transport: makeTransport([{ id: 'tt1', l: 'Example Show', qid: 'tvSeries', y: 2008 }]),
    }).lookup(
      { media: { category: 'tv_episode', title: '示例剧', altTitle: 'Example Show', season: 1, year: 2006 } },
      { signal },
    )
    expect(wrongYear).toBeUndefined()

    const wrongMovieYear = await createImdbClient({
      transport: makeTransport([{ id: 'tt2', l: 'Example Film', qid: 'movie', y: 2008 }]),
    }).lookup(
      { media: { category: 'movie', title: 'Example Film', year: 2006 } },
      { signal },
    )
    expect(wrongMovieYear).toBeUndefined()

    const sameSeasonMarker = await createImdbClient({
      transport: makeTransport([{ id: 'tt3', l: 'Example Show Season 1', qid: 'tvSeries', y: 2008 }]),
    }).lookup(
      { media: { category: 'tv_episode', title: '示例剧', altTitle: 'Example Show', season: 1, year: 2006 } },
      { signal },
    )
    expect(sameSeasonMarker?.movie).toMatchObject({ title: 'Example Show Season 1', season: 1, year: '2008' })

    const exactSeriesYear = await createImdbClient({
      transport: makeTransport([{ id: 'tt4', l: 'Example Show', qid: 'tvSeries', y: 2006 }]),
    }).lookup(
      { media: { category: 'tv_episode', title: '示例剧', altTitle: 'Example Show', season: 1, year: 2006 } },
      { signal },
    )
    expect(exactSeriesYear?.movie).toMatchObject({ title: 'Example Show', season: 1, year: '2006' })
  })

  it('aniList 与 bangumi 拒绝仅错季候选，bangumi 无年份中文片名可精确命中', async () => {
    const signal = new AbortController().signal
    const aniList = await createAniListClient({
      transport: async () => json({
        data: {
          Page: {
            media: [{
              id: 10,
              format: 'TV',
              title: { romaji: 'Example Anime Season 1', english: 'Example Anime Season 1', native: '例のアニメ' },
              startDate: { year: 2020, month: 1, day: 1 },
              episodes: 24,
            }],
          },
        },
      }),
    }).lookup(
      { media: { category: 'anime', title: '示例动画', altTitle: 'Example Anime', season: 2, year: 2020 } },
      { signal },
    )
    expect(aniList).toBeUndefined()

    const bangumiWrongSeason = await createBangumiClient({
      transport: async () => json({
        data: [{ id: 1, type: 2, name: 'Example Anime Season 1', name_cn: '示例动画 第一季', date: '2020-01-01', eps: 24 }],
      }),
    }).lookup(
      { media: { category: 'anime', title: '示例动画', altTitle: 'Example Anime', season: 2, year: 2020 } },
      { signal },
    )
    expect(bangumiWrongSeason).toBeUndefined()

    const bangumiYearless = await createBangumiClient({
      transport: async () => json({
        data: [{ id: 2, type: 6, name: 'Example Show', name_cn: '示例剧', date: '2022-01-01', eps: 12 }],
      }),
    }).lookup(
      { media: { category: 'tv_episode', title: '示例剧', season: 1 } },
      { signal },
    )
    expect(bangumiYearless?.movie).toMatchObject({ title: '示例剧', originalTitle: 'Example Show', season: 1, year: '2022' })

    const bangumiWeakYearless = await createBangumiClient({
      transport: async () => json({
        data: [{ id: 3, type: 6, name: 'Large Example Show', name_cn: '大型示例剧', date: '2022-01-01', eps: 12 }],
      }),
    }).lookup(
      { media: { category: 'tv_episode', title: '示例剧' } },
      { signal },
    )
    expect(bangumiWeakYearless).toBeUndefined()
  })

  it('bangumi 仅在 CJK 异译名门控满足且类型年份兼容时兜底命中剧集候选', async () => {
    const signal = new AbortController().signal
    const query = { category: 'tv_episode' as const, title: '吉尔莫·德尔·托罗之珍奇柜', season: 1 }
    const cabinet = {
      id: 396417,
      type: 6,
      name: 'Guillermo del Toro\'s Cabinet of Curiosities',
      name_cn: '吉尔莫·德尔·托罗的奇思妙想',
      date: '2022-10-25',
      eps: 8,
      total_episodes: 8,
    }
    const pinocchio = {
      id: 410944,
      type: 2,
      name: 'Guillermo del Toro\'s Pinocchio',
      name_cn: '吉尔莫·德尔·托罗的匹诺曹',
      date: '2022-11-11',
      eps: 1,
      total_episodes: 1,
    }
    const lookup = (items: unknown[], media: MediaLookupQuery = query) =>
      createBangumiClient({ transport: async () => json({ data: items }) }).lookup(
        { media },
        { signal },
      )

    const accepted = await lookup([pinocchio, cabinet])
    expect(accepted?.movie).toMatchObject({
      title: '吉尔莫·德尔·托罗的奇思妙想',
      originalTitle: 'Guillermo del Toro\'s Cabinet of Curiosities',
      kind: 'tvshow',
      season: 1,
      year: '2022',
    })
    expect(accepted?.movie.uniqueIds).toContainEqual(expect.objectContaining({ value: '396417' }))

    // 同前缀其他译名电影（Jaccard < 0.5 且类型不符）拒绝
    expect(await lookup([pinocchio])).toBeUndefined()
    // 共享前缀但字符集合相似度不足的无关剧集拒绝
    expect(await lookup([{
      ...cabinet,
      id: 500001,
      name_cn: '吉尔莫·德尔·托罗的午夜怪谈',
    }])).toBeUndefined()
    // 年份冲突仍按严格年份拒绝
    expect(await lookup([cabinet], { ...query, year: 2023 })).toBeUndefined()
    // 类别/类型不兼容或类型缺失不得走模糊
    expect(await lookup([{ ...cabinet, type: 2 }])).toBeUndefined()
    expect(await lookup([{ ...cabinet, type: undefined }])).toBeUndefined()
    expect(await lookup([cabinet], { category: 'movie', title: query.title })).toBeUndefined()
    // 候选年份缺失不得走模糊
    expect(await lookup([{ ...cabinet, date: null }])).toBeUndefined()
  })

  it('imdb 严格年份与季号下保留正确的英文副标题匹配', async () => {
    const signal = new AbortController().signal
    const lookup = (items: unknown[], media: MediaLookupQuery) =>
      createImdbClient({ transport: async () => json({ d: items }) }).lookup(
        { media },
        { signal },
      )

    const family = await lookup(
      [{ id: 'tt10', l: 'Example House', qid: 'tvSeries', y: 2022 }],
      { category: 'tv_episode', title: '示例家族', altTitle: 'Example House', season: 1, episode: 1, year: 2022 },
    )
    expect(family?.movie).toMatchObject({ title: 'Example House', season: 1, year: '2022' })

    const lawyer = await lookup(
      [{ id: 'tt11', l: 'Example Lawyer', qid: 'tvSeries', y: 2015 }],
      { category: 'tv_episode', title: '示例律师', altTitle: 'Example Lawyer', season: 5, episode: 1, year: 2015 },
    )
    expect(lawyer?.movie).toMatchObject({ title: 'Example Lawyer', season: 5, year: '2015' })

    const cartel = await lookup(
      [{ id: 'tt12', l: 'Example Cartel', qid: 'tvSeries', y: 2018 }],
      { category: 'tv_episode', title: '示例毒枭', altTitle: 'Example Cartel', season: 1, episode: 1, year: 2018 },
    )
    expect(cartel?.movie).toMatchObject({ title: 'Example Cartel', season: 1, year: '2018' })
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
