import type { ParsedMediaIdentity } from '@115master/movie-code'
import { mergeMovieSourceResults } from '@115master/movie-source'
import { describe, expect, it } from 'vitest'
import { buildDedupeQueryKey, buildMediaRecordFromResult, recordFieldOwners } from './recordBuilder.ts'

function identity(overrides: Partial<ParsedMediaIdentity> & Pick<ParsedMediaIdentity, 'category'>): ParsedMediaIdentity {
  return {
    qualityTags: [],
    confidence: 'high',
    ...overrides,
  }
}

describe('buildMediaRecordFromResult', () => {
  it('keeps original JavDB precision and distinguishes a checked but unrated title from a legacy record', () => {
    const file = { fileUid: 'demo', fileName: 'TST-123.mp4', parsedIdentity: identity({ category: 'jav_code', javCode: 'TST-123' }) }
    const result = { provider: { id: 'JavDB', name: 'JavDB' } as const, sources: ['JavDB'], movie: { title: '示例' } }
    const blank = buildMediaRecordFromResult(file, result, 1)
    expect(blank.javDbRatingChecked).toBe(true)
    expect(blank.primaryRating).toBeUndefined()
    const rated = buildMediaRecordFromResult(file, {
      ...result,
      movie: { ...result.movie, ratings: [{ name: 'JavDB', value: 4.15, max: 5, votes: 103 }] },
    }, 2, blank)
    expect(rated.primaryRating).toBe(8.3)
    expect(rated.ratings).toEqual([{ source: 'JavDB', score: 4.15, max: 5, votes: 103 }])
    expect(buildMediaRecordFromResult(file, result, 3, rated)).toMatchObject({ primaryRating: 8.3, primaryRatingSource: 'JavDB' })
  })

  it('pairs the selected rating with its own source even when another score equals it', () => {
    const file = { fileUid: 'demo', fileName: 'demo.mp4', parsedIdentity: identity({ category: 'movie' }) }
    const ratings = [{ name: 'TMDB', value: 8.9, max: 10 }, { name: 'IMDb', value: 8.9, max: 10, default: true }]
    const result = { provider: { id: 'JustWatch', name: 'JustWatch' } as const, sources: ['JustWatch'], movie: { title: '示例', ratings } }
    const record = buildMediaRecordFromResult(file, result, 1)
    expect(record).toMatchObject({ primaryRating: 8.9, primaryRatingSource: 'IMDb' })
    expect(record.fieldSources).toContainEqual({ id: 'JustWatch', fields: ['title', 'primaryRating'] })

    const updated = buildMediaRecordFromResult(file, { ...result, movie: { ...result.movie, ratings: ratings.slice(0, 1) } }, 2, record)
    expect(updated).toMatchObject({ primaryRating: 8.9, primaryRatingSource: 'TMDB' })
  })

  it('records the provider of selected fields through merging and refresh, independent of rating and image hosts', () => {
    const file = { fileUid: 'demo', fileName: 'demo.mp4', parsedIdentity: identity({ category: 'movie', year: 2020 }) }
    const provider = { id: 'TMDB', name: 'TMDB', detailUrl: 'https://www.themoviedb.org/movie/42' } as const
    const merged = mergeMovieSourceResults({
      provider: { id: 'NFO', name: 'NFO' },
      sources: ['NFO'],
      movie: { title: '本地片名', genres: [{ name: '剧情' }, { name: '科幻' }] },
    }, {
      provider,
      sources: ['TMDB'],
      movie: {
        plot: '线上简介',
        ratings: [{ name: 'IMDb', max: 10, value: 8 }],
        art: { poster: { url: 'https://image.example.test/42.jpg' } },
      },
    })!
    const first = buildMediaRecordFromResult(file, merged, 1)
    const owners = recordFieldOwners(first)
    expect(owners.get('title')?.id).toBe('NFO')
    expect(owners.get('plot')?.detailUrl).toBe(provider.detailUrl)
    expect(owners.get('primaryRating')?.id).toBe('TMDB')
    expect(first.ratings[0]?.source).toBe('IMDb')
    expect(owners.get('poster')?.id).toBe('TMDB')
    expect(owners.has('year')).toBe(false)
    const fresh = buildMediaRecordFromResult(file, {
      provider: { id: 'Douban', name: '豆瓣' },
      sources: ['Douban'],
      movie: { title: '新片名', genres: [{ name: '科幻' }], art: { poster: { url: 'invalid' } } },
    }, 2, first)
    const next = recordFieldOwners(fresh)
    expect(next.get('title')?.id).toBe('Douban')
    expect(next.get('poster')?.detailUrl).toBe(provider.detailUrl)
    expect(next.get('genres:0')?.id).toBe('Douban')
    expect(next.get('genres:1')?.id).toBe('NFO')
    expect(fresh.genres).toEqual(['科幻', '剧情'])
    const legacy = buildMediaRecordFromResult(file, {
      provider,
      sources: ['TMDB', 'NFO'],
      movie: { title: '未知' },
    }, 3, fresh)
    expect(recordFieldOwners(legacy).has('title')).toBe(false)
  })

  it.each(['jav_code', 'movie'] as const)('仅番号影片在新来源只返回横图时保留已有独立海报（%s）', (category) => {
    const file = { fileUid: 'demo', fileName: 'demo.mp4', parsedIdentity: identity({ category }) }
    const provider = { id: 'NFO', name: 'NFO' } as const
    const poster = { url: 'https://example.test/portrait.jpg' }
    const landscape = { url: 'https://example.test/wide.jpg' }
    const result = { provider, sources: ['NFO'], movie: { title: '测试', art: { landscape } } }
    const original = buildMediaRecordFromResult(file, { ...result, movie: { title: '测试', art: { poster } } }, 1)
    const updated = buildMediaRecordFromResult(file, result, 2, original)
    expect(updated.poster?.url).toBe(category === 'jav_code' ? poster.url : landscape.url)
    expect(updated.backdrop?.url).toBe(landscape.url)
    const refreshedArt = buildMediaRecordFromResult(file, {
      ...result,
      provider: { id: 'JavBus', name: 'JavBus' },
      sources: ['JavBus'],
    }, 3, original)
    expect(recordFieldOwners(refreshedArt).get('poster')?.id).toBe(category === 'jav_code' ? 'NFO' : 'JavBus')
    expect(recordFieldOwners(refreshedArt).get('backdrop')?.id).toBe('JavBus')

    const fallback = buildMediaRecordFromResult(file, result, 1)
    expect(fallback.poster).toEqual(fallback.backdrop)
    const next = { url: 'https://example.test/new-wide.jpg' }
    const refreshed = buildMediaRecordFromResult(file, { ...result, movie: { title: '测试', art: { landscape: next } } }, 2, fallback)
    expect(refreshed.poster?.url).toBe(next.url)
  })
})

describe('buildDedupeQueryKey', () => {
  it('includes resolved season for episodic keys while keeping same-season episodes and movie/jav keys stable', () => {
    const tv5 = identity({ category: 'tv_episode', title: '风骚律师', year: 2015, season: 5, episode: 1 })
    expect(buildDedupeQueryKey(tv5)).toBe('tv:风骚律师:2015:s5')
    expect(buildDedupeQueryKey({ ...tv5, episode: 2 })).toBe('tv:风骚律师:2015:s5')
    expect(buildDedupeQueryKey({ ...tv5, season: 6, episode: 1 })).toBe('tv:风骚律师:2015:s6')
    expect(buildDedupeQueryKey({ ...tv5, season: undefined })).toBe('tv:风骚律师:2015')

    expect(buildDedupeQueryKey({ ...tv5, explicitIds: { douban: '12345' } })).toBe('id:douban:12345:s5')
    expect(buildDedupeQueryKey({ ...tv5, explicitIds: { imdb: 'TT1234567' } })).toBe('id:imdb:tt1234567:s5')
    expect(buildDedupeQueryKey({ ...tv5, explicitIds: { tmdb: '42' } })).toBe('id:tmdb:tv:42:s5')

    const anime = identity({ category: 'anime', title: '葬送的芙莉莲', year: 2023, season: 1, episode: 1 })
    expect(buildDedupeQueryKey(anime)).toBe('anime:葬送的芙莉莲:2023:s1')
    expect(buildDedupeQueryKey({ ...anime, season: 2 })).toBe('anime:葬送的芙莉莲:2023:s2')

    expect(buildDedupeQueryKey(identity({ category: 'movie', title: '星际穿越', year: 2014 }))).toBe('movie:星际穿越:2014')
    expect(buildDedupeQueryKey(identity({ category: 'movie', title: '星际穿越', year: 2014, season: 5 }))).toBe('movie:星际穿越:2014')
    expect(buildDedupeQueryKey(identity({ category: 'jav_code', javCode: 'ssis-001', season: 5 }))).toBe('jav:SSIS-001')
  })
})
