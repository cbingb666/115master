import { describe, expect, it } from 'vitest'
import {
  ANILIST_IMAGE_ORIGIN,
  BANGUMI_IMAGE_ORIGIN,
  DEFAULT_JAV_ORIGINS,
  DEFAULT_KEY_FREE_MOVIE_SOURCES,
  DEFAULT_MOVIE_SOURCE_ORDER,
  DEFAULT_STASHDB_ORIGIN,
  DOUBAN_IMAGE_ORIGINS,
  DOUBAN_IMAGE_REFERER,
  filterSourcesForCategory,
  getMovieSourceMeta,
  IMDB_IMAGE_ORIGINS,
  isMovieSourceId,
  isSourceSupportedForCategory,
  JAVDB_AVATAR_ORIGIN,
  JUSTWATCH_IMAGE_ORIGIN,
  MOVIE_SOURCE_REGISTRY,
  normalizeMovieSourceOrder,
  normalizeOrigin,
  normalizeStashDBEndpoint,
  resolveSourceImageOrigins,
  STASHDB_CDN_ORIGIN,
  THE_PORN_DB_IMAGE_ORIGINS,
  TMDB_IMAGE_ORIGIN,
  TVMAZE_IMAGE_ORIGIN,
} from './index.ts'

describe('registry', () => {
  it('declares all 11 online sources with key-free first default order and metadata', () => {
    expect(DEFAULT_MOVIE_SOURCE_ORDER).toEqual([
      'JavDB',
      'JavBus',
      'Douban',
      'JustWatch',
      'IMDb',
      'TVmaze',
      'Bangumi',
      'AniList',
      'TMDB',
      'StashDB',
      'ThePornDB',
    ])
    expect(MOVIE_SOURCE_REGISTRY).toHaveLength(11)
    expect(DEFAULT_KEY_FREE_MOVIE_SOURCES).toEqual([
      'JavDB',
      'JavBus',
      'Douban',
      'JustWatch',
      'IMDb',
      'TVmaze',
      'Bangumi',
      'AniList',
    ])
    expect(getMovieSourceMeta('JavDB').recommended).toBe(true)
    expect(getMovieSourceMeta('Douban').imageReferer).toBe(DOUBAN_IMAGE_REFERER)
    expect(getMovieSourceMeta('TMDB').defaultEnabledInGallery).toBe(false)
    expect(getMovieSourceMeta('StashDB').defaultEnabledInGallery).toBe(false)
    expect(getMovieSourceMeta('ThePornDB').defaultEnabledInGallery).toBe(false)
    expect(isMovieSourceId('Douban')).toBe(true)
    expect(isMovieSourceId('Unknown')).toBe(false)
  })

  it('routes sources cleanly by media category', () => {
    expect(isSourceSupportedForCategory('JavDB', 'jav_code')).toBe(true)
    expect(isSourceSupportedForCategory('Douban', 'jav_code')).toBe(false)
    expect(isSourceSupportedForCategory('TVmaze', 'movie')).toBe(false)
    expect(isSourceSupportedForCategory('TVmaze', 'tv_episode')).toBe(true)
    expect(isSourceSupportedForCategory('AniList', 'anime')).toBe(true)
    expect(filterSourcesForCategory(DEFAULT_MOVIE_SOURCE_ORDER, 'jav_code')).toEqual(['JavDB', 'JavBus', 'StashDB', 'ThePornDB'])
    expect(filterSourcesForCategory(DEFAULT_MOVIE_SOURCE_ORDER, 'movie')).toEqual(['Douban', 'JustWatch', 'IMDb', 'Bangumi', 'TMDB'])
    expect(filterSourcesForCategory(DEFAULT_MOVIE_SOURCE_ORDER, 'tv_episode')).toEqual(['Douban', 'JustWatch', 'IMDb', 'TVmaze', 'Bangumi', 'TMDB'])
    expect(filterSourcesForCategory(DEFAULT_MOVIE_SOURCE_ORDER, 'anime')).toEqual(['Douban', 'JustWatch', 'IMDb', 'Bangumi', 'AniList', 'TMDB'])
    expect(filterSourcesForCategory(DEFAULT_MOVIE_SOURCE_ORDER, 'unknown')).toEqual([])
  })

  it('normalizes order by keeping valid unique entries and appending missing defaults', () => {
    expect(normalizeMovieSourceOrder(['TMDB', 'Invalid', 'JavDB', 'TMDB'])).toEqual([
      'TMDB',
      'JavDB',
      'JavBus',
      'Douban',
      'JustWatch',
      'IMDb',
      'TVmaze',
      'Bangumi',
      'AniList',
      'StashDB',
      'ThePornDB',
    ])
  })

  it('normalizes origins and endpoints safely', () => {
    expect(normalizeOrigin(' https://example.test/ ')).toBe('https://example.test')
    expect(normalizeOrigin('https://user:pass@example.test')).toBeUndefined()
    expect(normalizeOrigin('https://example.test/path')).toBeUndefined()
    expect(normalizeStashDBEndpoint('https://stash.example.test/graphql')).toBe('https://stash.example.test/graphql')
    expect(normalizeStashDBEndpoint('https://user:pass@stash.example.test/graphql')).toBeUndefined()
  })

  it('resolves image origins per source', () => {
    expect(resolveSourceImageOrigins('JavBus', DEFAULT_JAV_ORIGINS.JavBus)).toEqual([DEFAULT_JAV_ORIGINS.JavBus])
    expect(resolveSourceImageOrigins('JavDB', 'https://db.example.test')).toEqual(['https://db.example.test', JAVDB_AVATAR_ORIGIN])
    expect(resolveSourceImageOrigins('Douban', 'https://m.douban.com')).toEqual([...DOUBAN_IMAGE_ORIGINS])
    expect(resolveSourceImageOrigins('JustWatch', 'https://apis.justwatch.com')).toEqual([JUSTWATCH_IMAGE_ORIGIN])
    expect(resolveSourceImageOrigins('IMDb', 'https://v3.sg.media-imdb.com')).toEqual([...IMDB_IMAGE_ORIGINS])
    expect(resolveSourceImageOrigins('TVmaze', 'https://api.tvmaze.com')).toEqual([TVMAZE_IMAGE_ORIGIN])
    expect(resolveSourceImageOrigins('Bangumi', 'https://api.bgm.tv')).toEqual([BANGUMI_IMAGE_ORIGIN])
    expect(resolveSourceImageOrigins('AniList', 'https://graphql.anilist.co')).toEqual([ANILIST_IMAGE_ORIGIN])
    expect(resolveSourceImageOrigins('StashDB', DEFAULT_STASHDB_ORIGIN)).toEqual([DEFAULT_STASHDB_ORIGIN, STASHDB_CDN_ORIGIN])
    expect(resolveSourceImageOrigins('StashDB', 'https://custom.stash.test')).toEqual(['https://custom.stash.test'])
    expect(resolveSourceImageOrigins('ThePornDB', 'https://api.theporndb.net')).toEqual([...THE_PORN_DB_IMAGE_ORIGINS])
    expect(resolveSourceImageOrigins('TMDB', 'https://api.themoviedb.org')).toEqual([TMDB_IMAGE_ORIGIN])
  })
})
