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

  it('couples different titles only when the movie code matches', () => {
    expect(matchMovieCode('TST-123', [
      { id: 'same-code', scene: {}, codes: ['TST-123'], titles: ['完全不同的标题'], fingerprintDurations: [] },
    ])?.id).toBe('same-code')
    expect(matchMovieCode('TST-123', [
      { id: 'other-code', scene: {}, codes: ['OTH-999'], titles: ['TST-123'], fingerprintDurations: [] },
    ])).toBeUndefined()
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

  it('handles M3 real-world edge cases: multi-season, anime variants, numeric titles, non-JAV guards, and camera/screen recordings', () => {
    /** 1. 标题内置 4 位年份不被误当发行年份（如 请回答1988 / 银翼杀手2049） */
    expect(identifyMedia({ filename: '请回答1988.Reply.1988.S01E01.1080p.mkv' }, { mode: 'strict' }).parsed).toMatchObject({
      category: 'tv_episode',
      title: '请回答1988',
      altTitle: 'Reply 1988',
      year: undefined,
      season: 1,
      episode: 1,
    })
    expect(identifyMedia({ filename: '银翼杀手2049.Blade.Runner.2049.2017.2160p.BluRay.mkv' }, { mode: 'strict' }).parsed).toMatchObject({
      category: 'movie',
      title: '银翼杀手2049',
      altTitle: 'Blade Runner 2049',
      year: 2017,
    })

    /** 2. 经典纯数字片名带发行年份或画质标签不被误拦为 unknown */
    expect(identifyMedia({ filename: '1917.2019.2160p.BluRay.HDR.mkv' }, { mode: 'strict' }).parsed).toMatchObject({
      category: 'movie',
      title: '1917',
      year: 2019,
      confidence: 'high',
    })
    expect(identifyMedia({ filename: '2012.2009.1080p.BluRay-CHD.mkv' }, { mode: 'strict' }).parsed).toMatchObject({
      category: 'movie',
      title: '2012',
      year: 2009,
    })
    expect(identifyMedia({ filename: '300.2006.1080p.REMUX-WiKi.mkv' }, { mode: 'strict' }).parsed).toMatchObject({
      category: 'movie',
      title: '300',
      year: 2006,
    })

    /** 3. 多季剧集、无"第"字集数、压制组尾缀与裸集多级父目录回退 */
    expect(identifyMedia({ filename: '庆余年.第二季.第05集.4K修复.mp4' }, { mode: 'strict' }).parsed).toMatchObject({
      category: 'tv_episode',
      title: '庆余年',
      season: 2,
      episode: 5,
    })
    expect(identifyMedia({ filename: '琅琊榜 05集 1080p-FRDS.mkv' }, { mode: 'strict' }).parsed).toMatchObject({
      category: 'tv_episode',
      title: '琅琊榜',
      episode: 5,
    })
    expect(identifyMedia({
      filename: 'SP01.mkv',
      parentDirNames: ['Specials', '葬送的芙莉莲 (2023)'],
    }, { mode: 'strict' }).parsed).toMatchObject({
      category: 'tv_episode',
      title: '葬送的芙莉莲',
      year: 2023,
      episode: 1,
    })

    /** 4. 动画双语斜杠分隔、[01v2]/[12END]、OVA/SP 与剧场版区分 */
    expect(identifyMedia({
      filename: '[喵萌奶茶屋] 间谍过家家 / SPY×FAMILY [01][1080p][简日双语].mp4',
    }, { mode: 'strict' }).parsed).toMatchObject({
      category: 'anime',
      title: '间谍过家家',
      altTitle: 'SPY×FAMILY',
      episode: 1,
      confidence: 'high',
    })
    expect(identifyMedia({
      filename: '[桜都字幕组] 孤独摇滚！ [01v2][1080p][简体内嵌].mp4',
    }, { mode: 'strict' }).parsed).toMatchObject({
      category: 'anime',
      title: '孤独摇滚!',
      episode: 1,
    })
    expect(identifyMedia({
      filename: '[ANi] 迷宫饭 - 24 END [1080P][Baha].mp4',
    }, { mode: 'strict' }).parsed).toMatchObject({
      category: 'anime',
      title: '迷宫饭',
      episode: 24,
    })
    expect(identifyMedia({
      filename: '[LoliHouse] 进击的巨人 OVA01 [1080p].mkv',
    }, { mode: 'strict' }).parsed).toMatchObject({
      category: 'anime',
      title: '进击的巨人',
      episode: 1,
    })
    const animeMovie = identifyMedia({
      filename: '[VCB-Studio] 紫罗兰永恒花园 剧场版 [Ma10p_1080p].mkv',
    }, { mode: 'strict' }).parsed
    expect(animeMovie).toMatchObject({
      category: 'anime',
      title: '紫罗兰永恒花园 剧场版',
    })
    expect(animeMovie.episode).toBeUndefined()

    /** 5. 非番号防误判（技术编码/数据库ID/剧集/日期/分辨率）并守住主流番号召回 */
    for (const nonJav of [
      '星际穿越.H264.1080p.mkv',
      '星际穿越.HEVC-10BIT.mkv',
      '星际穿越.TMDB-42.mkv',
      '庆余年.S01E01.4K-60FPS.mkv',
      '测试电影.2024-01.1080p.mp4',
      '测试电影.HDR-10.WEB-DL.mkv',
      '测试电影.PART-01.1080p.mkv',
    ]) {
      const id = identifyMedia({ filename: nonJav }, { mode: 'strict' })
      expect(id.code, nonJav).toBeUndefined()
      expect(id.parsed.category, nonJav).not.toBe('jav_code')
    }
    for (const javName of ['SSIS-001.mp4', 'IPX-534.1080p.mp4', 'MIDV-001.mkv', 'FC2-PPV-1234567.mp4']) {
      expect(identifyMedia({ filename: javName }, { mode: 'strict' }).parsed.category, javName).toBe('jav_code')
    }

    /** 6. 无意义拍摄/录屏/社交导出/纯时间戳全部拦截为 unknown（0 外部请求） */
    for (const junk of [
      'IMG_20250101_123456.mp4',
      'VID_20250101_120000.mp4',
      'MOV_0123.mov',
      'DJI_0042.mp4',
      'GOPR0123.mp4',
      'C0012.mp4',
      'Screen Recording 2025-01-01 at 12.00.00.mov',
      'RPReplay_Final1700000000.mp4',
      '微信视频20250101_120000.mp4',
      'mmexport1700000000000.mp4',
      '2025-01-01 12-00-00.mp4',
      '20250101_120000.mp4',
      '1735689600.mp4',
      'demo/片名.mp4',
    ]) {
      const id = identifyMedia({ filename: junk }, { mode: 'strict' })
      expect(id.parsed.category, junk).toBe('unknown')
      expect(id.tmdb, junk).toBeUndefined()
    }
  })
})

describe('filename identity parsing regressions', () => {
  it('strips known site prefixes and decorations while preserving invalid filename guards', () => {
    expect(parseMediaIdentity('www.98T.la@ The Tudors S01E01 - 1080p.BluRay.REMUX.AVC.TrueHD.5.1-NOGRP.mkv')).toMatchObject({
      category: 'tv_episode',
      title: 'The Tudors',
      season: 1,
      episode: 1,
    })
    expect(parseMediaIdentity('www.98T.la@1 (1).mp4', { parentDirName: 'www.98T.la@一箱情缘 (2024)' })).toMatchObject({
      category: 'tv_episode',
      title: '一箱情缘',
      year: 2024,
      season: 1,
      episode: 1,
    })
    expect(parseMediaIdentity('www.98T.la@1991_情事.mkv')).toMatchObject({
      category: 'movie',
      title: '情事',
      year: 1991,
    })
    expect(parseMediaIdentity('Portrait.of.a.Beauty.2008.1080p.BluRay.x264.DTS-10012@MKVHome.mkv')).toMatchObject({
      category: 'movie',
      title: 'Portrait of a Beauty',
      year: 2008,
    })
    expect(parseMediaIdentity('演示@站点.mp4').category).toBe('unknown')
    expect(parseMediaIdentity('www.98T.la@演示@站点.mp4').category).toBe('unknown')
    expect(parseMediaIdentity('www.98T.la@share_db86f06fdfbf31573ca6828ac0716d22').category).toBe('unknown')
    expect(parseMediaIdentity('剪辑.mp4').category).toBe('unknown')
    expect(parseMediaIdentity('www.98T.la@莫妮卡贝鲁奇床戏大合集-意大利国宝级女星iris2.mp4').category).toBe('unknown')
    expect(tmdbQuery('演示@站点.mp4')).toBeUndefined()
    expect(tmdbQuery('www.98T.la@1 (1).mp4', [], { parentDirNames: ['www.98T.la@一箱情缘 (2024)'] })).toEqual({
      title: '一箱情缘',
      year: '2024',
      mediaType: 'tv',
      season: 1,
      episode: 1,
    })
  })

  it('keeps CHS/CHT as subtitle tags rather than anime signals', () => {
    expect(parseMediaIdentity('Fanta.G.Spot.2022.EP01.HD1080P.X264.AAC.Korean.CHS.BDYS.mp4')).toMatchObject({
      category: 'tv_episode',
      title: 'Fanta G Spot',
      year: 2022,
      season: 1,
      episode: 1,
    })
    for (const subtitleTag of ['CHS', 'CHT']) {
      expect(parseMediaIdentity(`五感图.${subtitleTag}.1080p.mp4`), subtitleTag).toMatchObject({
        category: 'movie',
        title: '五感图',
      })
    }
    expect(parseMediaIdentity('[SubsPlease] Frieren - 01 (1080p) [CHT].mkv')).toMatchObject({
      category: 'anime',
      title: 'Frieren',
      episode: 1,
    })
  })

  it('extracts fan-sub group, title, and default season from bracketed anime filenames', () => {
    expect(parseMediaIdentity('[Comicat][Kuzu no Honkai][BDRIP][01][GB][720P][x264_AAC].mp4')).toMatchObject({
      category: 'anime',
      title: 'Kuzu no Honkai',
      season: 1,
      episode: 1,
    })
    expect(parseMediaIdentity('[SomeGroup][Generic Title][02][BDRIP][1080p].mkv')).toMatchObject({
      category: 'anime',
      title: 'Generic Title',
      season: 1,
      episode: 2,
    })
  })

  it('normalizes bilingual titles, release-group prefixes, dashes, and year suffixes', () => {
    expect(parseMediaIdentity('3D肉蒲团之极乐宝鉴.3-D Sex and Zen Extreme Ecstasy (2011) - 1080p.Blu-ray Remux.H.264.DTS-HD 5.1.ts')).toMatchObject({
      category: 'movie',
      title: '3D肉蒲团之极乐宝鉴',
      altTitle: '3-D Sex and Zen Extreme Ecstasy',
      year: 2011,
    })
    const releaseGroupTitle = parseMediaIdentity('47BT.纯真时代.2015.BluRay.1080p.10Bit.HEVC.DDP5.1.mkv')
    expect(releaseGroupTitle).toMatchObject({
      category: 'movie',
      title: '纯真时代',
      year: 2015,
    })
    expect(releaseGroupTitle.altTitle).toBeUndefined()
    expect(parseMediaIdentity('Малена--Malèna.2000.драма.США.MPEG4-AVC.BluRay-Remux 1080p.RUS.ITA.mkv')).toMatchObject({
      category: 'movie',
      title: 'Malèna',
      altTitle: 'Малена',
      year: 2000,
    })
    expect(parseMediaIdentity('外出2005.mp4')).toMatchObject({
      category: 'movie',
      title: '外出',
      year: 2005,
    })
    expect(parseMediaIdentity('www.98T.la@1997_泰坦尼克号.mkv')).toMatchObject({
      category: 'movie',
      title: '泰坦尼克号',
      year: 1997,
    })
    expect(tmdbQuery('外出2005.mp4')).toEqual({ title: '外出', year: '2005' })
    expect(tmdbQuery('47BT.纯真时代.2015.BluRay.1080p.10Bit.HEVC.DDP5.1.mkv')).toEqual({ title: '纯真时代', year: '2015' })
  })

  it('parses numeric-prefixed codes and matches short source records equivalently', () => {
    expect(parseMovieCode('200GANA-1986')).toBe('200GANA-1986')
    expect(parseMovieCode('200 GANA 1986')).toBe('200GANA-1986')
    expect(parseMovieCode('261ARA-340')).toBe('261ARA-340')
    expect(parseMovieCode('200GANA1986')).toBe('GANA-1986')
    expect(identifyMedia({ filename: 'jpsao.com-200GANA-1986.mp4' }, { mode: 'strict' })).toMatchObject({
      code: '200GANA-1986',
      parsed: { category: 'jav_code', javCode: '200GANA-1986' },
    })

    const shortCandidate = [{ id: 'short', scene: { duration: 1200 }, codes: ['GANA-1986'], titles: [], fingerprintDurations: [] }]
    expect(matchMovieCode('200GANA-1986', shortCandidate)?.id).toBe('short')
    expect(matchMovieCode('GANA-1986', [
      { id: 'full', scene: {}, codes: ['200GANA-1986'], titles: [], fingerprintDurations: [] },
    ])?.id).toBe('full')
    expect(matchMovieCode('200GANA-1986', [
      { id: 'other-prefix', scene: {}, codes: ['261GANA-1986'], titles: [], fingerprintDurations: [] },
    ])).toBeUndefined()
    expect(matchMovieCode('200GANA-1986', [
      { id: 'title-full', scene: {}, codes: [], titles: ['Title 200GANA-1986'], fingerprintDurations: [] },
    ])?.id).toBe('title-full')
    expect(matchMovieCode('200GANA-1986', [
      { id: 'title-short', scene: {}, codes: [], titles: ['Title GANA-1986'], fingerprintDurations: [] },
    ])?.id).toBe('title-short')
    expect(matchMovieCode('GANA-1986', [
      { id: 'title-prefixed', scene: {}, codes: [], titles: ['261GANA-1986'], fingerprintDurations: [] },
    ])?.id).toBe('title-prefixed')

    const candidate = (id: string, code: string) => ({ id, scene: {}, codes: [code], titles: [], fingerprintDurations: [] })
    expect(matchMovieCode('100ABC123', [candidate('same', '100ABC-123')])?.id).toBe('same')
    expect(matchMovieCode('100ABC123', [candidate('short', 'ABC-123')])?.id).toBe('short')
    expect(matchMovieCode('100ABC123', [candidate('other-prefix', '200ABC-123')])).toBeUndefined()
    expect(matchMovieCode('100ABC-123', [candidate('other-prefix', '200ABC-123')])).toBeUndefined()
    expect(matchMovieCode('100ABC-123', [candidate('other-compact', '200ABC123')])).toBeUndefined()
    expect(matchMovieCode('200GANA1986', [candidate('same', '200GANA-1986')])?.id).toBe('same')
    expect(matchMovieCode('200GANA1986', [candidate('other-prefix', '261GANA-1986')])).toBeUndefined()
    expect(matchMovieCode('200GANA-1986', [
      { id: 'other-title-prefix', scene: {}, codes: [], titles: ['Title 261GANA-1986'], fingerprintDurations: [] },
    ])).toBeUndefined()
  })
})

describe('glued episode markers and parent directory context', () => {
  it('parses glued EP markers after letter/CJK titles inside release-tag noise', () => {
    expect(parseMediaIdentity('SampleShowEP01.mkv')).toMatchObject({
      category: 'tv_episode',
      title: 'SampleShow',
      season: 1,
      episode: 1,
    })
    expect(parseMediaIdentity('SampleShowEP24.1080p.WEB-DL.mkv')).toMatchObject({
      category: 'tv_episode',
      title: 'SampleShow',
      episode: 24,
    })
    expect(parseMediaIdentity('[Group]SampleShowEP05[1080p].mkv')).toMatchObject({
      title: 'SampleShow',
      episode: 5,
      qualityTags: ['1080P'],
    })
    expect(parseMediaIdentity('[Group][SampleShowEP07][1080p].mkv')).toMatchObject({
      title: 'SampleShow',
      episode: 7,
    })
    expect(parseMediaIdentity('site99.la@SampleShowEP09.1080p.mkv')).toMatchObject({
      category: 'tv_episode',
      title: 'SampleShow',
      episode: 9,
    })
    expect(parseMediaIdentity('星港EP01.mkv')).toMatchObject({
      category: 'tv_episode',
      title: '星港',
      season: 1,
      episode: 1,
    })
    expect(parseMediaIdentity('星港ep02.mkv')).toMatchObject({
      category: 'tv_episode',
      title: '星港',
      episode: 2,
    })
    expect(parseMediaIdentity('SampleShowEp03.mkv')).toMatchObject({ title: 'SampleShow', episode: 3 })
    expect(parseMediaIdentity('SampleShowE04.mkv')).toMatchObject({ title: 'SampleShow', episode: 4 })
    expect(parseMediaIdentity('SampleShowEP01-02.mkv')).toMatchObject({ title: 'SampleShow', episode: 1 })
    expect(parseMediaIdentity('SampleShowEP01v2.mkv')).toMatchObject({ title: 'SampleShow', episode: 1 })

    const identified = identifyMedia({ filename: 'SampleShowEP01.mkv' })
    expect(identified.isEpisodic).toBe(true)
    expect(identified.tmdb).toEqual({ title: 'SampleShow', mediaType: 'tv', season: 1, episode: 1 })
    expect(tmdbQuery('SampleShowEP01.mkv')).toEqual({ title: 'SampleShow', mediaType: 'tv', season: 1, episode: 1 })
    expect(EPISODE_PATTERN.test('SampleShowEP01.mkv')).toBe(true)
    expect(isEpisodicFilename('SampleShowEP01.mkv')).toBe(true)
  })

  it('does not turn ordinary words ending in ep into episode markers', () => {
    expect(parseMediaIdentity('Sleep.2023.1080p.mkv')).toMatchObject({ category: 'movie', title: 'Sleep', year: 2023 })
    expect(parseMediaIdentity('Keep.mp4')).toMatchObject({ category: 'movie', title: 'Keep' })
    for (const stem of ['Sleep01', 'Keep01', 'Step01', 'GONE01']) {
      const parsed = parseMediaIdentity(`${stem}.mkv`)
      expect(parsed.title, stem).toBe(stem)
      expect(parsed.episode, stem).toBeUndefined()
    }
    expect(EPISODE_PATTERN.test('Sleep.mkv')).toBe(false)
    expect(EPISODE_PATTERN.test('Keep01.mkv')).toBe(false)
  })

  it('propagates parent directory year, season, and title into identity and TMDB query', () => {
    const parentDirNames = ['Season 5', '星港纪事 (2015)']
    expect(parseMediaIdentity('星港纪事 - S05E01 - 1080p.mkv', { parentDirName: '星港纪事 (2015)' })).toMatchObject({
      category: 'tv_episode',
      title: '星港纪事',
      year: 2015,
      season: 5,
      episode: 1,
    })
    expect(parseMediaIdentity('星港纪事 - S05E01 - 1080p.mkv', { parentDirName: 'Season 5', parentDirNames })).toMatchObject({
      title: '星港纪事',
      year: 2015,
      season: 5,
      episode: 1,
    })
    expect(parseMediaIdentity('星港纪事 - EP01 - 1080p.mkv', { parentDirNames })).toMatchObject({
      category: 'tv_episode',
      title: '星港纪事',
      year: 2015,
      season: 5,
      episode: 1,
    })
    expect(parseMediaIdentity('S05E01.mkv', { parentDirNames })).toMatchObject({
      category: 'tv_episode',
      title: '星港纪事',
      year: 2015,
      season: 5,
      episode: 1,
    })
    expect(parseMediaIdentity('星港纪事 - S05E01 - 2020.mkv', { parentDirNames })).toMatchObject({
      title: '星港纪事',
      year: 2020,
      season: 5,
      episode: 1,
    })

    const identified = identifyMedia({
      filename: '星港纪事 - S05E01 - 1080p.mkv',
      parentDirName: 'Season 5',
      parentDirNames,
    })
    expect(identified.parsed).toMatchObject({ title: '星港纪事', year: 2015, season: 5, episode: 1 })
    expect(identified.tmdb).toEqual({
      title: '星港纪事',
      mediaType: 'tv',
      year: '2015',
      season: 5,
      episode: 1,
    })
    expect(tmdbQuery('星港纪事 - S05E01 - 1080p.mkv', [], { parentDirNames })).toEqual({
      title: '星港纪事',
      mediaType: 'tv',
      year: '2015',
      season: 5,
      episode: 1,
    })
  })

  it('does not borrow a year or alternate title from a directory describing another work', () => {
    expect(parseMediaIdentity('SampleShowEP01.mkv', { parentDirName: '另一片名 (2006)' })).toMatchObject({
      category: 'tv_episode',
      title: 'SampleShow',
      altTitle: undefined,
      year: undefined,
      season: 1,
      episode: 1,
    })
    expect(parseMediaIdentity('SampleShowEP01.mkv', { parentDirNames: ['Season 1', '另一片名 (2006)'] }).altTitle).toBeUndefined()

    const fromParentTitle = parseMediaIdentity('S05E01.mkv', { parentDirNames: ['Season 5', '示例频道 (2015)'] })
    expect(fromParentTitle).toMatchObject({
      category: 'tv_episode',
      title: '示例频道',
      year: 2015,
      season: 5,
      episode: 1,
    })
  })

  it('parses attached episode digits after Chinese season markers without misreading year/quality', () => {
    expect(parseMediaIdentity('示例剧第三季01.rmvb')).toMatchObject({
      category: 'tv_episode',
      title: '示例剧',
      season: 3,
      episode: 1,
    })
    expect(parseMediaIdentity('示例剧第三季03.rmvb')).toMatchObject({
      category: 'tv_episode',
      title: '示例剧',
      season: 3,
      episode: 3,
    })
    expect(parseMediaIdentity('示例剧第三季01集.mkv')).toMatchObject({
      category: 'tv_episode',
      title: '示例剧',
      season: 3,
      episode: 1,
    })
    const yearAfterSeason = parseMediaIdentity('示例剧第三季2024.mkv')
    expect(yearAfterSeason).toMatchObject({ season: 3 })
    expect(yearAfterSeason.episode).toBeUndefined()
    const qualityAfterSeason = parseMediaIdentity('示例剧第三季1080p.mkv')
    expect(qualityAfterSeason).toMatchObject({ season: 3, qualityTags: ['1080P'] })
    expect(qualityAfterSeason.episode).toBeUndefined()
    const ordinaryWord = parseMediaIdentity('示例剧 第12回合.mp4')
    expect(ordinaryWord.category).toBe('movie')
    expect(ordinaryWord.episode).toBeUndefined()
  })

  it('parses titles starting with digits plus CJK and keeps title years before release year', () => {
    expect(parseMediaIdentity('12回声.12 Echoes (2009) - 1080p.mkv')).toMatchObject({
      category: 'movie',
      title: '12回声',
      altTitle: '12 Echoes',
      year: 2009,
    })
    expect(parseMediaIdentity('12回声.2009.1080p.mkv')).toMatchObject({
      category: 'movie',
      title: '12回声',
      year: 2009,
    })
    expect(parseMediaIdentity('The.Story.of.1984.1998.BluRay.1080p.mkv')).toMatchObject({
      category: 'movie',
      title: 'The Story of 1984',
      year: 1998,
    })
    expect(parseMediaIdentity('Studio.Film.2001.2020.1080p.mkv')).toMatchObject({
      category: 'movie',
      title: 'Studio Film 2001',
      year: 2020,
    })
    expect(parseMediaIdentity('Sample.Film.1998.1080p.mkv')).toMatchObject({
      category: 'movie',
      title: 'Sample Film',
      year: 1998,
    })
  })

  it('strips release-group watermarks with non-ASCII separators while keeping invalid @ filenames rejected', () => {
    expect(parseMediaIdentity('The.Sample.Files.S04E24.1996.1080p.Blu-ray.x265.10bit.AC3￡cXcY@FRDS.mkv')).toMatchObject({
      category: 'tv_episode',
      title: 'The Sample Files',
      year: 1996,
      season: 4,
      episode: 24,
    })
    expect(parseMediaIdentity('演示@站点.mp4').category).toBe('unknown')
    expect(parseMediaIdentity('Demo@Site.mp4').category).toBe('unknown')
  })

  it('splits Chinese and ASCII titles at the first script boundary without breaking internal English dashes', () => {
    expect(parseMediaIdentity('示例片：终章（上）.Sample Film - The Final Chapter (2023) - 2160p.Remux.mkv')).toMatchObject({
      category: 'movie',
      title: '示例片:终章(上)',
      altTitle: 'Sample Film - The Final Chapter',
      year: 2023,
    })
    expect(parseMediaIdentity('示例片.Example Film (2023) - 1080p.mkv')).toMatchObject({
      category: 'movie',
      title: '示例片',
      altTitle: 'Example Film',
      year: 2023,
    })
    expect(parseMediaIdentity('Sample Film - The Final Chapter (2023).mkv')).toMatchObject({
      category: 'movie',
      title: 'Sample Film - The Final Chapter',
      year: 2023,
    })
  })

  it('normalizes single-dash bilingual titles, release-group prefixes, and promotions from altTitle', () => {
    expect(parseMediaIdentity('Пример - Example.2000.1080p.mkv')).toMatchObject({
      category: 'movie',
      title: 'Example',
      altTitle: 'Пример',
      year: 2000,
    })
    expect(parseMediaIdentity('示例电影 - Sample Movie (2011).mkv')).toMatchObject({
      category: 'movie',
      title: '示例电影',
      altTitle: 'Sample Movie',
      year: 2011,
    })
    expect(parseMediaIdentity('12AB-星港纪事.2015.1080p.mkv')).toMatchObject({
      category: 'movie',
      title: '星港纪事',
      year: 2015,
    })
    expect(parseMediaIdentity('12AB 星港纪事.2015.1080p.mkv')).toMatchObject({
      title: '星港纪事',
      year: 2015,
    })
    expect(parseMediaIdentity('site99.la@星港纪事2005.mp4')).toMatchObject({
      title: '星港纪事',
      year: 2005,
    })
    expect(parseMediaIdentity('[Demo.Cc]1991_旧梦.mkv')).toMatchObject({
      title: '旧梦',
      year: 1991,
    })
    expect(parseMediaIdentity('剪辑--Sample.Movie.2021.1080p.mkv')).toMatchObject({
      category: 'movie',
      title: 'Sample Movie',
      year: 2021,
    })
    expect(tmdbQuery('12AB-星港纪事.2015.1080p.mkv')).toEqual({ title: '星港纪事', year: '2015' })
  })

  it('rejects generic clip titles while keeping titles containing broad media words', () => {
    for (const generic of ['剪辑.mp4', '精彩片段.mp4', '片段剪辑.mp4', '影视剪辑.mp4', '大合集.mp4', '精华合集.mp4'])
      expect(parseMediaIdentity(generic).category, generic).toBe('unknown')
    for (const [filename, title] of [
      ['电影少女.2020.1080p.mkv', '电影少女'],
      ['记忆片段.2020.1080p.mkv', '记忆片段'],
      ['作品合集.2020.1080p.mkv', '作品合集'],
      ['一部电影的诞生.2020.1080p.mkv', '一部电影的诞生'],
      ['电视剧集.2020.1080p.mkv', '电视剧集'],
    ] as const) {
      expect(parseMediaIdentity(filename), filename).toMatchObject({ category: 'movie', title })
    }
  })
})

describe('local identity evidence', () => {
  it('normalizes release names and returns fields independently of the code', () => {
    expect(identifyMedia({ filename: '[orbit.example.com]@ＡＢＰ－００１２３ 静夜.发行2024-02-29.1080p.中字.ＭＫＶ' })).toMatchObject({
      code: 'ABP-00123',
      codeAmbiguous: false,
      parsed: {
        category: 'jav_code',
        title: '静夜',
        releaseDate: '2024-02-29',
        year: 2024,
        qualityTags: ['1080P', '中字'],
      },
    })
    expect(identifyMedia({ filename: 'GPR-269.发行2023-02-29.mp4' }).parsed.releaseDate).toBeUndefined()
    expect(identifyMedia({ filename: 'GPR-269.发行2023-02-28.上映2023-03-01.mp4' }).parsed.releaseDate).toBeUndefined()
  })

  it('retains an ordinary title without inventing release metadata from dates or unrelated folders', () => {
    expect(identifyMedia({
      filename: '无人灯塔 / Empty Lighthouse.2024-05-26.CD02.1080p.mkv',
      parentDirName: '影视合集 (2022)',
    })).toMatchObject({
      code: undefined,
      parsed: { category: 'movie', title: '无人灯塔', altTitle: 'Empty Lighthouse', year: undefined },
      tmdb: { title: '无人灯塔', englishTitle: 'Empty Lighthouse' },
    })
    expect(identifyMedia({ filename: 'RQT-255.chs.srt' })).toMatchObject({
      code: undefined,
      tmdb: undefined,
      parsed: { category: 'unknown' },
    })
  })

  it('requires an independent part to corroborate the directory code', () => {
    const input = { filename: 'CD2.mp4', parentDirName: 'RQT-255' }
    expect(identifyMedia(input).code).toBeUndefined()
    expect(identifyMedia({ ...input, siblingNames: ['RQT-255-CD2.mkv'] }).code).toBeUndefined()
    expect(identifyMedia({
      filename: 'CD2.mp4',
      parentDirName: 'GANA-2381',
      siblingNames: ['200GANA-2381-CD1.mkv', '261GANA-2381-CD3.mkv'],
    }).code).toBeUndefined()
    expect(identifyMedia({
      filename: 'CD2.mp4',
      path: 'C:\\Movies\\RQT-255\\CD2.mp4',
      siblingNames: ['RQT-255-CD1.mkv'],
    }).code).toBe('RQT-255')
    expect(identifyMedia({ ...input, siblingNames: ['RQT-255-CD1.mkv', 'ZRT-877.chs.srt'] }).code).toBe('RQT-255')
    expect(identifyMedia({ ...input, siblingNames: ['RQT-255-CD1.mkv', 'ZRT-877.mkv'] }).code).toBeUndefined()
    expect(identifyMedia({ ...input, siblingNames: ['RQT-255-CD1.mkv', '桃溪.2019.mkv'] }).code).toBeUndefined()
    expect(identifyMedia({ filename: 'GTR-347.mp4', parentDirName: 'RQT-255' }).code).toBe('GTR-347')
    expect(identifyMedia({ filename: 'GTR-347 RQT-255.mp4' })).toMatchObject({ code: undefined, codeAmbiguous: true })
  })
})
