import { describe, expect, it, vi } from 'vitest'
import { getPrimaryRating } from '../../model/nfo.ts'
import { mergeMovieSourceResults } from '../../orchestrator/merge.ts'
import { createLibreDmmClient, parseLibreDmmMovie } from './client.ts'

const cdn = 'https://pics.dmm.co.jp/digital/video/demo00001'
const data = {
  source: 'fanza',
  code: 'DEMO-001',
  base_code: 'DEMO-001',
  work_anchor: '456',
  title: '演示番号作品',
  description: '作品说明',
  release_date: '2021-02-02',
  runtime_minutes: 90,
  products: [
    { content_id: 'demo00001', service: 'digital', floor: 'videoa', preferred: true, release_date: '2021-02-02' },
    { content_id: 'disc001', service: 'mono', floor: 'dvd', preferred: false, release_date: '2021-02-09' },
  ],
  other_works: [],
  actresses: [{ name: '演示演员' }],
  directors: [{ name: '演示导演' }],
  makers: [{ name: '示例片商' }],
  labels: [{ name: '示例厂牌' }],
  series: [{ name: '示例系列' }],
  genres: [{ name: '示例题材' }],
  cover: { url: `${cdn}/demo00001pl.jpg`, thumb_url: `${cdn}/demo00001ps.jpg` },
  sample_images: [`${cdn}/demo00001jp-1.jpg`, 'https://pics.dmm.co.jp/digital/video/disc001/disc001-2.jpg'],
  review: { average: 4.679999828338623, count: 398 },
}

const read = (changes: Partial<typeof data> = {}) => parseLibreDmmMovie({ movie: { ...data, ...changes } }, 'DEMO001', 123)

describe('解析 LibreDMM 作品详情', () => {
  it('保存首选数字版对应的作品资料、图像和原始评分', () => {
    const result = read()
    expect(result).toMatchObject({
      provider: { id: 'LibreDMM', detailUrl: 'https://www.libredmm.com/movies/DEMO-001' },
      sources: ['LibreDMM'],
      movie: {
        title: data.title,
        plot: data.description,
        uniqueIds: [
          { type: 'jav', value: 'DEMO-001', default: true },
          { type: 'libredmm', value: 'DEMO-001~456' },
          { type: 'fanza', value: 'demo00001' },
        ],
        premiered: '2021-02-02',
        runtime: 90,
        actors: data.actresses,
        directors: data.directors,
        studios: data.makers,
        sets: data.series,
        genres: data.genres,
        art: { poster: { url: data.cover.thumb_url }, fanart: [{ url: data.sample_images[0] }] },
        ratings: [{ name: 'FANZA', value: data.review.average, votes: 398, max: 5 }],
      },
      extra: { publishers: data.labels, libreDmm: { workId: 'DEMO-001~456', productId: 'demo00001', fetchedAtMs: 123 } },
    })
    expect(result?.movie.originalTitle).toBeUndefined()
  })

  it('用无评分的精确匹配独立建立资料', () => {
    for (const review of [undefined, { average: 0, count: 0 }, { average: 5.01, count: 3 }, { average: 4, count: 0.5 }]) {
      const result = read({ review })
      expect(result?.movie.actors).toEqual(data.actresses)
      expect(result?.movie.ratings).toBeUndefined()
    }
  })

  it('拒绝错号、其他来源、同号多作品和不唯一的数字商品', () => {
    for (const changes of [
      { code: 'DEMO-002' },
      { source: 'other' },
      { other_works: [{ code: 'DEMO-001' }] },
      { products: [...data.products, { ...data.products[0]!, content_id: 'alt00001', preferred: false }] },
      { products: data.products.slice(1) },
    ]) {
      expect(read(changes as Partial<typeof data>)).toBeUndefined()
    }
  })

  it('补充其他字段时保留原有评分和票数', () => {
    const jav = {
      movie: { title: '已有片名', ratings: [{ name: 'JavDB', value: 4.1, max: 5, votes: 91 }] },
      provider: { id: 'JavDB', name: 'JavDB' } as const,
      sources: ['JavDB'],
    }
    const result = mergeMovieSourceResults(jav, read())
    expect(result?.movie.title).toBe(jav.movie.title)
    expect(result?.fieldSources?.actors?.id).toBe('LibreDMM')
    expect(result?.fieldSources?.primaryRating?.id).toBe('JavDB')
    expect(getPrimaryRating(result?.movie)).toEqual(jav.movie.ratings[0])
  })

  it('匿名 GET，区分 404、验证与具有较长 Retry-After 的 429', async () => {
    const transport = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response('<h1>Verify</h1>', { headers: { 'content-type': 'text/html' } }))
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'retry-after': '1800' } }))
    const client = createLibreDmmClient(transport)
    const get = () => client.lookup({ code: 'DEMO001' }, { signal: new AbortController().signal })
    await expect(get()).resolves.toBeUndefined()
    await expect(get()).rejects.toMatchObject({ code: 'challenge' })
    const before = Date.now()
    const error = await get().catch(error => error)
    expect(error).toMatchObject({ code: 'rate_limited', httpStatus: 429 })
    expect(error.retryAt).toBeGreaterThanOrEqual(before + 1_800_000)
    expect(transport).toHaveBeenCalledWith('https://www.libredmm.com/api/v1/movies/DEMO-001', expect.objectContaining({
      method: 'GET',
      credentials: 'omit',
      redirect: 'manual',
    }))
  })
})
