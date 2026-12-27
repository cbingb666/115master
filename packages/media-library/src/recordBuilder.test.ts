import type { ParsedMediaIdentity } from '@115master/movie-code'
import { describe, expect, it } from 'vitest'
import { buildDedupeQueryKey, buildMediaRecordFromResult } from './recordBuilder.ts'

function identity(overrides: Partial<ParsedMediaIdentity> & Pick<ParsedMediaIdentity, 'category'>): ParsedMediaIdentity {
  return {
    qualityTags: [],
    confidence: 'high',
    ...overrides,
  }
}

describe('buildMediaRecordFromResult', () => {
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
