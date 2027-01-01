import type { MovieTransport } from '../model/types.ts'
import type { MediaLookupQuery } from './types.ts'
import { describe, expect, it } from 'vitest'
import { createBangumiClient } from './bangumi/client.ts'
import { createDoubanClient } from './douban/client.ts'
import { createImdbClient } from './imdb/client.ts'
import { createJustWatchClient } from './justwatch/client.ts'

function suggestionResponse(items: Array<{ id: string, l: string, qid?: string, y?: number, i?: { imageUrl: string } }>) {
  return Response.json({ d: items })
}

describe('低信息量片名匹配验收门槛', () => {
  it('imdb 主查询拒绝无法区分的同名同年作品，仍接受明确编号与单一同年结果', async () => {
    const signal = new AbortController().signal
    const media = { category: 'movie' as const, title: 'Glass Harbor', year: 2018 }
    const first = { id: 'tt9000110', l: media.title, qid: 'movie', y: 2018 }
    const second = { ...first, id: 'tt9000111', i: { imageUrl: 'https://m.media-amazon.com/images/M/sample.jpg' } }

    for (const items of [[first, second], [second, first]]) {
      const client = createImdbClient({ transport: async () => suggestionResponse(items) })
      expect(await client.lookup({ media }, { signal })).toBeUndefined()
      expect(await client.lookup({ media: { ...media, explicitIds: { imdb: first.id } } }, { signal }))
        .toMatchObject({ movie: { uniqueIds: [{ value: first.id }] } })
    }

    const client = createImdbClient({ transport: async () => suggestionResponse([{ ...second, y: 2024 }, first, first]) })
    expect(await client.lookup({ media }, { signal })).toMatchObject({ movie: { uniqueIds: [{ value: first.id }] } })
    expect(await client.lookup({ media: { ...media, year: undefined } }, { signal })).toBeUndefined()
  })

  it('imdb 保留首轮顺序，只在启用且无结果时尝试一个片名年份查询', async () => {
    const titles: string[] = []
    const transport: MovieTransport = async (url) => {
      const title = decodeURIComponent(new URL(url).pathname.split('/').at(-1)!.slice(0, -5))
      titles.push(title)
      return suggestionResponse(title === 'Glass Harbor 2018'
        ? [{ id: 'tt9000110', l: 'Glass Harbor', qid: 'movie', y: 2018 }]
        : [])
    }
    const client = createImdbClient({ transport })
    const media = { category: 'movie' as const, title: '玻璃港', altTitle: 'Glass Harbor', year: 2018 }
    const signal = new AbortController().signal

    expect(await client.lookup({ media }, { signal })).toBeUndefined()
    expect(titles.splice(0)).toEqual(['Glass Harbor', '玻璃港'])
    expect(await client.lookup({ media, imdbYearFallback: true }, { signal })).toMatchObject({
      movie: { uniqueIds: [{ type: 'imdb', value: 'tt9000110', default: true }] },
    })
    expect(titles).toEqual(['Glass Harbor', '玻璃港', 'Glass Harbor 2018'])
  })

  it('imdb 补查拒绝无年份支持、模糊标题和多个同名同年作品', async () => {
    const media = { category: 'movie' as const, title: 'Glass Harbor', year: 2018 }
    const signal = new AbortController().signal
    const matching = { id: 'tt9000110', l: 'Glass Harbor', qid: 'movie', y: 2018 }
    for (const items of [
      [{ ...matching, y: 2019 }],
      [{ ...matching, l: 'Glass Harbor Returns' }],
      [matching, { ...matching, id: 'tt9000111' }],
    ]) {
      let calls = 0
      const client = createImdbClient({
        transport: async () => suggestionResponse(++calls === 1 ? [] : items),
      })
      expect(await client.lookup({ media, imdbYearFallback: true }, { signal })).toBeUndefined()
      expect(calls).toBe(2)
    }
  })

  it('imdb 不补查原请求已包含的片名年份，也不在无有效响应后补查', async () => {
    const signal = new AbortController().signal
    const query = { media: { category: 'movie' as const, title: 'Glass Harbor', altTitle: 'Glass Harbor 2018', year: 2018 }, imdbYearFallback: true }
    const titles: string[] = []
    const client = createImdbClient({
      async transport(url) {
        titles.push(decodeURIComponent(new URL(url).pathname.split('/').at(-1)!.slice(0, -5)))
        return suggestionResponse([])
      },
    })
    expect(await client.lookup(query, { signal })).toBeUndefined()
    expect(titles).toEqual(['Glass Harbor 2018', 'Glass Harbor'])

    let calls = 0
    const unavailable = createImdbClient({
      async transport() {
        calls++
        return Response.json(null)
      },
    })
    expect(await unavailable.lookup({ ...query, media: { ...query.media, altTitle: undefined } }, { signal })).toBeUndefined()
    expect(calls).toBe(1)
  })

  it('imdb rejects top-ranked unrelated candidates for generic titles and keeps exact full-title matches', async () => {
    const transport: MovieTransport = async (url) => {
      if (url.includes(encodeURIComponent('Sometimes I Want to Be a Porn Star'))) {
        return suggestionResponse([
          { id: 'tt6072380', l: 'Sometimes I Want to Be a Porn Star', qid: 'movie', y: 2015, i: { imageUrl: 'https://m.media-amazon.com/images/M/MV5B_sample._V1_.jpg' } },
          { id: 'tt23038050', l: 'Mom, Dad... I Want to Be a Porn Star', qid: 'short', y: 2024 },
        ])
      }
      return suggestionResponse([
        { id: 'tt0082085', l: 'Blow Out', qid: 'movie', y: 1981, i: { imageUrl: 'https://m.media-amazon.com/images/M/MV5B_sample._V1_.jpg' } },
      ])
    }
    const client = createImdbClient({ transport })
    const signal = new AbortController().signal

    for (const title of ['剪辑', '精彩片段', '预告片', 'The Clip']) {
      const result = await client.lookup({ media: { category: 'movie', title } }, { signal })
      expect(result, title).toBeUndefined()
    }

    const exact = await client.lookup(
      { media: { category: 'movie', title: 'Sometimes I Want to Be a Porn Star' } },
      { signal },
    )
    expect(exact).toMatchObject({
      provider: { id: 'IMDb', detailUrl: 'https://www.imdb.com/title/tt6072380/' },
      movie: {
        title: 'Sometimes I Want to Be a Porn Star',
        year: '2015',
        uniqueIds: [{ type: 'imdb', value: 'tt6072380', default: true }],
      },
    })
  })

  it('imdb 只在候选标题命中查询标题或别名时接受，不以搜索首位或年份猜测不同译名', async () => {
    const signal = new AbortController().signal
    const transport: MovieTransport = async () => suggestionResponse([
      { id: 'tt1000001', l: 'Localized Film', qid: 'movie', y: 2000 },
    ])
    const lookup = (media: MediaLookupQuery) =>
      createImdbClient({ transport }).lookup({ media }, { signal })

    expect(await lookup({ category: 'movie', title: '示例电影', year: 2000 })).toBeUndefined()
    expect(await lookup({ category: 'movie', title: '示例电影' })).toBeUndefined()

    const alias = await lookup({ category: 'movie', title: '示例电影', altTitle: 'Localized Film', year: 2000 })
    expect(alias?.movie).toMatchObject({
      kind: 'movie',
      title: 'Localized Film',
      year: '2000',
      uniqueIds: [{ type: 'imdb', value: 'tt1000001', default: true }],
    })

    const byId = await lookup({ category: 'movie', title: '完全不同标题', explicitIds: { imdb: 'tt1000001' } })
    expect(byId?.movie.title).toBe('Localized Film')
  })

  it('imdb 同类型同年的无关候选不得替代缺失的标题证据，独立字段一致时才接受', async () => {
    const signal = new AbortController().signal
    const tvItems = [{ id: 'tt1000011', l: 'Example Show', qid: 'tvSeries', y: 2020 }]
    const lookup = (media: MediaLookupQuery, items = tvItems) =>
      createImdbClient({ transport: async () => suggestionResponse(items) }).lookup({ media }, { signal })

    expect(await lookup({ category: 'tv_episode', title: '示例剧', season: 1, year: 2020 })).toBeUndefined()
    expect(await lookup({ category: 'tv_episode', title: '示例剧', season: 1 })).toBeUndefined()

    const matched = await lookup({ category: 'tv_episode', title: '示例剧', altTitle: 'Example Show', season: 1, year: 2020 })
    expect(matched?.movie).toMatchObject({ kind: 'tvshow', title: 'Example Show', season: 1, year: '2020' })

    expect(await lookup({ category: 'movie', title: '示例电影', altTitle: 'Example Show', year: 2020 })).toBeUndefined()
    expect(await lookup({ category: 'tv_episode', title: '示例剧', altTitle: 'Example Show', season: 1, year: 2019 })).toBeUndefined()
  })

  it('justWatch requires evidence to distinguish equally named films across release years', async () => {
    const signal = new AbortController().signal
    const edges = [1993, 2023].map((year, index) => ({
      node: {
        id: `movie-${year}`,
        objectType: 'MOVIE',
        content: {
          title: '潮汐来信',
          originalReleaseYear: year,
          externalIds: { tmdbId: String(year) },
          scoring: { imdbVotes: index ? 400 : 400_000 },
        },
      },
    }))
    const transport: MovieTransport = async () => Response.json({ data: { popularTitles: { edges } } })
    const lookup = (query: Partial<MediaLookupQuery>) => createJustWatchClient({ transport }).lookup(
      { media: { category: 'movie', title: '潮汐来信', ...query } },
      { signal },
    )
    expect(await lookup({})).toBeUndefined()
    await expect(lookup({ reportAmbiguity: true })).rejects.toMatchObject({
      code: 'ambiguous',
      candidates: [{ movie: { year: '1993' } }, { movie: { year: '2023' } }],
    })
    edges.reverse()
    expect(await lookup({})).toBeUndefined()
    expect((await lookup({ year: 2023 }))?.movie.year).toBe('2023')
    expect((await lookup({ explicitIds: { tmdb: '1993' } }))?.movie.year).toBe('1993')
  })

  it('justWatch skips popularity and year fallback for low-information titles and only accepts exact matches', async () => {
    const unrelatedTransport: MovieTransport = async () => Response.json({
      data: {
        popularTitles: {
          edges: [{
            node: {
              objectType: 'MOVIE',
              content: {
                title: 'Blow Out',
                originalTitle: 'Blow Out',
                originalReleaseYear: 1981,
                scoring: { imdbScore: 7.4, imdbVotes: 60_000, tmdbPopularity: 35 },
                externalIds: { imdbId: 'tt0082085', tmdbId: 11935 },
              },
            },
          }],
        },
      },
    })
    const unrelated = await createJustWatchClient({ transport: unrelatedTransport }).lookup(
      { media: { category: 'movie', title: '剪辑' } },
      { signal: new AbortController().signal },
    )
    expect(unrelated).toBeUndefined()

    const exactTransport: MovieTransport = async () => Response.json({
      data: {
        popularTitles: {
          edges: [{
            node: {
              objectType: 'MOVIE',
              content: {
                title: '剪辑',
                originalTitle: '剪辑',
                originalReleaseYear: 2020,
                scoring: { tmdbPopularity: 1 },
              },
            },
          }],
        },
      },
    })
    const exact = await createJustWatchClient({ transport: exactTransport }).lookup(
      { media: { category: 'movie', title: '剪辑' } },
      { signal: new AbortController().signal },
    )
    expect(exact?.movie.title).toBe('剪辑')
  })

  it('豆瓣拒绝泛化短片名的高分包含匹配，避免片名被更长通用标题吸附', async () => {
    const transport: MovieTransport = async (url) => {
      if (url.includes('subject_suggest')) {
        return Response.json([
          { id: '1000001', title: '精彩剪辑', sub_title: 'Movie Clips', year: '2020', type: 'movie', episode: '' },
        ])
      }
      return Response.json({})
    }
    const result = await createDoubanClient({ transport }).lookup(
      { media: { category: 'movie', title: '剪辑' } },
      { signal: new AbortController().signal },
    )
    expect(result).toBeUndefined()
  })

  it('bangumi rejects generic-title partial matches for live-action queries', async () => {
    const transport: MovieTransport = async () => Response.json({
      data: [{ id: 400001, type: 6, name: '精彩剪辑', name_cn: '精彩剪辑', date: '2020-01-01' }],
    })
    const result = await createBangumiClient({ transport }).lookup(
      { media: { category: 'movie', title: '剪辑' } },
      { signal: new AbortController().signal },
    )
    expect(result).toBeUndefined()
  })
})
