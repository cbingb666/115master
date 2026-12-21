import { MovieCodeAmbiguousError } from '@115master/movie-code'
import { describe, expect, it } from 'vitest'
import { isScraperError } from '../model/errors.ts'
import {
  identifyMedia,
  identifyStrictMovieCode,
  matchMovieCode,
  parseMovieCode,
  requireMovieCode,
  tmdbQuery,
  withFallbackJavId,
  withoutTmdbId,
} from './index.ts'

describe('movie-source identify adapter', () => {
  it('translates MovieCodeAmbiguousError into ScraperError(ambiguous)', () => {
    for (const filename of ['ABC-123 DEF-456.mp4', 'ABC-123.S01E02.mp4']) {
      try {
        identifyStrictMovieCode(filename)
        expect.unreachable()
      }
      catch (error) {
        expect(isScraperError(error, 'ambiguous')).toBe(true)
        expect((error as Error).cause).toBeInstanceOf(MovieCodeAmbiguousError)
      }
    }
    expect(identifyStrictMovieCode('ABC-123.1080p.mp4')).toBe('ABC-123')
    expect(identifyStrictMovieCode('周末.1080p.mp4')).toBeUndefined()
  })

  it('adds fallback jav uniqueid only when movie.code is absent', () => {
    expect(withFallbackJavId({ title: '片名' }, 'ABC-123').uniqueIds).toEqual([{ type: 'jav', value: 'ABC-123' }])
    const withCode = { title: '片名', code: 'STUDIO-001', uniqueIds: [] }
    expect(withFallbackJavId(withCode, 'ABC-123')).toBe(withCode)
  })

  it('re-exports core identification utilities from @115master/movie-code', () => {
    expect(identifyMedia({ filename: 'ABC-123 [tmdb-42].mp4' })).toMatchObject({ code: 'ABC-123', tmdb: { id: 42 } })
    expect(parseMovieCode(' sea 123 ')).toBe('SEA-123')
    expect(requireMovieCode('sea-123')).toBe('SEA-123')
    expect(withoutTmdbId('新片.tmdb-42.mkv')).not.toContain('42')
    expect(tmdbQuery('新片_[tmdbid=42].mkv')).toEqual({ id: 42 })
    expect(matchMovieCode('SEA-123', [
      { id: '1', scene: { duration: 1200 }, codes: ['SEA-123'], titles: [], fingerprintDurations: [] },
    ], 1205)?.id).toBe('1')
  })
})
