import { describe, expect, it } from 'vitest'
import {
  DEFAULT_JAV_ORIGINS,
  DEFAULT_MOVIE_SOURCE_ORDER,
  DEFAULT_STASHDB_ORIGIN,
  getMovieSourceMeta,
  isMovieSourceId,
  JAVDB_AVATAR_ORIGIN,
  MOVIE_SOURCE_REGISTRY,
  normalizeMovieSourceOrder,
  normalizeOrigin,
  normalizeStashDBEndpoint,
  resolveSourceImageOrigins,
  STASHDB_CDN_ORIGIN,
  THE_PORN_DB_IMAGE_ORIGINS,
  TMDB_IMAGE_ORIGIN,
} from './index.ts'

describe('registry', () => {
  it('declares all five sources with default order and metadata', () => {
    expect(DEFAULT_MOVIE_SOURCE_ORDER).toEqual(['JavBus', 'JavDB', 'StashDB', 'ThePornDB', 'TMDB'])
    expect(MOVIE_SOURCE_REGISTRY).toHaveLength(5)
    expect(getMovieSourceMeta('JavDB').capabilities).toContain('comments')
    expect(getMovieSourceMeta('StashDB').capabilities).toEqual(['code', 'oshash'])
    expect(getMovieSourceMeta('TMDB').capabilities).toEqual(['tmdbId', 'titleYear'])
    expect(isMovieSourceId('JavBus')).toBe(true)
    expect(isMovieSourceId('Unknown')).toBe(false)
  })

  it('normalizes order by keeping valid unique entries and appending missing defaults', () => {
    expect(normalizeMovieSourceOrder(['TMDB', 'Invalid', 'JavDB', 'TMDB'])).toEqual([
      'TMDB',
      'JavDB',
      'JavBus',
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
    expect(resolveSourceImageOrigins('StashDB', DEFAULT_STASHDB_ORIGIN)).toEqual([DEFAULT_STASHDB_ORIGIN, STASHDB_CDN_ORIGIN])
    expect(resolveSourceImageOrigins('StashDB', 'https://custom.stash.test')).toEqual(['https://custom.stash.test'])
    expect(resolveSourceImageOrigins('ThePornDB', 'https://api.theporndb.net')).toEqual([...THE_PORN_DB_IMAGE_ORIGINS])
    expect(resolveSourceImageOrigins('TMDB', 'https://api.themoviedb.org')).toEqual([TMDB_IMAGE_ORIGIN])
  })
})
