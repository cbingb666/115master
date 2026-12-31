import { buildMediaRecordFromResult } from '@115master/media-library'
import { describe, expect, it } from 'vitest'
import { detailSources } from '../detailSources'

function film() {
  return buildMediaRecordFromResult({
    fileUid: 'demo',
    fileName: 'demo.mp4',
    parsedIdentity: { category: 'movie', confidence: 'high', qualityTags: [], year: 2024 },
  }, {
    provider: { id: 'Cinemeta', name: 'Cinemeta', detailUrl: 'https://www.imdb.com/title/tt1234567/' },
    sources: ['Cinemeta'],
    movie: {
      title: '示例',
      plot: '简介',
      ratings: [{ name: 'IMDb', value: 8, max: 10 }],
      art: { poster: { url: 'https://image.tmdb.org/example.jpg' } },
    },
  }, 1)
}

describe('detailSources', () => {
  it('keeps an attributed rating separate from its label, without guessing from the image host or parsed year', () => {
    const record = film()
    expect(detailSources(record)).toEqual([
      { name: 'Cinemeta', fields: ['片名', '简介', '评分', '封面'] },
      { name: '来源未记录', fields: ['年份'], unknown: true },
    ])
  })

  it('shows saved sites and a matching saved link for records without visible field attribution', () => {
    const detailUrl = 'https://movie.douban.com/subject/123/'
    const record = { ...film(), sources: ['豆瓣', 'Douban', 'NFO', 'IMDb', 'Unknown'], detailUrl }
    const rows = [
      { name: '豆瓣', fields: [], url: detailUrl },
      { name: '本地 NFO', fields: [] },
      { name: 'IMDb', fields: [] },
    ]
    expect(detailSources({ ...record, fieldSources: undefined })).toEqual(rows)
    expect(detailSources({ ...record, fieldSources: [] })).toEqual(rows)
    expect(detailSources({ ...record, fieldSources: [{ id: 'Douban', fields: ['directors'] }] })).toEqual(rows)
    expect(detailSources({ ...record, fieldSources: [], detailUrl: 'https://mirror.example/subject/123/' })[0])
      .toEqual({ name: '豆瓣', fields: [] })
  })

  it('does not infer a site from a URL, artwork, an external ID, a rating label or a local match marker', () => {
    const record = {
      ...film(),
      ids: { imdb: 'tt1234567' },
      fieldSources: undefined,
      detailUrl: 'https://www.imdb.com/title/tt1234567/',
    }
    expect(detailSources()).toEqual([])
    expect(detailSources({ ...record, sources: [] })).toEqual([])
    expect(detailSources({ ...record, sources: ['Manual', 'LocalCache', 'Unknown'] })).toEqual([])
  })

  it('groups by site, drops stale fields and revalidates links on read', () => {
    const record = film()
    const detailUrl = 'https://movie.douban.com/subject/123/'
    record.fieldSources = [
      { id: 'Douban', detailUrl, fields: ['title', 'directors'] },
      { id: 'Douban', detailUrl, fields: ['plot'] },
      { id: 'TMDB', detailUrl: 'javascript:alert(1)', fields: ['primaryRating'] },
    ]
    expect(detailSources(record)).toEqual([
      { name: '豆瓣', fields: ['片名', '简介'], url: detailUrl },
      { name: 'TMDB', fields: ['评分'] },
      { name: '来源未记录', fields: ['封面', '年份'], unknown: true },
    ])
    record.fieldSources[1]!.detailUrl = 'https://movie.douban.com/subject/456/'
    expect(detailSources(record)[0]?.url).toBeUndefined()
  })
})
