import type { IndexedEntry } from '@115master/file-index'
import type { MediaRecordRow, MediaVersionGroup, MediaVersionItem } from '@115master/media-library'
import type { LibraryFilm, LibraryVersion } from '../model'
import type { RecentItem } from '@/pages/recent/model'
import { describe, expect, it } from 'vitest'
import {
  buildLibraryFilms,
  categoryOptions,
  continueWatchingFilms,
  filmCode,
  filmDisplayTitle,
  filterLibraryFilms,
  formatClock,
  formatFileSize,
  formatRating,
  formatRuntime,
  genreOptions,
  hasActiveLibraryFilter,
  heroCandidates,
  highRatedFilms,
  isLocatableVersion,
  isPlayableVersion,
  librarySortLabel,
  matchesLibraryFilters,
  needsDurationReview,
  nextLibrarySort,
  playbackProgressForVersion,
  progressPercent,
  ratingSourceLabel,
  relatedFilms,
  resolveLibraryLocateVersion,
  resolveLibraryPlayback,
  resolveStartTime,
  sortLibraryFilms,
  stripExtension,
  tagOptions,
  toLibraryVersion,
  versionSpec,
} from '../model'
import { libraryActorKey, libraryReleaseDate } from '../profileFilters'

it('checks the active file against the film only with two valid durations and both thresholds', () => {
  expect(needsDurationReview(7320, 60)).toBe(true)
  expect(needsDurationReview(2400, 1800)).toBe(true)
  expect(needsDurationReview(3000, 2400)).toBe(false)
  expect(needsDurationReview(1799, 1200)).toBe(false)
  for (const invalid of [0, -1, undefined, Number.NaN, Infinity])
    expect(needsDurationReview(7320, invalid)).toBe(false)
})

function version(fileUid: string, fileName: string, sizeBytes: number, overrides: Partial<MediaVersionItem> = {}): MediaVersionItem {
  return {
    fileUid,
    sourceId: 'drive',
    fileName,
    sizeBytes,
    presence: 'present',
    qualityTags: [],
    ...overrides,
  } as MediaVersionItem
}

function group(mediaKey: string, record: Partial<MediaRecordRow> | undefined, versions: MediaVersionItem[]): MediaVersionGroup {
  return {
    mediaKey,
    ...(record ? { record: { mediaKey, mediaType: 'movie', title: '未命名', aliases: [], genres: [], tags: [], countries: [], languages: [], ratings: [], directors: [], actors: [], actorNames: [], stills: [], sources: [], ...record } as unknown as MediaRecordRow } : {}),
    versions,
    totalCount: versions.length,
    presentCount: versions.filter(item => item.presence === 'present').length,
  } as MediaVersionGroup
}

function entry(uid: string, overrides: Partial<IndexedEntry> & { ext?: Record<string, unknown> } = {}): IndexedEntry {
  return {
    uid,
    parentNativeId: '103',
    modifiedAtMs: 1_000,
    ...overrides,
    ext: { pickCode: `pick-${uid.split('::').pop()}`, durationSec: 3600, vdi: 1, ...overrides.ext },
  } as unknown as IndexedEntry
}

function recent(overrides: Partial<RecentItem> = {}): RecentItem {
  return {
    eventId: overrides.eventId ?? 'event-1',
    name: '影片.mp4',
    tags: [],
    ...overrides,
  }
}

function sampleFilms() {
  const recordByKey: Record<string, Partial<MediaRecordRow>> = {
    'douban:mock_multi': {
      title: '多格式演示',
      originalTitle: 'Multi Format Demo',
      year: 2024,
      primaryRating: 8.5,
      ratings: [{ source: '豆瓣', score: 8.5, max: 10, votes: 100 }],
      genres: ['剧情', '实验'],
      tags: ['demo'],
      directors: [{ name: '陈知远' }],
      actors: [{ name: '周野', role: '摄影师', order: 0 }, { name: '林栖', order: 1 }],
      actorNames: ['周野', '林栖'],
    },
    'douban:mock_interstellar': {
      title: '星际远航',
      originalTitle: 'Voyage Beyond',
      year: 2026,
      primaryRating: 9.1,
      ratings: [{ source: '豆瓣', score: 9.1, max: 10, votes: 100 }],
      genres: ['科幻', '冒险'],
      tags: [],
      directors: [{ name: '林野' }],
      actors: [{ name: '林栖', order: 0 }],
      actorNames: ['林栖'],
    },
    'nfo:tide': {
      title: '潮汐来信',
      originalTitle: 'Letters from the Tide',
      year: 2025,
      primaryRating: 8.6,
      ratings: [{ source: 'NFO', score: 8.6, max: 10, votes: 1 }],
      genres: ['剧情', '悬疑'],
      tags: [],
      directors: [{ name: '沈声' }],
      actors: [{ name: '沈芦', order: 0 }],
      actorNames: ['沈芦'],
    },
    'douban:mock_local': {
      title: '本地演示',
      year: 2024,
      primaryRating: 7.9,
      ratings: [{ source: '豆瓣', score: 7.9, max: 10, votes: 1 }],
      genres: ['剧情', '家庭'],
      tags: [],
      directors: [{ name: '陈知远' }],
      actors: [],
      actorNames: [],
    },
  }
  return buildLibraryFilms({
    groups: [
      group('douban:mock_multi', { ...recordByKey['douban:mock_multi'], updatedAtMs: 400 }, [
        version('drive::212', '多格式演示.webm', 28050),
        version('drive::211', '多格式演示.mov', 18244),
        version('drive::210', '多格式演示.mkv', 17817),
      ]),
      group('douban:mock_interstellar', { ...recordByKey['douban:mock_interstellar'], scrapedAtMs: 500 }, [
        version('drive::260', '星际远航.mkv', 2_147_483_648),
      ]),
      group('nfo:tide', recordByKey['nfo:tide'], [
        version('drive::250', '潮汐来信.mp4', 18297),
      ]),
      group('douban:mock_local', recordByKey['douban:mock_local'], [
        version('drive::200', '本地演示.mp4', 18297),
      ]),
    ],
    entries: [
      entry('drive::212', { parentNativeId: '103', modifiedAtMs: 300, ext: { pickCode: 'mock-demo-webm', durationSec: 60, vdi: 3 } }),
      entry('drive::211', { parentNativeId: '103', modifiedAtMs: 200, ext: { pickCode: 'mock-demo-mov', durationSec: 60, vdi: 2 } }),
      entry('drive::210', { parentNativeId: '103', modifiedAtMs: 100, ext: { pickCode: 'mock-demo-mkv', durationSec: 60, vdi: 1 } }),
      entry('drive::260', { parentNativeId: '107', modifiedAtMs: 900, ext: { pickCode: 'mock-interstellar', durationSec: 7200 } }),
      entry('drive::250', { parentNativeId: '103', modifiedAtMs: 50, ext: { pickCode: 'mock-tide', durationSec: 34 } }),
      entry('drive::200', { parentNativeId: '100', modifiedAtMs: 10, ext: { pickCode: 'mock-video', durationSec: 60 } }),
    ],
    recent: [
      recent({ eventId: 'tide-1', name: '潮汐来信 1080p.mp4', seconds: 1, duration: 34, watchedAt: 100 }),
      recent({ eventId: 'multi-1', fid: '211', name: '多格式演示（蓝光）.mov', seconds: 30, duration: 60, watchedAt: 200, tags: ['最近'] }),
      recent({ eventId: 'blocked', name: '星际远航.mkv', seconds: 30, duration: 60, watchedAt: 300, blocked: 'deleted' }),
    ],
    labelsByFid: {
      212: [{ id: '1', name: '演示素材', color: '#2670FC' }],
      211: [{ id: '1', name: '演示素材', color: '#2670FC' }, { id: '2', name: '待整理', color: '#F78C26' }],
    },
  })
}

describe('library model formatting', () => {
  it('格式化时钟、体积、评分与时长', () => {
    expect(formatClock(undefined as unknown as number)).toBe('00:00')
    expect(formatClock(-3)).toBe('00:00')
    expect(formatClock(65)).toBe('01:05')
    expect(formatClock(3725)).toBe('1:02:05')
    expect(formatFileSize(0)).toBe('0 B')
    expect(formatFileSize(1024)).toBe('1 KB')
    expect(formatFileSize(2_147_483_648)).toBe('2.0 GB')
    expect(formatFileSize(18297)).toBe('18 KB')
    expect(formatRating(8.5)).toBe('8.5')
    expect(formatRating(undefined)).toBe('--')
    expect(formatRuntime(undefined)).toBeUndefined()
    expect(formatRuntime(30)).toBe('1 分钟')
    expect(formatRuntime(7200)).toBe('2 小时')
    expect(formatRuntime(4500)).toBe('1 小时 15 分钟')
  })

  it('只把未看完的进度转换为百分比', () => {
    expect(progressPercent(undefined, 100)).toBeUndefined()
    expect(progressPercent(0, 100)).toBeUndefined()
    expect(progressPercent(100, 100)).toBeUndefined()
    expect(progressPercent(120, 100)).toBeUndefined()
    expect(progressPercent(1, 34)).toBe(3)
    expect(progressPercent(50, 200)).toBe(25)
  })

  it('从 fileUid 与索引条目组装版本信息', () => {
    const result = toLibraryVersion(
      version('drive::212', '多格式演示.webm', 28050, { qualityTags: ['4K'] }),
      entry('drive::212', { parentNativeId: '103', modifiedAtMs: 123, ext: { pickCode: ' mock-demo-webm ', durationSec: 60, vdi: 2 } }),
    )
    expect(result).toMatchObject({
      fileUid: 'drive::212',
      fid: '212',
      sourceId: 'drive',
      fileName: '多格式演示.webm',
      extension: 'webm',
      formatLabel: 'WEBM',
      pickCode: 'mock-demo-webm',
      durationSec: 60,
      vdi: 2,
      parentNativeId: '103',
      modifiedAtMs: 123,
      qualityTags: ['4K'],
    })
    expect(versionSpec(result)).toBe('WEBM · 27 KB · 1 分钟')
    expect(stripExtension('多格式演示.mkv')).toBe('多格式演示')
  })
})

describe('buildLibraryFilms', () => {
  it('only attributes a score to an unambiguous rating on the same scale', () => {
    const record = group('movie:score', { sources: ['片目来源'], ratings: [] }, []).record!
    expect(ratingSourceLabel(record, 8)).toBeUndefined()
    record.ratings.push({ source: '五分制', score: 4, max: 5 })
    expect(ratingSourceLabel(record, 8)).toBe('五分制')
    record.ratings.push({ source: '十分制', score: 8, max: 10 })
    expect(ratingSourceLabel(record, 8)).toBeUndefined()
  })

  it('uses the saved selection or a unique legacy source after separate rounding', () => {
    const record = group('movie:score', {
      ratings: [{ source: 'JavDB', score: 4.2, max: 5 }],
    }, []).record!
    expect(ratingSourceLabel(record, 8.3)).toBe('JavDB')
    expect(ratingSourceLabel(record, 8.2)).toBeUndefined()

    record.ratings.push({ source: 'IMDb', score: 8.3, max: 10 })
    expect(ratingSourceLabel(record, 8.3)).toBeUndefined()
    record.primaryRatingSource = 'IMDb'
    expect(ratingSourceLabel(record, 8.3)).toBe('IMDb')
    expect(ratingSourceLabel(record, undefined)).toBeUndefined()
  })

  it('聚合影片元数据、默认可用版本、进度与 115 标签', () => {
    const films = sampleFilms()
    expect(films.map(film => film.title)).toEqual(['星际远航', '多格式演示', '潮汐来信', '本地演示'])

    const multi = films.find(film => film.mediaKey === 'douban:mock_multi')!
    expect(multi.versions.map(item => item.fileName)).toEqual(['多格式演示.webm', '多格式演示.mov', '多格式演示.mkv'])
    expect(multi.defaultVersion?.fileUid).toBe('drive::212')
    expect(multi.ratingSource).toBe('豆瓣')
    expect(multi.categoryLabel).toBe('电影')
    expect(multi.addedAtMs).toBe(400)
    expect(multi.progress).toMatchObject({ percent: 50, seconds: 30, version: { fileUid: 'drive::211' } })
    expect(multi.labelIds).toEqual(['1', '2'])
    expect(multi.directors).toEqual(['陈知远'])
    expect(multi.actors).toEqual([{ name: '周野', role: '摄影师' }, { name: '林栖' }])

    const tide = films.find(film => film.mediaKey === 'nfo:tide')!
    expect(tide.progress).toMatchObject({ percent: 3, seconds: 1, version: { fileUid: 'drive::250' } })
    expect(resolveStartTime(tide.progress, tide.defaultVersion)).toBe(1)

    const interstellar = films.find(film => film.mediaKey === 'douban:mock_interstellar')!
    expect(interstellar.progress).toBeUndefined()
    expect(interstellar.addedAtMs).toBe(900)
  })

  it('优先选择存在的版本，缺失时回退首个版本，并忽略已完成或过短的进度', () => {
    const films = buildLibraryFilms({
      groups: [
        group('douban:missing-first', { title: '缺失回退', primaryRating: 8 }, [
          version('drive::1', '缺失.mp4', 100, { presence: 'missing' }),
          version('drive::2', '存在.mp4', 100),
        ]),
        group('douban:only-missing', { title: '全部缺失' }, [
          version('drive::3', '全部缺失.mp4', 100, { presence: 'missing' }),
        ]),
        group('douban:done', { title: '已完成' }, [version('drive::4', '已完成.mp4', 100)]),
      ],
      entries: [],
      recent: [
        recent({ eventId: 'done', name: '已完成.mp4', seconds: 100, duration: 100, done: true }),
        recent({ eventId: 'zero', name: '全部缺失.mp4', seconds: 0, duration: 100 }),
      ],
    })
    const fallback = films.find(film => film.title === '缺失回退')!
    expect(fallback.defaultVersion?.fileUid).toBe('drive::2')
    expect(fallback.versions[0]?.presence).toBe('missing')
    expect(films.find(film => film.title === '全部缺失')?.defaultVersion?.fileUid).toBe('drive::3')
    expect(films.find(film => film.title === '全部缺失')?.progress).toBeUndefined()
    expect(films.find(film => film.title === '已完成')?.progress).toBeUndefined()
  })

  it('仅将通过 movie-code 校验的番号映射到展示用 code，原始记录不变', () => {
    const films = buildLibraryFilms({
      groups: [
        group('jav:rbd', { title: 'RBD-827 标题', mediaType: 'jav', ids: { javCode: ' rbd-827 ' } }, [version('drive::1', 'www.98T.la@RBD-827.mp4', 100)]),
        group('jav:space', { title: '空格番号', mediaType: 'jav', ids: { javCode: 'RBD 827' } }, [version('drive::2', 'RBD 827.mp4', 100)]),
        group('jav:digits', { title: '纯数字', mediaType: 'jav', ids: { javCode: '123456' } }, [version('drive::3', '123456.mp4', 100)]),
        group('jav:invalid', { title: '无效番号', mediaType: 'jav', ids: { javCode: 'invalid' } }, [version('drive::4', 'invalid.mp4', 100)]),
        group('jav:none', { title: '无番号', mediaType: 'jav' }, [version('drive::5', '无番号.mp4', 100)]),
      ],
      entries: [],
      recent: [],
    })
    const byKey = new Map(films.map(film => [film.mediaKey, film]))
    expect(byKey.get('jav:rbd')?.code).toBe('RBD-827')
    expect(byKey.get('jav:rbd')?.record?.ids.javCode).toBe(' rbd-827 ')
    expect(byKey.get('jav:rbd')?.title).toBe('RBD-827 标题')
    for (const key of ['jav:space', 'jav:digits', 'jav:invalid', 'jav:none'])
      expect(byKey.get(key)?.code).toBeUndefined()
  })

  it('校验番号展示值并去掉标题中重复的番号前缀', () => {
    expect(filmCode(' rbd-827 ')).toBe('RBD-827')
    expect(filmCode('SSIS-001')).toBe('SSIS-001')
    expect(filmCode('123456')).toBeUndefined()
    expect(filmCode('RBD 827')).toBeUndefined()
    expect(filmCode('invalid')).toBeUndefined()
    expect(filmCode(undefined)).toBeUndefined()

    expect(filmDisplayTitle({ title: 'RBD-827 奴隷ソープに堕とされた人妻16', code: 'RBD-827' })).toBe('奴隷ソープに堕とされた人妻16')
    expect(filmDisplayTitle({ title: 'rbd-827：标题', code: 'RBD-827' })).toBe('标题')
    expect(filmDisplayTitle({ title: '静かな雨の夜に', code: 'SSIS-001' })).toBe('静かな雨の夜に')
    expect(filmDisplayTitle({ title: 'RBD-8270 标题', code: 'RBD-827' })).toBe('RBD-8270 标题')
    expect(filmDisplayTitle({ title: 'ＲＢＤ－８２７／Ａ面', code: 'RBD-827' })).toBe('Ａ面')
    expect(filmDisplayTitle({ title: 'ＲＢＤ－８２７０ 标题', code: 'RBD-827' })).toBe('ＲＢＤ－８２７０ 标题')
    expect(filmDisplayTitle({ title: 'RBD-827', code: 'RBD-827' })).toBe('RBD-827')
    expect(filmDisplayTitle({ title: '标题', code: undefined })).toBe('标题')
  })

  it('复用未变化影片对象并缓存排序与无筛选结果', () => {
    const makeInput = () => ({
      groups: [
        group('douban:a', { title: '影片甲', updatedAtMs: 1 }, [version('drive::1', '影片甲.mkv', 100)]),
        group('douban:b', { title: '影片乙', updatedAtMs: 2 }, [version('drive::2', '影片乙.mkv', 100)]),
      ],
      entries: [],
      recent: [],
    })
    const first = buildLibraryFilms(makeInput())
    const second = buildLibraryFilms({ ...makeInput(), previous: first })
    expect(second.map(film => film.mediaKey)).toEqual(['douban:b', 'douban:a'])
    for (const key of ['douban:a', 'douban:b'])
      expect(second.find(film => film.mediaKey === key)).toBe(first.find(film => film.mediaKey === key))

    const changedInput = makeInput()
    changedInput.groups[0]!.record = { ...changedInput.groups[0]!.record!, title: '影片甲改' }
    const changed = buildLibraryFilms({ ...changedInput, previous: second })
    const changedA = changed.find(film => film.mediaKey === 'douban:a')!
    const changedB = changed.find(film => film.mediaKey === 'douban:b')!
    expect(changedA.title).toBe('影片甲改')
    expect(changedA).not.toBe(second.find(film => film.mediaKey === 'douban:a'))
    expect(changedB).toBe(second.find(film => film.mediaKey === 'douban:b'))

    const sorted = sortLibraryFilms(second, 'rating')
    expect(sortLibraryFilms(second, 'rating')).toBe(sorted)
    expect(filterLibraryFilms(second, { query: '', category: 'all', genre: 'all', tag: 'all' }, 'rating')).toBe(sorted)
  })

  it('图片 URL 不变时仍保留更新后的来源 Referer', () => {
    const poster = { url: 'https://c0.jdbstatic.com/covers/demo.jpg', source: 'JavDB' }
    const row = group('jav:DEMO-123', { mediaType: 'jav', ids: { javCode: 'DEMO-123' }, poster }, [
      version('drive::1', 'DEMO-123.mkv', 100),
    ])
    const input = { groups: [row], entries: [], recent: [] }
    const first = buildLibraryFilms(input)
    const updated = { ...poster, referer: 'https://javdb.com/v/demo' }
    row.record = { ...row.record!, poster: updated }
    const next = buildLibraryFilms({ ...input, previous: first })
    expect(next[0]?.record?.poster).toEqual(updated)
    expect(next[0]?.addedAtMs).toBe(first[0]?.addedAtMs)
  })

  it('旧影片的资料来源变化时更新影片对象', () => {
    const row = group('douban:123', { ids: { douban: '123' } }, [version('drive::1', '影片.mkv', 100)])
    const input = { groups: [row], entries: [], recent: [] }
    const first = buildLibraryFilms(input)
    row.record = { ...row.record!, sources: ['Douban'] }
    const second = buildLibraryFilms({ ...input, previous: first })
    expect(second[0]?.record?.sources).toEqual(['Douban'])

    row.record = { ...row.record, detailUrl: 'https://movie.douban.com/subject/123/' }
    const third = buildLibraryFilms({ ...input, previous: second })
    expect(third[0]?.record?.detailUrl).toBe(row.record.detailUrl)
  })

  it('无元数据记录时回退文件名，并跳过空版本组', () => {
    const films = buildLibraryFilms({
      groups: [
        group('unknown:key', undefined, [version('drive::9', '家庭录像.mp4', 100)]),
        group('empty:key', undefined, []),
      ],
      entries: [],
      recent: [],
    })
    expect(films).toHaveLength(1)
    expect(films[0]).toMatchObject({ title: '家庭录像', mediaType: 'movie', categoryLabel: '电影' })
  })
})

describe('library sorting and filtering', () => {
  it('按加入时间、评分、年份和标题排序，并循环切换排序标签', () => {
    const films = sampleFilms()
    expect(sortLibraryFilms(films, 'rating').map(film => film.title)).toEqual(['星际远航', '潮汐来信', '多格式演示', '本地演示'])
    expect(sortLibraryFilms(films, 'year')[0]?.title).toBe('星际远航')
    expect(sortLibraryFilms(films, 'title').map(film => film.title)).toEqual(['本地演示', '潮汐来信', '多格式演示', '星际远航'])
    expect(sortLibraryFilms(films, 'added')[0]?.title).toBe('星际远航')

    expect(nextLibrarySort('added')).toBe('rating')
    expect(nextLibrarySort('rating')).toBe('year')
    expect(nextLibrarySort('year')).toBe('title')
    expect(nextLibrarySort('title')).toBe('added')
    expect(librarySortLabel('year')).toBe('年份最新')
    expect(librarySortLabel('unknown' as never)).toBe('最近加入')
  })

  it('生成分类、类型和 115 标签筛选项计数', () => {
    const films = sampleFilms()
    expect(categoryOptions(films)).toEqual([
      { value: 'all', label: '全部', count: 4 },
      { value: 'movie', label: '电影', count: 4 },
      { value: 'tv', label: '剧集', count: 0 },
      { value: 'anime', label: '动画', count: 0 },
      { value: 'jav', label: '番号', count: 0 },
    ])
    expect(genreOptions([])).toEqual([{ value: 'all', label: '全部', count: 0 }])
    expect(genreOptions(films).every(option => option.count > 0)).toBe(true)
    expect(genreOptions(films).find(option => option.value === '剧情')).toMatchObject({ count: 3 })
    expect(genreOptions(films).find(option => option.value === '科幻')).toMatchObject({ count: 1 })
    expect(tagOptions(films, {
      1: { id: '1', name: '演示素材', color: '#2670FC' },
      2: { id: '2', name: '待整理', color: '#F78C26' },
      最近: { id: '最近', name: '最近', color: '#999' },
    })).toEqual([
      { value: 'all', label: '全部', count: 4 },
      { value: '2', label: '待整理', count: 1 },
      { value: '1', label: '演示素材', count: 1 },
    ])
  })

  it('同一个词不能跨字段命中，分词可跨字段，资料更新后不命中旧词', () => {
    const row = group('movie:1', { title: '云海', originalTitle: '归途' }, [version('drive::1', 'film.mp4', 1)])
    const films = buildLibraryFilms({ groups: [row], entries: [], recent: [] })
    const search = (query: string, source = films) => filterLibraryFilms(source, { query, category: 'all', genre: 'all', tag: 'all' }, 'added')
    expect(search('海归')).toEqual([])
    expect(search('海 归')).toEqual(films)
    const next = buildLibraryFilms({ groups: [{ ...row, record: { ...row.record!, title: '晚风' } }], entries: [], recent: [], previous: films })
    expect(search('云海', next)).toEqual([])
    expect(search('晚风 归途', next)).toEqual(next)
  })

  it('搜索覆盖片名、别名、类型、演职员、文件名和标签名，并组合筛选', () => {
    const films = sampleFilms()
    const tags = {
      1: { id: '1', name: '演示素材', color: '#2670FC' },
      2: { id: '2', name: '待整理', color: '#F78C26' },
    }
    const query = (keyword: string) => films.filter(film => matchesLibraryFilters(film, { query: keyword, category: 'all', genre: 'all', tag: 'all' }, tags)).map(film => film.title)
    expect(query('voyage')).toEqual(['星际远航'])
    expect(query('沈芦')).toEqual(['潮汐来信'])
    expect(query('陈知远')).toEqual(['多格式演示', '本地演示'])
    expect(query('多格式演示.mov')).toEqual(['多格式演示'])
    expect(query('演示素材')).toEqual(['多格式演示'])
    expect(query(' 星 际 ')).toEqual(['星际远航'])
    expect(query('')).toHaveLength(4)

    expect(filterLibraryFilms(films, { query: '', category: 'movie', genre: '剧情', tag: '2' }, 'rating', tags).map(film => film.title)).toEqual(['多格式演示'])
    expect(filterLibraryFilms(films, { query: '沈芦', category: 'movie', genre: '科幻', tag: 'all' }, 'added', tags)).toEqual([])
    expect(hasActiveLibraryFilter({ query: '  ', category: 'all', genre: 'all', tag: 'all' })).toBe(false)
    expect(hasActiveLibraryFilter({ query: '', category: 'all', genre: '剧情', tag: 'all' })).toBe(true)
  })
})

describe('library profile filters', () => {
  const actor = { name: '夏川', url: 'https://cast.example/one', order: 0 }
  const other = { ...actor, url: 'https://cast.example/two' }
  const costar = { name: '林青', order: 1 }
  const record: Partial<MediaRecordRow> = {
    mediaType: 'jav',
    ids: { javCode: 'SP-001' },
    studio: '远山',
    seriesName: '山河来信',
    releaseDate: '2024-03-16',
    year: 2024,
    genres: ['自然', '旅行'],
    tags: ['待整理'],
    actors: [actor, costar],
    updatedAtMs: 100,
  }
  const row = group('jav:one', record, [version('drive::1', '影片.mp4', 1), version('drive::2', '影片.mov', 2)])
  const second = group('jav:two', {
    ...record,
    ids: { javCode: 'SP-002' },
    actors: [other, costar],
    genres: ['自然'],
    tags: [],
  }, [version('drive::3', '作品.mp4', 3)])
  const labelsByFid = { 3: [{ id: '7', name: '待整理', color: '#000000' }] }

  it('matches stored profile fields across terms and keeps actor links and file labels independent', () => {
    const films = buildLibraryFilms({ groups: [row, second], entries: [], recent: [], labelsByFid })
    const base = { query: '', category: 'jav', genre: 'all', tag: 'all' }
    const results = (filters: Partial<Parameters<typeof filterLibraryFilms>[1]>) =>
      filterLibraryFilms(films, { ...base, ...filters }, 'title').map(film => film.mediaKey)
    expect(results({ query: 'ＳＰ－００１ 远山 山河 20240316' })).toEqual(['jav:one'])
    expect(results({ query: 'SP001 演员甲' })).toEqual([])
    expect(results({ refinements: { actor: [libraryActorKey(actor), libraryActorKey(costar)] } })).toEqual(['jav:one'])
    expect(results({ refinements: { actor: [libraryActorKey({ name: actor.name })] } })).toEqual([])
    expect(results({ refinements: { genres: ['自然', '旅行'], genreMatch: 'all' } })).toEqual(['jav:one'])
    expect(results({ refinements: { genres: ['自然', '旅行'] } })).toHaveLength(2)
    expect(results({ refinements: { topic: ['待整理'] } })).toEqual(['jav:one'])
    expect(results({ tag: '7' })).toEqual(['jav:two'])
    expect(results({ refinements: { number: ['prefix:sp'] } })).toHaveLength(2)
    expect(results({ refinements: { number: ['ＳＰ００１'] } })).toEqual(['jav:one'])
    expect(libraryReleaseDate('2024-02-30')).toBeUndefined()
  })

  it('finds linked credits under other names and expires aliases when a credit changes', () => {
    const alias = group('jav:three', { ...record, actors: [{ ...actor, name: '晴夏' }] }, [version('drive::4', '另片.mp4', 4)])
    const groups = [row, second, alias]
    const initial = buildLibraryFilms({ groups, entries: [], recent: [] })
    const filters = { query: '晴夏 山河', category: 'all', genre: 'all', tag: 'all' }
    expect(filterLibraryFilms(initial, filters, 'title').map(film => film.mediaKey).sort()).toEqual(['jav:one', 'jav:three'])
    const updated = buildLibraryFilms({ groups: [row, second], entries: [], recent: [], previous: initial })
    expect(filterLibraryFilms(updated, filters, 'title')).toEqual([])
  })

  it('updates indexed studio, date and actor link at the same record timestamp', () => {
    const previous = buildLibraryFilms({ groups: [row], entries: [], recent: [] })
    const revised = group('jav:one', { ...record, studio: '新片商', releaseDate: '2024-04-01', actors: [other, costar] }, row.versions)
    const [film] = buildLibraryFilms({ groups: [revised], entries: [], recent: [], previous })
    const base = { category: 'jav', genre: 'all', tag: 'all' }
    expect(matchesLibraryFilters(film!, { ...base, query: '新片商 2024-04-01' })).toBe(true)
    expect(matchesLibraryFilters(film!, { ...base, query: '远山' })).toBe(false)
    expect(matchesLibraryFilters(film!, { ...base, query: '', refinements: { actor: [libraryActorKey(actor)] } })).toBe(false)
    expect(matchesLibraryFilters(film!, { ...base, query: '', refinements: { actor: [libraryActorKey(other)] } })).toBe(true)
  })
})

describe('library shelves', () => {
  it('hero 取评分最高前 3，高分推荐取 8 分以上，继续观看按进度排序', () => {
    const films = sampleFilms()
    expect(heroCandidates(films).map(film => film.title)).toEqual(['星际远航', '潮汐来信', '多格式演示'])
    expect(heroCandidates(films, 1).map(film => film.title)).toEqual(['星际远航'])
    expect(highRatedFilms(films).map(film => film.title)).toEqual(['星际远航', '潮汐来信', '多格式演示'])
    expect(highRatedFilms(films, 8.6).map(film => film.title)).toEqual(['星际远航', '潮汐来信'])
    expect(continueWatchingFilms(films).map(film => film.title)).toEqual(['多格式演示', '潮汐来信'])
  })

  it('相关影片按共同类型与演职员打分，排除自身并限制数量', () => {
    const films = sampleFilms()
    const target = films.find(film => film.title === '星际远航')!
    expect(relatedFilms(target, films).map(film => film.title)).toEqual(['多格式演示'])
    expect(relatedFilms(target, films, 1).map(film => film.title)).toEqual(['多格式演示'])
    expect(relatedFilms(films.find(film => film.title === '多格式演示')!, films).map(film => film.title)).toEqual(['本地演示', '潮汐来信', '星际远航'])
  })

  it('恢复播放时不从进度末尾开始', () => {
    const films = sampleFilms()
    const tide = films.find(film => film.title === '潮汐来信')!
    const progress = tide.progress!
    expect(resolveStartTime(undefined, tide.defaultVersion)).toBeUndefined()
    expect(resolveStartTime(progress, tide.defaultVersion)).toBe(1)
    expect(resolveStartTime(progress, { ...tide.defaultVersion!, durationSec: 1 })).toBeUndefined()
    expect(resolveStartTime(progress, { ...tide.defaultVersion!, durationSec: undefined })).toBe(1)
  })
})

describe('library playback progress matching', () => {
  function filmGroup(
    mediaKey: string,
    title: string,
    year: number | undefined,
    versions: MediaVersionItem[],
  ): MediaVersionGroup {
    return group(mediaKey, { title, ...(year !== undefined ? { year } : {}) }, versions)
  }

  it('keeps prefix-related films on separate progress records', () => {
    const films = buildLibraryFilms({
      groups: [
        filmGroup('douban:wandering', '流浪地球', 2019, [
          version('drive::1', '流浪地球.mkv', 100, { qualityTags: [] }),
        ]),
        filmGroup('douban:wandering2', '流浪地球2', 2023, [
          version('drive::2', '流浪地球2.mkv', 100, { qualityTags: [] }),
        ]),
      ],
      entries: [],
      recent: [
        recent({ eventId: 'earth1', name: '流浪地球.mkv', seconds: 30, duration: 100, watchedAt: 10 }),
        recent({ eventId: 'earth2', name: '流浪地球2.mkv', seconds: 20, duration: 100, watchedAt: 20 }),
      ],
    })
    const earth1 = films.find(film => film.mediaKey === 'douban:wandering')!
    const earth2 = films.find(film => film.mediaKey === 'douban:wandering2')!
    expect(earth1.progress).toMatchObject({ percent: 30, version: { fileUid: 'drive::1' } })
    expect(earth2.progress).toMatchObject({ percent: 20, version: { fileUid: 'drive::2' } })
  })

  it('matches only whitelisted year, quality and episode suffix tokens and rejects unbounded prefixes', () => {
    const films = buildLibraryFilms({
      groups: [
        filmGroup('douban:earth', '流浪地球', 2019, [
          version('drive::1', '流浪地球.2019.mkv', 100, { qualityTags: [] }),
        ]),
        filmGroup('douban:earth-extra', '流浪地球导演剪辑版', 2019, [
          version('drive::2', '流浪地球导演剪辑版.mkv', 100, { qualityTags: [] }),
        ]),
      ],
      entries: [],
      recent: [
        recent({ eventId: 'suffix', name: '流浪地球.2019.1080p.BluRay.HDR.mkv', seconds: 40, duration: 100, watchedAt: 10 }),
        recent({ eventId: 'prefix', name: '流浪地球2.mkv', seconds: 60, duration: 100, watchedAt: 20 }),
        recent({ eventId: 'extra-token', name: '流浪地球导演剪辑版 国语.mkv', seconds: 70, duration: 100, watchedAt: 30 }),
      ],
    })
    const earth = films.find(film => film.mediaKey === 'douban:earth')!
    const extra = films.find(film => film.mediaKey === 'douban:earth-extra')!
    expect(earth.progress).toMatchObject({ percent: 40, version: { fileUid: 'drive::1' } })
    // 「国语」不在白名单内，不能被宽松匹配吞掉
    expect(extra.progress).toBeUndefined()
  })

  it('does not share an episode progress between separate series groups', () => {
    const films = buildLibraryFilms({
      groups: [
        filmGroup('douban:three-body-1', '三体', 2023, [
          version('drive::11', '三体.S01E01.mkv', 100, { season: 1, episode: 1, qualityTags: [] }),
        ]),
        filmGroup('douban:three-body-2', '三体', 2023, [
          version('drive::12', '三体.S01E02.mkv', 100, { season: 1, episode: 2, qualityTags: [] }),
        ]),
      ],
      entries: [],
      recent: [
        recent({ eventId: 'ep1', name: '三体.S01E01.1080p.mkv', seconds: 15, duration: 100, watchedAt: 10 }),
      ],
    })
    const episode1 = films.find(film => film.mediaKey === 'douban:three-body-1')!
    const episode2 = films.find(film => film.mediaKey === 'douban:three-body-2')!
    expect(episode1.progress).toMatchObject({ percent: 15, version: { fileUid: 'drive::11' } })
    expect(episode2.progress).toBeUndefined()
  })

  it('matches spaced Chinese episode suffixes only for the matching episode', () => {
    const films = buildLibraryFilms({
      groups: [
        filmGroup('douban:tide-plain', '潮汐来信', 2024, [
          version('drive::13', '潮汐来信.mp4', 100, { qualityTags: [] }),
        ]),
        filmGroup('douban:three-body-1', '三体', 2023, [
          version('drive::14', '三体.S01E01.mkv', 100, { season: 1, episode: 1, qualityTags: [] }),
        ]),
        filmGroup('douban:three-body-2', '三体', 2023, [
          version('drive::15', '三体.S01E02.mkv', 100, { season: 1, episode: 2, qualityTags: [] }),
        ]),
      ],
      entries: [],
      recent: [
        recent({ eventId: 'tide-spaced', name: '潮汐来信 · 第 10 集.mkv', seconds: 10, duration: 100, watchedAt: 10 }),
        recent({ eventId: 'ep2-spaced', name: '三体 · 第 02 集.mkv', seconds: 50, duration: 100, watchedAt: 20 }),
      ],
    })
    expect(films.find(film => film.mediaKey === 'douban:tide-plain')?.progress).toBeUndefined()
    expect(films.find(film => film.mediaKey === 'douban:three-body-1')?.progress).toBeUndefined()
    expect(films.find(film => film.mediaKey === 'douban:three-body-2')?.progress).toMatchObject({ percent: 50 })
  })

  it('assigns each history record to a single highest-scoring film and keeps exact ids working', () => {
    const films = buildLibraryFilms({
      groups: [
        filmGroup('douban:shared-a', '同名影片甲', 2024, [
          version('drive::21', '同名文件.mkv', 100, { qualityTags: [] }),
        ]),
        filmGroup('douban:shared-b', '同名影片乙', 2024, [
          version('drive::22', '同名文件.mkv', 100, { qualityTags: [] }),
        ]),
      ],
      entries: [],
      recent: [
        recent({ eventId: 'shared', name: '同名文件.mkv', seconds: 50, duration: 100, watchedAt: 10 }),
      ],
    })
    expect(films.filter(film => film.progress)).toEqual([])

    const exact = buildLibraryFilms({
      groups: [
        filmGroup('douban:exact-fid', '按文件编号', 2024, [
          version('drive::31', '任意名字.mkv', 100, { qualityTags: [] }),
        ]),
        filmGroup('douban:exact-pick', '按播放码', 2024, [
          version('drive::32', '另一个名字.mkv', 100, { qualityTags: [] }),
        ]),
      ],
      entries: [
        entry('drive::32', { ext: { pickCode: 'pick-32' } }),
      ],
      recent: [
        recent({ eventId: 'by-fid', fid: '31', name: '完全不同的历史名.mkv', seconds: 30, duration: 100, watchedAt: 10 }),
        recent({ eventId: 'by-pick', pickCode: 'pick-32', name: '完全不同的历史名2.mkv', seconds: 60, duration: 100, watchedAt: 20 }),
      ],
    })
    expect(exact.find(film => film.mediaKey === 'douban:exact-fid')?.progress).toMatchObject({ percent: 30 })
    expect(exact.find(film => film.mediaKey === 'douban:exact-pick')?.progress).toMatchObject({ percent: 60 })
  })

  it('leaves progress unassigned for conflicting file IDs and ambiguous seasons or release years', () => {
    const films = buildLibraryFilms({
      groups: [
        filmGroup('movie:one', '信号', 2020, [version('drive::1', '信号.2020.mkv', 100)]),
        filmGroup('movie:two', '信号', 2025, [version('drive::2', '信号.2025.mkv', 100)]),
        filmGroup('tv:one', '远航', 2021, [version('drive::3', '远航.S01E02.mkv', 100)]),
        filmGroup('tv:two', '远航', 2021, [version('drive::4', '远航.S02E02.mkv', 100)]),
      ],
      entries: ['drive::1', 'drive::2', 'drive::3', 'drive::4'].map(uid => entry(uid)),
      recent: [
        recent({ name: '信号.2020.mkv', fid: '99', pickCode: 'other', seconds: 60, duration: 100 }),
        recent({ name: '信号.2025.mkv', fid: '2', pickCode: 'other', seconds: 60, duration: 100 }),
        recent({ name: '信号.1080p.mkv', seconds: 70, duration: 100 }),
        recent({ name: '远航.E02', seconds: 80, duration: 100 }),
      ],
    })
    expect(continueWatchingFilms(films)).toEqual([])
    expect(films.every(film => film.progress === undefined)).toBe(true)
  })

  it('resumes the right episode and retains words inside titles when parsing release suffixes', () => {
    const films = buildLibraryFilms({
      groups: [
        filmGroup('tv:first', '远航', 2023, [version('drive::11', '远航.S01E01.WEB-DL.mkv', 100)]),
        filmGroup('tv:second', '远航', 2023, [version('drive::12', '远航.S01E02.WEB-DL.mkv', 100)]),
        filmGroup('movie:short', '夜航计划', 2023, [version('drive::13', '夜航 计划.mkv', 100)]),
        filmGroup('movie:long', '纪事', 2023, [version('drive::14', '纪事.mkv', 100)]),
      ],
      entries: ['drive::11', 'drive::12', 'drive::13', 'drive::14'].map(uid => entry(uid)),
      recent: [
        recent({ name: '远航.S01E02.WEBRip.mkv', seconds: 55, duration: 100 }),
        recent({ name: '夜航 HD 计划.mkv', seconds: 65, duration: 100 }),
        recent({ name: '纪事.1990.1991.1992.1993.1994.1995.1996.1997.1998.1999.2000.2001.2002.2003.2004.2005.2006.2007.mkv', seconds: 75, duration: 100 }),
      ],
    })
    const watching = continueWatchingFilms(films)
    expect(watching.map(film => film.mediaKey)).toEqual(['tv:second'])
    expect(resolveLibraryPlayback(watching[0]!)).toMatchObject({ startTime: 55, version: { fid: '12' } })
  })

  it('keeps an older playable resume and honors authoritative removal of all labels', () => {
    const [film] = buildLibraryFilms({
      groups: [filmGroup('movie:one', '夜航', 2020, [
        version('drive::1', '夜航.mkv', 100),
        version('drive::2', '夜航.webm', 100),
      ])],
      entries: [entry('drive::1')],
      recent: [
        recent({ name: '夜航.mkv', fid: '1', seconds: 30, duration: 100, watchedAt: 1, tags: ['removed'] }),
        recent({ name: '夜航.webm', fid: '2', seconds: 60, duration: 100, watchedAt: 2 }),
      ],
      labelsByFid: { 1: [] },
    })
    expect(continueWatchingFilms([film!])).toHaveLength(1)
    expect(resolveLibraryPlayback(film!)).toMatchObject({ startTime: 30, version: { fid: '1' } })
    expect(film?.labelIds).toEqual([])
    expect(tagOptions([film!], { removed: { id: 'removed', name: '已移除', color: '' } })).toHaveLength(1)
  })

  it('sorts continue watching by watchedAt then percent and keeps missing timestamps last', () => {
    const films = sampleFilms()
    const multi = films.find(film => film.title === '多格式演示')!
    const tide = films.find(film => film.title === '潮汐来信')!
    const lowRecent = {
      ...multi,
      mediaKey: 'douban:low-recent' as LibraryFilm['mediaKey'],
      progress: {
        ...multi.progress!,
        percent: 8,
        watchedAt: 1_000_000_000_000,
      },
    }
    const highOld = {
      ...tide,
      mediaKey: 'douban:high-old' as LibraryFilm['mediaKey'],
      progress: {
        ...tide.progress!,
        percent: 92,
        watchedAt: 1_000,
      },
    }
    const tieLow = {
      ...lowRecent,
      mediaKey: 'douban:tie-low' as LibraryFilm['mediaKey'],
      progress: { ...lowRecent.progress, percent: 20, watchedAt: 1_000_000_000_000 },
    }
    const noTime = {
      ...highOld,
      mediaKey: 'douban:no-time' as LibraryFilm['mediaKey'],
      progress: { ...highOld.progress, percent: 99, watchedAt: undefined },
    }
    expect(continueWatchingFilms([noTime, highOld, lowRecent, tieLow]).map(film => film.mediaKey)).toEqual([
      'douban:tie-low',
      'douban:low-recent',
      'douban:high-old',
      'douban:no-time',
    ])
  })
})

describe('library playable and locatable versions', () => {
  function filmWith(versions: LibraryVersion[], progressVersion?: LibraryVersion): LibraryFilm {
    return {
      mediaKey: 'douban:playable',
      title: '可播放性',
      aliases: [],
      mediaType: 'movie',
      categoryLabel: '电影',
      genres: [],
      recordTags: [],
      directors: [],
      actors: [],
      versions,
      defaultVersion: versions[0],
      labelIds: [],
      addedAtMs: 1,
      ...(progressVersion
        ? {
            progress: {
              percent: 50,
              seconds: 1800,
              duration: 3600,
              recent: {} as never,
              version: progressVersion,
            },
          }
        : {}),
    }
  }
  function lv(overrides: Partial<LibraryVersion>): LibraryVersion {
    return {
      fileUid: 'uid-1',
      fid: '1',
      sourceId: '115:1',
      fileName: '影片.mkv',
      extension: 'mkv',
      formatLabel: 'MKV',
      sizeBytes: 100,
      parentNativeId: '10',
      pickCode: 'pick-1',
      durationSec: 3600,
      qualityTags: [],
      presence: 'present',
      ...overrides,
    }
  }

  it('requires present presence and pickCode for both playback and locate', () => {
    expect(isPlayableVersion(lv({}))).toBe(true)
    expect(isPlayableVersion(lv({ presence: 'missing' }))).toBe(false)
    expect(isPlayableVersion(lv({ pickCode: undefined }))).toBe(false)
    expect(isLocatableVersion(lv({ presence: 'missing' }))).toBe(false)
    expect(isLocatableVersion(lv({ pickCode: undefined }))).toBe(false)
    expect(isLocatableVersion(lv({}))).toBe(true)
    expect(isPlayableVersion(undefined)).toBe(false)
  })

  it('falls back to a playable version without carrying another version progress', () => {
    const missing = lv({ fileUid: 'uid-missing', fid: '1', presence: 'missing' })
    const fallback = lv({ fileUid: 'uid-fallback', fid: '2', pickCode: 'pick-2' })
    const film = filmWith([missing, fallback], missing)
    expect(playbackProgressForVersion(film, missing)).toBeUndefined()
    expect(resolveLibraryPlayback(film)).toMatchObject({ version: { fileUid: 'uid-fallback' } })
    expect(resolveLibraryPlayback(film)?.progress).toBeUndefined()
    expect(resolveLibraryPlayback(film)?.startTime).toBeUndefined()
    expect(resolveLibraryLocateVersion(film)?.fileUid).toBe('uid-fallback')
  })

  it('plays from the start without a resume label when the stored progress exceeds the current file length', () => {
    const film = sampleFilms().find(film => film.mediaKey === 'douban:mock_multi')!
    const version = { ...film.progress!.version!, durationSec: 20 }
    const changed = {
      ...film,
      versions: [version],
      defaultVersion: version,
      progress: { ...film.progress!, version },
    }
    expect(resolveLibraryPlayback(changed)).toEqual({ version })
    expect(continueWatchingFilms([changed])).toEqual([])
  })

  it('does not resume when the progress version lacks a pickCode and no version is playable', () => {
    const noPick = lv({ fileUid: 'uid-nopick', fid: '1', pickCode: undefined })
    const fallback = lv({ fileUid: 'uid-fallback', fid: '2', pickCode: 'pick-2' })
    const film = filmWith([noPick, fallback], noPick)
    expect(resolveLibraryPlayback(film)?.version.fileUid).toBe('uid-fallback')
    expect(resolveLibraryPlayback(film)?.progress).toBeUndefined()
    expect(resolveLibraryLocateVersion(film)?.fileUid).toBe('uid-fallback')

    const onlyNoPick = filmWith([noPick])
    expect(resolveLibraryPlayback(onlyNoPick)).toBeUndefined()
    expect(resolveLibraryLocateVersion(onlyNoPick)).toBeUndefined()
  })

  it('keeps starred only when the index extension marks the file starred', () => {
    const unstarred = toLibraryVersion(version('drive::1', '影片.mkv', 100), entry('drive::1', { ext: { pickCode: 'pick-1' } }))
    const starred = toLibraryVersion(version('drive::1', '影片.mkv', 100), entry('drive::1', { ext: { pickCode: 'pick-1', starred: true } }))
    expect(unstarred.starred).toBeUndefined()
    expect(starred.starred).toBe(true)
  })
})
