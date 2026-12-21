import { describe, expect, it } from 'vitest'
import {
  EPISODE_PATTERN,
  extractTmdbIds,
  identifyMedia,
  identifyStrictMovieCode,
  isEpisodicFilename,
  matchMovieCode,
  MovieCodeAmbiguousError,
  parseMovieCode,
  requireMovieCode,
  tmdbQuery,
  withoutTmdbId,
} from './index.ts'

describe('identify', () => {
  it('identifies movie codes and TMDB queries in lenient and strict modes', () => {
    expect(identifyMedia({ filename: 'ABC-123 [tmdb-42].mp4' })).toMatchObject({
      code: 'ABC-123',
      codeAmbiguous: false,
      isEpisodic: false,
      tmdb: { id: 42 },
      tmdbIds: ['42'],
    })

    expect(identifyMedia({ filename: '雾港来信 [tmdb-42].mp4' })).toMatchObject({
      code: undefined,
      codeAmbiguous: false,
      tmdb: { id: 42 },
      tmdbIds: ['42'],
    })

    expect(identifyMedia({ filename: 'ABC-123 DEF-456.mp4' }, { mode: 'strict' })).toMatchObject({
      code: undefined,
      codeAmbiguous: true,
    })

    expect(identifyMedia({ filename: 'ABC-123.S01E02.mp4' }, { mode: 'strict' })).toMatchObject({
      code: undefined,
      codeAmbiguous: true,
      isEpisodic: true,
    })

    expect(identifyMedia({ filename: '周末.1080p.mp4' }, { mode: 'strict' })).toMatchObject({
      code: undefined,
      codeAmbiguous: false,
      tmdb: { title: '周末' },
    })
  })

  it('throws MovieCodeAmbiguousError with candidates on strict conflicts', () => {
    try {
      identifyStrictMovieCode('ABC-123 DEF-456.mp4')
      expect.unreachable()
    }
    catch (error) {
      expect(error).toBeInstanceOf(MovieCodeAmbiguousError)
      expect((error as MovieCodeAmbiguousError).candidates).toEqual(['ABC-123', 'DEF-456'])
    }

    try {
      identifyStrictMovieCode('ABC-123.S01E02.mp4')
      expect.unreachable()
    }
    catch (error) {
      expect(error).toBeInstanceOf(MovieCodeAmbiguousError)
      expect((error as MovieCodeAmbiguousError).candidates).toEqual(['ABC-123'])
    }

    expect(identifyStrictMovieCode('ABC-123.1080p.mp4')).toBe('ABC-123')
    expect(identifyStrictMovieCode('周末.1080p.mp4')).toBeUndefined()
  })

  it('parses and matches movie codes with duration disambiguation', () => {
    expect(parseMovieCode(' sea 123 ')).toBe('SEA-123')
    expect(requireMovieCode('sea-123')).toBe('SEA-123')
    expect(() => requireMovieCode('SEA-123.mp4')).toThrow('番号')

    const match = matchMovieCode('SEA-123', [
      { id: '1', scene: { duration: 1200 }, codes: ['SEA-123'], titles: [], fingerprintDurations: [] },
      { id: '2', scene: { duration: 300 }, codes: ['SEA-123'], titles: [], fingerprintDurations: [] },
    ], 1205)
    expect(match?.id).toBe('1')
  })

  it('extracts TMDB queries, TMDB ids, and episodic markers', () => {
    expect(EPISODE_PATTERN.test('剧集.S01E02.mkv')).toBe(true)
    expect(isEpisodicFilename('第 2 集.mp4')).toBe(true)
    expect(extractTmdbIds('新片 [tmdb-42].mkv', ['15', '42'])).toEqual(['42', '15'])
    expect(tmdbQuery('新片.mp4', ['15'])).toEqual({ id: 15 })
    expect(tmdbQuery('新片 {tmdb-42}.mkv', ['15'])).toBeUndefined()
    expect(tmdbQuery('新片_[tmdbid=42].mkv')).toEqual({ id: 42 })
    expect(withoutTmdbId('新片.tmdb-42.mkv')).not.toContain('42')
    expect(tmdbQuery('雾港来信 (2024).1080p.mp4')).toEqual({ title: '雾港来信', year: '2024' })
    expect(tmdbQuery('雾港来信.Mist Harbor (2024) - 1080p.Blu-ray.mkv')).toEqual({
      title: '雾港来信',
      englishTitle: 'Mist Harbor',
      year: '2024',
    })
    expect(tmdbQuery('Glass,Island,2,2006,BluRay,1080p.mkv')).toEqual({ title: 'Glass Island 2', year: '2006' })
    for (const name of ['IMG_1234.mp4', 'S01E02.mkv', 'ABC-123.mp4', '演示@站点.mp4', 'demo/片名.mp4'])
      expect(tmdbQuery(name)).toBeUndefined()
  })
})
