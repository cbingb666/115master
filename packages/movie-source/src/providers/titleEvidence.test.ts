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

  it('imdb 保留有年份确认的中文首位映射，并恢复无年份安全跨语言兜底', async () => {
    const transport: MovieTransport = async () => suggestionResponse([
      { id: 'tt0808357', l: 'Lust, Caution', qid: 'movie', y: 2007 },
    ])
    const client = createImdbClient({ transport })
    const result = await client.lookup(
      { media: { category: 'movie', title: '色戒', year: 2007 } },
      { signal: new AbortController().signal },
    )
    expect(result?.movie.title).toBe('Lust, Caution')
    expect(result?.movie.year).toBe('2007')

    const noYear = await client.lookup(
      { media: { category: 'movie', title: '色戒' } },
      { signal: new AbortController().signal },
    )
    expect(noYear?.movie.title).toBe('Lust, Caution')

    const alias = await client.lookup(
      { media: { category: 'movie', title: '色戒', altTitle: 'Lust, Caution' } },
      { signal: new AbortController().signal },
    )
    expect(alias?.movie.title).toBe('Lust, Caution')
  })

  it('imdb 无年份跨语言兜底仅接受同类型首位非衍生非续集错配候选', async () => {
    const signal = new AbortController().signal
    const lookup = (media: MediaLookupQuery, items: Array<{ id: string, l: string, qid?: string, y?: number }>) =>
      createImdbClient({ transport: async () => suggestionResponse(items) }).lookup(
        { media },
        { signal },
      )

    const tv = await lookup(
      { category: 'tv_episode', title: '示例剧', season: 1 },
      [{ id: 'tt101', l: 'Example Show', qid: 'tvSeries', y: 2020 }],
    )
    expect(tv?.movie).toMatchObject({ title: 'Example Show', kind: 'tvshow', season: 1, year: '2020' })

    const movie = await lookup(
      { category: 'movie', title: '示例电影' },
      [{ id: 'tt102', l: 'Example Film', qid: 'movie', y: 2020 }],
    )
    expect(movie?.movie).toMatchObject({ title: 'Example Film', kind: 'movie', year: '2020' })

    const afterWrongType = await lookup(
      { category: 'tv_episode', title: '示例剧', season: 1 },
      [
        { id: 'tt103', l: 'Wrong Movie', qid: 'movie', y: 2020 },
        { id: 'tt104', l: 'Example Show', qid: 'tvSeries', y: 2020 },
      ],
    )
    expect(afterWrongType?.movie.uniqueIds).toContainEqual(expect.objectContaining({ value: 'tt104' }))

    expect(await lookup(
      { category: 'tv_episode', title: '示例剧', season: 1 },
      [{ id: 'tt105', l: 'Example Show', qid: 'movie', y: 2020 }],
    )).toBeUndefined()
    expect(await lookup(
      { category: 'movie', title: '示例电影' },
      [{ id: 'tt106', l: 'Example Film', qid: 'tvSeries', y: 2020 }],
    )).toBeUndefined()
    expect(await lookup(
      { category: 'tv_episode', title: '示例剧', season: 1 },
      [{ id: 'tt107', l: 'Example Show: Behind the Scenes', qid: 'tvSeries', y: 2020 }],
    )).toBeUndefined()
    expect(await lookup(
      { category: 'tv_episode', title: '示例剧', season: 1 },
      [{ id: 'tt107b', l: 'Example Show Trailer', qid: 'tvSeries', y: 2020 }],
    )).toBeUndefined()
    expect(await lookup(
      { category: 'tv_episode', title: '示例剧2', season: 1 },
      [{ id: 'tt108', l: 'Example Show', qid: 'tvSeries', y: 2020 }],
    )).toBeUndefined()
    expect(await lookup(
      { category: 'tv_episode', title: '示例剧', season: 1 },
      [{ id: 'tt109', l: 'Example Show Part Two', qid: 'tvSeries', y: 2020 }],
    )).toBeUndefined()
    expect(await lookup(
      { category: 'movie', title: '电影片段' },
      [{ id: 'tt110', l: 'Example Film', qid: 'movie', y: 2020 }],
    )).toBeUndefined()
    expect(await lookup(
      { category: 'movie', title: 'Example Missing' },
      [{ id: 'tt111', l: 'Other Film', qid: 'movie', y: 2020 }],
    )).toBeUndefined()
  })

  it('imdb 有年份时允许任意脚本首位同年兜底并保留安全限制', async () => {
    const signal = new AbortController().signal
    const lookup = (media: MediaLookupQuery, items: Array<{ id: string, l: string, qid?: string, y?: number }>) =>
      createImdbClient({ transport: async () => suggestionResponse(items) }).lookup(
        { media },
        { signal },
      )

    const movie = await lookup(
      { category: 'movie', title: 'Originale', year: 2000 },
      [{ id: 'tt201', l: 'Localized Film', qid: 'movie', y: 2000 }],
    )
    expect(movie?.movie).toMatchObject({ title: 'Localized Film', kind: 'movie', year: '2000' })

    const tv = await lookup(
      { category: 'tv_episode', title: 'Originale Show', season: 1, year: 2020 },
      [{ id: 'tt202', l: 'Localized Show', qid: 'tvSeries', y: 2020 }],
    )
    expect(tv?.movie).toMatchObject({ title: 'Localized Show', kind: 'tvshow', season: 1, year: '2020' })

    expect(await lookup(
      { category: 'movie', title: 'Originale', year: 2000 },
      [{ id: 'tt203', l: 'Localized Film', qid: 'movie', y: 2001 }],
    )).toBeUndefined()
    expect(await lookup(
      { category: 'movie', title: 'Originale', year: 2000 },
      [{ id: 'tt204', l: 'Localized Film', qid: 'tvSeries', y: 2000 }],
    )).toBeUndefined()
    expect(await lookup(
      { category: 'movie', title: 'Originale', year: 2000 },
      [{ id: 'tt205', l: 'Localized Film: Behind the Scenes', qid: 'movie', y: 2000 }],
    )).toBeUndefined()
    expect(await lookup(
      { category: 'movie', title: 'Originale 2', year: 2000 },
      [{ id: 'tt206', l: 'Localized Film', qid: 'movie', y: 2000 }],
    )).toBeUndefined()
    expect(await lookup(
      { category: 'movie', title: 'The Clip', year: 2000 },
      [{ id: 'tt207', l: 'Localized Film', qid: 'movie', y: 2000 }],
    )).toBeUndefined()
    expect(await lookup(
      { category: 'movie', title: 'Originale' },
      [{ id: 'tt208', l: 'Localized Film', qid: 'movie', y: 2000 }],
    )).toBeUndefined()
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
