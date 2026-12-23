import type { MovieTransport } from '../model/types.ts'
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

  it('imdb keeps chinese top-candidate mapping only when year confirms, and requires title evidence without year', async () => {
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
    expect(noYear).toBeUndefined()

    const alias = await client.lookup(
      { media: { category: 'movie', title: '色戒', altTitle: 'Lust, Caution' } },
      { signal: new AbortController().signal },
    )
    expect(alias?.movie.title).toBe('Lust, Caution')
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
