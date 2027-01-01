import { describe, expect, it } from 'vitest'
import {
  ANILIST_IMAGE_ORIGIN,
  areCategorySourceOrdersDefault,
  BANGUMI_IMAGE_ORIGIN,
  CINEMETA_API_ORIGIN,
  CINEMETA_IMAGE_ORIGIN,
  createDefaultCategorySourceOrders,
  DEFAULT_CATEGORY_PRIMARY_SOURCE,
  DEFAULT_CATEGORY_SOURCE_ORDERS,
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
  JAVDB_IMAGE_ORIGINS,
  JUSTWATCH_IMAGE_ORIGIN,
  migrateLegacySourceOrderToCategoryOrders,
  MOVIE_SOURCE_REGISTRY,
  normalizeMovieSourceOrder,
  normalizeOrigin,
  normalizeStashDBEndpoint,
  reorderCategoryEnabledSources,
  resolveSourceImageOrigins,
  shouldSkipSourceForTitle,
  STASHDB_CDN_ORIGIN,
  THE_PORN_DB_IMAGE_ORIGINS,
  TMDB_IMAGE_ORIGIN,
  TVMAZE_IMAGE_ORIGIN,
} from './index.ts'

describe('registry', () => {
  it('declares all 14 online sources with key-free first default order and metadata', () => {
    expect(DEFAULT_MOVIE_SOURCE_ORDER).toEqual([
      'JavDB',
      'JavBus',
      'AVBase',
      'LibreDMM',
      'Douban',
      'JustWatch',
      'Cinemeta',
      'IMDb',
      'TVmaze',
      'Bangumi',
      'AniList',
      'TMDB',
      'StashDB',
      'ThePornDB',
    ])
    expect(MOVIE_SOURCE_REGISTRY).toHaveLength(14)
    expect(DEFAULT_KEY_FREE_MOVIE_SOURCES).toEqual([
      'JavDB',
      'JavBus',
      'AVBase',
      'Douban',
      'JustWatch',
      'Cinemeta',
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
    expect(getMovieSourceMeta('Douban').backgroundMinIntervalMs).toBe(800)
    expect(getMovieSourceMeta('Douban').tripOnHttpStatuses).toEqual([403, 418, 429, 302])
    expect(getMovieSourceMeta('Cinemeta')).toMatchObject({
      defaultOrigin: CINEMETA_API_ORIGIN,
      authType: 'none',
      defaultEnabledInGallery: true,
      categories: ['movie', 'tv_episode'],
      tripOnHttpStatuses: [403, 418, 429],
    })
    expect(getMovieSourceMeta('AniList').skipPureCjkTitle).toBe(true)
    expect(shouldSkipSourceForTitle('AniList', '葬送的芙莉莲')).toBe(true)
    expect(shouldSkipSourceForTitle('AniList', '葬送的芙莉莲', 'Sousou no Frieren')).toBe(false)
    expect(shouldSkipSourceForTitle('Bangumi', '葬送的芙莉莲')).toBe(false)
    expect(isMovieSourceId('Douban')).toBe(true)
    expect(isMovieSourceId('Unknown')).toBe(false)
  })

  it('routes sources cleanly by media category', () => {
    expect(isSourceSupportedForCategory('JavDB', 'jav_code')).toBe(true)
    expect(isSourceSupportedForCategory('Douban', 'jav_code')).toBe(false)
    expect(isSourceSupportedForCategory('TVmaze', 'movie')).toBe(false)
    expect(isSourceSupportedForCategory('TVmaze', 'tv_episode')).toBe(true)
    expect(isSourceSupportedForCategory('AniList', 'anime')).toBe(true)
    expect(filterSourcesForCategory(DEFAULT_MOVIE_SOURCE_ORDER, 'jav_code')).toEqual(['JavDB', 'JavBus', 'AVBase', 'LibreDMM', 'StashDB', 'ThePornDB'])
    expect(filterSourcesForCategory(DEFAULT_MOVIE_SOURCE_ORDER, 'movie')).toEqual(['Douban', 'JustWatch', 'Cinemeta', 'IMDb', 'Bangumi', 'TMDB'])
    expect(filterSourcesForCategory(DEFAULT_MOVIE_SOURCE_ORDER, 'tv_episode')).toEqual(['Douban', 'JustWatch', 'Cinemeta', 'IMDb', 'TVmaze', 'Bangumi', 'TMDB'])
    expect(filterSourcesForCategory(DEFAULT_MOVIE_SOURCE_ORDER, 'anime')).toEqual(['Douban', 'JustWatch', 'IMDb', 'Bangumi', 'AniList', 'TMDB'])
    expect(filterSourcesForCategory(DEFAULT_MOVIE_SOURCE_ORDER, 'unknown')).toEqual([])
  })

  it('normalizes order by keeping valid unique entries and appending missing defaults', () => {
    expect(normalizeMovieSourceOrder(['TMDB', 'Invalid', 'JavDB', 'TMDB'])).toEqual([
      'TMDB',
      'JavDB',
      'JavBus',
      'AVBase',
      'LibreDMM',
      'Douban',
      'JustWatch',
      'Cinemeta',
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
    expect(resolveSourceImageOrigins('JavBus', DEFAULT_JAV_ORIGINS.JavBus)).toEqual([DEFAULT_JAV_ORIGINS.JavBus, 'https://pics.dmm.co.jp'])
    expect(resolveSourceImageOrigins('JavBus', 'https://bus.example.test')).toEqual(['https://bus.example.test', 'https://pics.dmm.co.jp'])
    expect(resolveSourceImageOrigins('JavDB', 'https://db.example.test')).toEqual(['https://db.example.test', ...JAVDB_IMAGE_ORIGINS])
    expect(resolveSourceImageOrigins('Douban', 'https://m.douban.com')).toEqual([...DOUBAN_IMAGE_ORIGINS])
    expect(resolveSourceImageOrigins('JustWatch', 'https://apis.justwatch.com')).toEqual([JUSTWATCH_IMAGE_ORIGIN])
    expect(resolveSourceImageOrigins('Cinemeta', CINEMETA_API_ORIGIN)).toEqual([CINEMETA_IMAGE_ORIGIN])
    expect(resolveSourceImageOrigins('IMDb', 'https://v3.sg.media-imdb.com')).toEqual([...IMDB_IMAGE_ORIGINS])
    expect(resolveSourceImageOrigins('TVmaze', 'https://api.tvmaze.com')).toEqual([TVMAZE_IMAGE_ORIGIN])
    expect(resolveSourceImageOrigins('Bangumi', 'https://api.bgm.tv')).toEqual([BANGUMI_IMAGE_ORIGIN])
    expect(resolveSourceImageOrigins('AniList', 'https://graphql.anilist.co')).toEqual([ANILIST_IMAGE_ORIGIN])
    expect(resolveSourceImageOrigins('StashDB', DEFAULT_STASHDB_ORIGIN)).toEqual([DEFAULT_STASHDB_ORIGIN, STASHDB_CDN_ORIGIN])
    expect(resolveSourceImageOrigins('StashDB', 'https://custom.stash.test')).toEqual(['https://custom.stash.test'])
    expect(resolveSourceImageOrigins('ThePornDB', 'https://api.theporndb.net')).toEqual([...THE_PORN_DB_IMAGE_ORIGINS])
    expect(resolveSourceImageOrigins('TMDB', 'https://api.themoviedb.org')).toEqual([TMDB_IMAGE_ORIGIN])
  })

  it('defines four-category default orders, primary sources, legacy migration, and remembered-slot reordering', () => {
    expect(DEFAULT_CATEGORY_SOURCE_ORDERS.movie).toEqual(['Douban', 'Cinemeta', 'IMDb', 'Bangumi', 'JustWatch', 'TMDB'])
    expect(DEFAULT_CATEGORY_SOURCE_ORDERS.tv_episode).toEqual(['Douban', 'Cinemeta', 'IMDb', 'TVmaze', 'Bangumi', 'JustWatch', 'TMDB'])
    expect(DEFAULT_CATEGORY_SOURCE_ORDERS.anime).toEqual(['Bangumi', 'AniList', 'Douban', 'JustWatch', 'IMDb', 'TMDB'])
    expect(DEFAULT_CATEGORY_SOURCE_ORDERS.jav_code).toEqual(['JavDB', 'JavBus', 'AVBase', 'LibreDMM', 'StashDB', 'ThePornDB'])
    expect(DEFAULT_CATEGORY_PRIMARY_SOURCE).toEqual({
      movie: 'Douban',
      tv_episode: 'Douban',
      anime: 'Bangumi',
      jav_code: 'JavDB',
    })
    expect(areCategorySourceOrdersDefault(createDefaultCategorySourceOrders())).toBe(true)

    const fromOldDefault = migrateLegacySourceOrderToCategoryOrders([
      'JavBus',
      'JavDB',
      'StashDB',
      'ThePornDB',
      'TMDB',
      'Douban',
      'JustWatch',
      'IMDb',
      'TVmaze',
      'Bangumi',
      'AniList',
    ])
    expect(areCategorySourceOrdersDefault(fromOldDefault)).toBe(true)

    const fromCustom = migrateLegacySourceOrderToCategoryOrders(['JavBus', 'StashDB', 'JavDB', 'JustWatch', 'Douban'])
    expect(fromCustom.jav_code).toEqual(['JavBus', 'StashDB', 'AVBase', 'LibreDMM', 'JavDB', 'ThePornDB'])
    expect(fromCustom.movie).toEqual(['JustWatch', 'Cinemeta', 'IMDb', 'Bangumi', 'Douban', 'TMDB'])
    expect(fromCustom.anime).toEqual(['Bangumi', 'AniList', 'JustWatch', 'Douban', 'IMDb', 'TMDB'])
    expect(areCategorySourceOrdersDefault(fromCustom)).toBe(false)

    const full = ['Douban', 'JustWatch', 'IMDb', 'Bangumi', 'TMDB'] as const
    const enabled = new Set<'Douban' | 'IMDb' | 'Bangumi'>(['Douban', 'IMDb', 'Bangumi'])
    const reordered = reorderCategoryEnabledSources(full, enabled, ['IMDb', 'Douban', 'Bangumi'])
    expect(reordered).toEqual(['IMDb', 'JustWatch', 'Douban', 'Bangumi', 'TMDB'])
  })
})
