import { describe, expect, it } from 'vitest'
import {
  EPISODE_PATTERN,
  extractEpisodeInfo,
  extractExplicitIds,
  extractQualityTags,
  extractTmdbIds,
  identifyMedia,
  identifyStrictMovieCode,
  isEpisodicFilename,
  matchMovieCode,
  MovieCodeAmbiguousError,
  parseMediaIdentity,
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

  it('supports TV episode queries in tmdbQuery and four-category parsing', () => {
    expect(tmdbQuery('庆余年.S01E02.1080p.WEB-DL.mkv')).toEqual({
      title: '庆余年',
      mediaType: 'tv',
      season: 1,
      episode: 2,
    })
    expect(tmdbQuery('Breaking.Bad.S02E05.2009.1080p.BluRay.mkv')).toEqual({
      title: 'Breaking Bad',
      mediaType: 'tv',
      year: '2009',
      season: 2,
      episode: 5,
    })
    expect(tmdbQuery('S01E03.mkv', [], { parentDirName: '绝命毒师.Breaking Bad (2008)' })).toEqual({
      title: '绝命毒师',
      englishTitle: 'Breaking Bad',
      year: '2008',
      mediaType: 'tv',
      season: 1,
      episode: 3,
    })
  })

  it('classifies jav_code, movie, tv_episode, anime, and unknown with metadata extraction', () => {
    /** 1. jav_code */
    const jav = identifyMedia({ filename: 'SSIS-001.4K.HEVC.中字.mp4' }, { mode: 'strict' })
    expect(jav.parsed).toMatchObject({
      category: 'jav_code',
      javCode: 'SSIS-001',
      confidence: 'high',
    })
    expect(jav.parsed.qualityTags).toEqual(expect.arrayContaining(['4K', 'HEVC', '中字']))

    /** 2. movie（双语 + 年份 + 显式 ID + 画质） */
    const movie = identifyMedia({ filename: '星际穿越.Interstellar.2014.2160p.REMUX.HDR.Atmos.[imdb-tt0816692].[douban-1889243].mkv' }, { mode: 'strict' })
    expect(movie.parsed).toMatchObject({
      category: 'movie',
      title: '星际穿越',
      altTitle: 'Interstellar',
      year: 2014,
      explicitIds: { imdb: 'tt0816692', douban: '1889243' },
      confidence: 'high',
    })
    expect(movie.parsed.qualityTags).toEqual(expect.arrayContaining(['4K', 'HDR', 'REMUX', 'Atmos']))

    // 3. tv_episode（常规剧集多种季集格式）
    expect(identifyMedia({ filename: '庆余年.01x02.1080P.mkv' }, { mode: 'strict' }).parsed).toMatchObject({
      category: 'tv_episode',
      title: '庆余年',
      season: 1,
      episode: 2,
      confidence: 'high',
    })
    expect(identifyMedia({ filename: '三体 第1季 第03集 4K.mp4' }, { mode: 'strict' }).parsed).toMatchObject({
      category: 'tv_episode',
      title: '三体',
      season: 1,
      episode: 3,
      confidence: 'high',
    })
    expect(identifyMedia({ filename: '漫长的季节.EP06.2023.1080p.WEB-DL.mkv' }, { mode: 'strict' }).parsed).toMatchObject({
      category: 'tv_episode',
      title: '漫长的季节',
      year: 2023,
      episode: 6,
      confidence: 'high',
    })

    /** 4. anime（字幕组 + 方括号/破折号集数 + 双语） */
    const ani1 = identifyMedia({ filename: '[ANi] 葬送的芙莉莲 - 01 [1080P][Baha][WEB-DL][AAC AVC][CHT].mp4' }, { mode: 'strict' })
    expect(ani1.parsed).toMatchObject({
      category: 'anime',
      title: '葬送的芙莉莲',
      episode: 1,
      confidence: 'high',
    })
    expect(ani1.tmdb).toEqual({
      title: '葬送的芙莉莲',
      mediaType: 'tv',
      episode: 1,
    })
    expect(ani1.parsed.qualityTags).toEqual(expect.arrayContaining(['1080P', 'AVC', 'WEB-DL', '中字']))

    const ani2 = identifyMedia({ filename: '[LoliHouse] Sousou no Frieren - 12 [WebRip 1080p HEVC-10bit].mkv' }, { mode: 'strict' })
    expect(ani2.parsed).toMatchObject({
      category: 'anime',
      title: 'Sousou no Frieren',
      episode: 12,
      confidence: 'high',
    })

    const ani3 = identifyMedia({ filename: '【喵萌奶茶屋】孤独摇滚！ [04][1080p][简日双语].mp4' }, { mode: 'strict' })
    expect(ani3.parsed).toMatchObject({
      category: 'anime',
      title: '孤独摇滚!',
      episode: 4,
      confidence: 'high',
    })

    /** 5. 父目录回退（含跳过 Season 1 季目录） */
    const bareEp = identifyMedia({
      filename: 'S01E01.mkv',
      parentDirNames: ['Season 1', '庆余年 (2019)'],
    }, { mode: 'strict' })
    expect(bareEp.parsed).toMatchObject({
      category: 'tv_episode',
      title: '庆余年',
      year: 2019,
      season: 1,
      episode: 1,
    })

    const bareNum = identifyMedia({
      filename: '05.mkv',
      parentDirNames: ['第2季', '权力的游戏 Game of Thrones (2011)'],
    }, { mode: 'strict' })
    expect(bareNum.parsed).toMatchObject({
      category: 'tv_episode',
      title: '权力的游戏',
      altTitle: 'Game of Thrones',
      year: 2011,
      season: 2,
      episode: 5,
    })

    // 6. unknown（无意义拍摄名、纯数字、无父目录裸集名、严格模式番号冲突 → 0 网络请求，tmdb 亦必须为 undefined）
    for (const name of [
      'IMG_1234.mp4',
      'IMG_20250101_123456.mp4',
      'VID_20250101_123456.mp4',
      'PXL_20240501.mp4',
      'WeChat_20250101.mp4',
      '12345678.mp4',
      '01.mkv',
      'S01E01.mkv',
      'ABC-123 DEF-456.mp4',
      'ABC-123.S01E02.mp4',
    ]) {
      const result = identifyMedia({ filename: name }, { mode: 'strict' })
      expect(result.parsed.category, name).toBe('unknown')
      expect(result.tmdb, name).toBeUndefined()
    }

    /** 7. 独立辅助函数与显式 ID 标记不被误判为番号 */
    const explicitMovie = identifyMedia({ filename: '雾港来信 [tmdb-42].mp4' })
    expect(explicitMovie.code).toBeUndefined()
    expect(explicitMovie.parsed).toMatchObject({
      category: 'movie',
      title: '雾港来信',
      explicitIds: { tmdb: '42' },
    })
    expect(extractExplicitIds('片名 [tmdb-123] [tt0816692] [douban-1889243].mkv')).toEqual({
      tmdb: '123',
      imdb: 'tt0816692',
      douban: '1889243',
    })
    expect(extractEpisodeInfo('剧名 S02E10')).toMatchObject({ season: 2, episode: 10 })
    expect(extractQualityTags('电影.2160p.DV.HDR10+.x265.10bit.BluRay.国粤.mkv')).toEqual(
      expect.arrayContaining(['4K', 'HDR', 'DV', 'HEVC', 'BluRay', '10bit', '国语', '粤语']),
    )
    expect(parseMediaIdentity('流浪地球 2019.mp4')).toMatchObject({
      category: 'movie',
      title: '流浪地球',
      year: 2019,
      confidence: 'high',
    })
  })
})
