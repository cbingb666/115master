import type { MovieTransport } from '../model/types.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isScraperError } from '../model/errors.ts'
import { DOUBAN_IMAGE_REFERER } from '../registry/index.ts'
import { createAniListClient } from './anilist/client.ts'
import { createBangumiClient } from './bangumi/client.ts'
import { createDoubanClient, DOUBAN_WEIXIN_FALLBACK_COOLDOWN_MS } from './douban/client.ts'
import { createImdbClient } from './imdb/client.ts'
import { createJustWatchClient } from './justwatch/client.ts'
import { createTvMazeClient } from './tvmaze/client.ts'

afterEach(() => {
  vi.useRealTimers()
})

describe('key-free media providers', () => {
  it('douban uses Suggest + Rexxar with Referer, filters signed URLs, and maps 418/302 to challenge', async () => {
    const calls: Array<{ url: string, referer?: string, credentials?: RequestCredentials }> = []
    const transport: MovieTransport = async (url, init) => {
      const headers = new Headers(init?.headers)
      calls.push({ url, referer: headers.get('referer') ?? undefined, credentials: init?.credentials })
      if (url.includes('subject_suggest')) {
        return Response.json([
          { id: '1889243', title: '星际穿越', sub_title: 'Interstellar', year: '2014', type: 'movie', episode: '' },
        ])
      }
      if (url.includes('/photos')) {
        return Response.json({
          photos: [
            { image: { large: { url: 'https://img1.doubanio.com/view/photo/l/public/p2206088801.jpg' } } },
            { image: { large: { url: 'https://qnmob3-sign.doubanio.com/photo/signed.jpg?auth_key=expired' } } },
          ],
        })
      }
      return Response.json({
        id: '1889243',
        title: '星际穿越',
        original_title: 'Interstellar',
        year: '2014',
        pubdate: ['2014-11-12(中国大陆)'],
        durations: ['169分钟'],
        intro: '近未来的地球黄沙遍野',
        genres: ['剧情', '科幻'],
        countries: ['美国'],
        rating: { value: 9.4, max: 10, count: 2000000 },
        pic: { large: 'https://img3.doubanio.com/view/photo/s_ratio_poster/public/p2614988097.jpg' },
        directors: [{ name: '克里斯托弗·诺兰' }],
        actors: [{ name: '马修·麦康纳', character: '库珀', avatar: { normal: 'https://img2.doubanio.com/view/celebrity/s_ratio_celebrity/public/p1392653727.jpg' } }],
      })
    }

    const client = createDoubanClient({ transport })
    const result = await client.lookup(
      { media: { category: 'movie', title: '星际穿越', altTitle: 'Interstellar', year: 2014 } },
      { signal: new AbortController().signal },
    )

    expect(result).toMatchObject({
      provider: { id: 'Douban', name: '豆瓣', detailUrl: 'https://movie.douban.com/subject/1889243/' },
      sources: ['Douban'],
      movie: {
        kind: 'movie',
        title: '星际穿越',
        originalTitle: 'Interstellar',
        year: '2014',
        premiered: '2014-11-12',
        runtime: 169,
        plot: '近未来的地球黄沙遍野',
        uniqueIds: [{ type: 'douban', value: '1889243', default: true }],
        ratings: [{ name: '豆瓣', value: 9.4, max: 10, votes: 2000000, default: true }],
        art: {
          poster: { url: 'https://img3.doubanio.com/view/photo/s_ratio_poster/public/p2614988097.jpg', referer: DOUBAN_IMAGE_REFERER },
          fanart: [{ url: 'https://img1.doubanio.com/view/photo/l/public/p2206088801.jpg', referer: DOUBAN_IMAGE_REFERER }],
        },
      },
    })
    expect(calls.every(c => c.credentials === 'omit')).toBe(true)
    expect(calls[1]?.referer).toBe('https://m.douban.com/movie/subject/1889243/')

    const blockedClient = createDoubanClient({
      transport: async () => new Response('', { status: 418 }),
    })
    await expect(
      blockedClient.lookup({ media: { category: 'movie', title: '星际穿越' } }, { signal: new AbortController().signal }),
    ).rejects.toSatisfy(error => isScraperError(error, 'challenge'))
  })

  it('justWatch resolves single-hop GraphQL with dual ratings, external IDs, and image templates', async () => {
    const transport: MovieTransport = async (_url, init) => {
      expect(init?.credentials).toBe('omit')
      return Response.json({
        data: {
          popularTitles: {
            edges: [
              {
                node: {
                  id: 'tm157336',
                  objectId: 157336,
                  objectType: 'MOVIE',
                  content: {
                    title: '星際啟示錄',
                    originalTitle: 'Interstellar',
                    originalReleaseYear: 2014,
                    runtime: 169,
                    shortDescription: '探索虫洞拯救人类的故事',
                    fullPath: '/hk/movie/interstellar',
                    posterUrl: '/poster/12345/{profile}',
                    backdrops: [{ backdropUrl: '/backdrop/67890/{profile}' }],
                    scoring: { imdbScore: 8.7, imdbVotes: 2200000, tmdbScore: 8.4, tmdbPopularity: 120 },
                    externalIds: { imdbId: 'tt0816692', tmdbId: '157336' },
                    genres: [{ translation: '科幻' }],
                    credits: [
                      { name: 'Christopher Nolan', role: 'DIRECTOR' },
                      { name: 'Matthew McConaughey', role: 'ACTOR', characterName: 'Cooper' },
                    ],
                  },
                },
              },
            ],
          },
        },
      })
    }

    const client = createJustWatchClient({ transport })
    const result = await client.lookup(
      { media: { category: 'movie', title: '星际穿越', altTitle: 'Interstellar', year: 2014 } },
      { signal: new AbortController().signal },
    )
    expect(result).toMatchObject({
      provider: { id: 'JustWatch', name: 'JustWatch', detailUrl: 'https://www.justwatch.com/hk/movie/interstellar' },
      movie: {
        kind: 'movie',
        title: '星際啟示錄',
        originalTitle: 'Interstellar',
        year: '2014',
        plot: '探索虫洞拯救人类的故事',
        uniqueIds: [
          { type: 'imdb', value: 'tt0816692', default: true },
          { type: 'tmdb', value: '157336', default: false },
        ],
        ratings: [
          { name: 'IMDb', value: 8.7, max: 10, votes: 2200000, default: true },
          { name: 'TMDB', value: 8.4, max: 10, default: false },
        ],
        art: {
          poster: { url: 'https://images.justwatch.com/poster/12345/s718.jpg' },
          fanart: [{ url: 'https://images.justwatch.com/backdrop/67890/s1440.jpg' }],
        },
      },
    })
  })

  it('bangumi searches anime and live-action with default and custom User-Agent', async () => {
    const seenAgents: Array<string | null> = []
    const transport = vi.fn<MovieTransport>(async (_url, init) => {
      const headers = new Headers(init?.headers)
      seenAgents.push(headers.get('user-agent'))
      expect(init?.credentials).toBe('omit')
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
            tags: [{ name: '奇幻' }, { name: '治愈' }],
          },
        ],
      })
    })

    const defaultClient = createBangumiClient({ transport })
    const result = await defaultClient.lookup(
      { media: { category: 'anime', title: '葬送的芙莉莲', year: 2023 } },
      { signal: new AbortController().signal },
    )
    expect(seenAgents[0]).toBe('MovieSourceScraper/1.0')
    expect(result).toMatchObject({
      provider: { id: 'Bangumi', detailUrl: 'https://bgm.tv/subject/400602' },
      movie: {
        kind: 'tvshow',
        title: '葬送的芙莉莲',
        originalTitle: '葬送のフリーレン',
        premiered: '2023-09-29',
        year: '2023',
        ratings: [{ name: 'Bangumi', value: 8.6, max: 10, votes: 35000, default: true }],
        art: { poster: { url: 'https://lain.bgm.tv/pic/cover/l/13/c5/400602_12345.jpg' } },
      },
    })

    const customClient = createBangumiClient({ transport, userAgent: 'CustomHost/2.0' })
    await customClient.lookup(
      { media: { category: 'anime', title: '葬送的芙莉莲', year: 2023 } },
      { signal: new AbortController().signal },
    )
    expect(seenAgents[1]).toBe('CustomHost/2.0')
  })

  it('imdb Suggestion resolves an explicit English alias, resizes poster URL, and extracts tt ID', async () => {
    const transport: MovieTransport = async (url, init) => {
      expect(init?.credentials).toBe('omit')
      expect(url).toContain('v3.sg.media-imdb.com/suggestion/')
      return Response.json({
        d: [
          {
            id: 'tt0816692',
            l: 'Interstellar',
            qid: 'movie',
            y: 2014,
            s: 'Matthew McConaughey, Anne Hathaway',
            i: { imageUrl: 'https://m.media-amazon.com/images/M/MV5B_sample._V1_.jpg' },
          },
        ],
      })
    }

    const client = createImdbClient({ transport })
    const result = await client.lookup(
      { media: { category: 'movie', title: '星际穿越', altTitle: 'Interstellar', year: 2014 } },
      { signal: new AbortController().signal },
    )
    expect(result).toMatchObject({
      provider: { id: 'IMDb', detailUrl: 'https://www.imdb.com/title/tt0816692/' },
      movie: {
        kind: 'movie',
        title: 'Interstellar',
        year: '2014',
        uniqueIds: [{ type: 'imdb', value: 'tt0816692', default: true }],
        actors: [{ name: 'Matthew McConaughey', order: 0 }, { name: 'Anne Hathaway', order: 1 }],
        art: { poster: { url: 'https://m.media-amazon.com/images/M/MV5B_sample._V1_UX500_.jpg' } },
      },
    })
  })

  it('tVmaze handles TV shows only and strips HTML summaries', async () => {
    const transport = vi.fn<MovieTransport>(async () => Response.json([
      {
        score: 0.9,
        show: {
          id: 169,
          name: 'Breaking Bad',
          url: 'https://www.tvmaze.com/shows/169/breaking-bad',
          premiered: '2008-01-20',
          averageRuntime: 60,
          genres: ['Drama', 'Crime'],
          summary: '<p><b>Breaking Bad</b> follows Walter White.</p>',
          rating: { average: 9.2 },
          externals: { imdb: 'tt0903747' },
          image: { original: 'https://static.tvmaze.com/uploads/images/original_untouched/0/2400.jpg' },
        },
      },
    ]))

    const client = createTvMazeClient({ transport })
    // 电影类别不应触发 TVmaze 请求
    expect(await client.lookup({ media: { category: 'movie', title: 'Breaking Bad' } }, { signal: new AbortController().signal })).toBeUndefined()
    expect(transport).not.toHaveBeenCalled()

    const result = await client.lookup(
      { media: { category: 'tv_episode', title: '绝命毒师', altTitle: 'Breaking Bad', year: 2008 } },
      { signal: new AbortController().signal },
    )
    expect(result).toMatchObject({
      provider: { id: 'TVmaze', detailUrl: 'https://www.tvmaze.com/shows/169/breaking-bad' },
      movie: {
        kind: 'tvshow',
        title: 'Breaking Bad',
        plot: 'Breaking Bad follows Walter White.',
        year: '2008',
        runtime: 60,
        uniqueIds: [
          { type: 'tvmaze', value: '169', default: true },
          { type: 'imdb', value: 'tt0903747', default: false },
        ],
        ratings: [{ name: 'TVmaze', value: 9.2, max: 10, default: true }],
      },
    })
  })

  it('aniList skips pure Chinese queries, parses Romaji/English anime, and reports rate-limit headers', async () => {
    const onRateLimit = vi.fn()
    const transport = vi.fn<MovieTransport>(async () => new Response(JSON.stringify({
      data: {
        Page: {
          media: [{
            id: 154587,
            format: 'TV',
            title: { romaji: 'Sousou no Frieren', english: 'Frieren: Beyond Journey\'s End', native: '葬送のフリーレン' },
            startDate: { year: 2023, month: 9, day: 29 },
            episodes: 28,
            duration: 24,
            averageScore: 91,
            description: 'After a ten-year quest.<br>A new journey begins.',
            genres: ['Adventure', 'Fantasy'],
            coverImage: { extraLarge: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx154587.jpg' },
            bannerImage: 'https://s4.anilist.co/file/anilistcdn/media/anime/banner/154587.jpg',
            siteUrl: 'https://anilist.co/anime/154587',
          }],
        },
      },
    }), {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'x-ratelimit-limit': '30',
        'x-ratelimit-remaining': '12',
      },
    }))

    const client = createAniListClient({ transport, onRateLimit })
    // 纯中文名跳过无效请求
    expect(await client.lookup({ media: { category: 'anime', title: '葬送的芙莉莲' } }, { signal: new AbortController().signal })).toBeUndefined()
    expect(transport).not.toHaveBeenCalled()

    const result = await client.lookup(
      { media: { category: 'anime', title: '葬送的芙莉莲', altTitle: 'Sousou no Frieren', year: 2023 } },
      { signal: new AbortController().signal },
    )
    expect(onRateLimit).toHaveBeenCalledWith(expect.objectContaining({ limit: 30, remaining: 12 }))
    expect(result).toMatchObject({
      provider: { id: 'AniList', detailUrl: 'https://anilist.co/anime/154587' },
      movie: {
        kind: 'tvshow',
        title: 'Frieren: Beyond Journey\'s End',
        originalTitle: '葬送のフリーレン',
        premiered: '2023-09-29',
        ratings: [{ name: 'AniList', value: 9.1, max: 10, default: true }],
      },
    })
  })

  it('justWatch 简中查港译正片时不被衍生纪录片抢分，无年份查动画不误选第二季', async () => {
    const movieTransport: MovieTransport = async () => Response.json({
      data: {
        popularTitles: {
          edges: [
            {
              node: {
                objectType: 'MOVIE',
                content: {
                  title: '星際啟示錄',
                  originalTitle: 'Interstellar',
                  originalReleaseYear: 2014,
                  scoring: { imdbScore: 8.7, imdbVotes: 2_648_991, tmdbPopularity: 76.5 },
                  externalIds: { imdbId: 'tt0816692', tmdbId: 157336 },
                },
              },
            },
            {
              node: {
                objectType: 'MOVIE',
                content: {
                  title: '星际穿越中的科学',
                  originalTitle: 'The Science of Interstellar',
                  originalReleaseYear: 2014,
                  scoring: { imdbScore: 7.1, imdbVotes: 726, tmdbPopularity: 2.4 },
                  externalIds: { imdbId: 'tt4415360' },
                },
              },
            },
          ],
        },
      },
    })
    const movieResult = await createJustWatchClient({ transport: movieTransport }).lookup(
      { media: { category: 'movie', title: '星际穿越', altTitle: 'Interstellar', year: 2014 } },
      { signal: new AbortController().signal, strict: true },
    )
    expect(movieResult?.movie.title).toBe('星際啟示錄')
    expect(movieResult?.movie.originalTitle).toBe('Interstellar')

    const animeTransport: MovieTransport = async () => Response.json({
      data: {
        popularTitles: {
          edges: [
            {
              node: {
                objectType: 'SHOW',
                content: {
                  title: '葬送的芙莉莲 第二季',
                  originalTitle: '葬送のフリーレン 第2期',
                  originalReleaseYear: 2026,
                  scoring: { tmdbScore: 10, tmdbPopularity: 12 },
                },
              },
            },
            {
              node: {
                objectType: 'SHOW',
                content: {
                  title: '葬送的芙莉莲',
                  originalTitle: '葬送のフリーレン',
                  originalReleaseYear: 2023,
                  scoring: { imdbScore: 8.9, imdbVotes: 60_000, tmdbPopularity: 65 },
                },
              },
            },
          ],
        },
      },
    })
    const animeResult = await createJustWatchClient({ transport: animeTransport }).lookup(
      { media: { category: 'anime', title: '葬送的芙莉莲', episode: 1 } },
      { signal: new AbortController().signal, strict: true },
    )
    expect(animeResult?.movie.title).toBe('葬送的芙莉莲')
    expect(animeResult?.movie.year).toBe('2023')
  })

  it('douban falls back to Rexxar search when subject_suggest soft-limits with empty array and disambiguates seasons', async () => {
    const urls: string[] = []
    const transport: MovieTransport = async (url, init) => {
      urls.push(url)
      expect(init?.credentials).toBe('omit')
      if (url.includes('subject_suggest'))
        return Response.json([])
      if (url.includes('/rexxar/api/v2/search/weixin')) {
        return Response.json({
          items: [
            { target_type: 'tv', target: { id: '25853071', title: '庆余年 第一季', year: '2019', rating: { value: 7.9 } } },
            { target_type: 'tv', target: { id: '34937650', title: '庆余年 第二季', year: '2024', rating: { value: 7.3 } } },
          ],
        })
      }
      if (url.includes('/photos'))
        return Response.json({ photos: [] })
      return Response.json({
        id: '34937650',
        title: '庆余年 第二季',
        year: '2024',
        type: 'tv',
        episodes_count: 36,
        rating: { value: 7.3, max: 10, count: 350000 },
        pic: { large: 'https://img9.doubanio.com/view/photo/s_ratio_poster/public/p2908123456.jpg' },
      })
    }

    const client = createDoubanClient({ transport })
    const result = await client.lookup(
      { media: { category: 'tv_episode', title: '庆余年', season: 2, episode: 5 } },
      { signal: new AbortController().signal },
    )
    expect(urls.some(u => u.includes('/rexxar/api/v2/search/weixin'))).toBe(true)
    expect(urls.some(u => u.includes('/rexxar/api/v2/tv/34937650'))).toBe(true)
    expect(result?.movie.title).toBe('庆余年 第二季')
    expect(result?.movie.art?.poster?.url).toBe('https://img9.doubanio.com/view/photo/s_ratio_poster/public/p2908123456.jpg')
  })

  it('justWatch prevents sequel mismatch (Dune 2 vs Dune) and matches traditional/simplified titles', async () => {
    const transport: MovieTransport = async () => Response.json({
      data: {
        popularTitles: {
          edges: [
            {
              node: {
                objectType: 'MOVIE',
                content: {
                  title: '沙丘瀚戰',
                  originalTitle: 'Dune',
                  originalReleaseYear: 2021,
                  scoring: { imdbScore: 8.0, imdbVotes: 900_000, tmdbPopularity: 90 },
                  externalIds: { imdbId: 'tt1160419', tmdbId: '438631' },
                },
              },
            },
            {
              node: {
                objectType: 'MOVIE',
                content: {
                  title: '沙丘瀚戰：第二章',
                  originalTitle: 'Dune: Part Two',
                  originalReleaseYear: 2024,
                  scoring: { imdbScore: 8.5, imdbVotes: 600_000, tmdbPopularity: 120 },
                  externalIds: { imdbId: 'tt15239678', tmdbId: '693134' },
                },
              },
            },
          ],
        },
      },
    })
    const client = createJustWatchClient({ transport })
    const result = await client.lookup(
      { media: { category: 'movie', title: '沙丘2', altTitle: 'Dune Part Two', year: 2024 } },
      { signal: new AbortController().signal },
    )
    expect(result?.movie.originalTitle).toBe('Dune: Part Two')
    expect(result?.movie.year).toBe('2024')
  })

  it('douban isolates /rexxar/api/v2/search/weixin 403 into sub-endpoint cooldown and serializes detail -> photos', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))

    let inFlight = 0
    let maxInFlight = 0
    const calledUrls: string[] = []
    let weixinCalls = 0

    const transport: MovieTransport = async (url) => {
      calledUrls.push(url)
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      try {
        await new Promise(resolve => setTimeout(resolve, 20))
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
        if (url.includes('/photos')) {
          return Response.json({
            photos: [{ image: { large: { url: 'https://img1.doubanio.com/view/photo/l/public/p1.jpg' } } }],
          })
        }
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
    }

    const client = createDoubanClient({ transport })

    /** 1. 未命中 subject_suggest -> weixin 返回 403：不抛错、返回 undefined 并冷却 weixin 子端点 */
    const miss1Promise = client.lookup(
      { media: { category: 'movie', title: '冷门片甲', year: 2024 } },
      { signal: new AbortController().signal },
    )
    await vi.advanceTimersByTimeAsync(100)
    expect(await miss1Promise).toBeUndefined()
    expect(weixinCalls).toBe(1)

    /** 2. 冷却期内再次未命中：跳过 weixin 子端点（0 次请求） */
    const miss2Promise = client.lookup(
      { media: { category: 'movie', title: '冷门片乙', year: 2024 } },
      { signal: new AbortController().signal },
    )
    await vi.advanceTimersByTimeAsync(100)
    expect(await miss2Promise).toBeUndefined()
    expect(weixinCalls).toBe(1)

    /** 3. 紧随其后主路径 subject_suggest 命中：正常串行请求 detail -> photos 且 maxInFlight === 1 */
    const hitPromise = client.lookup(
      { media: { category: 'movie', title: '星际穿越', year: 2014 } },
      { signal: new AbortController().signal },
    )
    await vi.advanceTimersByTimeAsync(200)
    const hit = await hitPromise
    expect(hit?.movie.title).toBe('星际穿越')
    expect(hit?.movie.art?.fanart).toHaveLength(1)
    expect(maxInFlight).toBe(1)

    // 4. 冷却到期后重新允许探测 weixin 子端点
    vi.advanceTimersByTime(DOUBAN_WEIXIN_FALLBACK_COOLDOWN_MS)
    const miss3Promise = client.lookup(
      { media: { category: 'movie', title: '冷门片丙', year: 2024 } },
      { signal: new AbortController().signal },
    )
    await vi.advanceTimersByTimeAsync(100)
    expect(await miss3Promise).toBeUndefined()
    expect(weixinCalls).toBe(2)
  })
})
