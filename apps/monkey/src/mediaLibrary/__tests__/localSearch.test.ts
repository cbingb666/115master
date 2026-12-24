import type { IndexedEntry } from '@115master/file-index'
import type { MediaVersionGroup, MediaVersionItem } from '@115master/media-library'
import { describe, expect, it } from 'vitest'
import {
  buildLocalSearchSnapshot,
  emptyLocalSearchSnapshot,
  isSearchableEntryKind,
  pickDefaultFilmVersion,
  queryLocalEntries,
} from '../localSearch'

function entry(overrides: Record<string, unknown> = {}): IndexedEntry {
  return {
    uid: '115:100000001::260',
    sourceId: '115:100000001',
    nativeId: '260',
    parentNativeId: '100',
    name: '星际远航.2024.mkv',
    kind: 'video',
    sizeBytes: 2_000,
    modifiedAtMs: 1_700_000_000_000,
    ext: { pickCode: 'pc-260' },
    ...overrides,
  } as unknown as IndexedEntry
}

function version(overrides: Record<string, unknown> = {}): MediaVersionItem {
  return {
    fileUid: '115:100000001::260',
    fileName: '星际远航.2024.mkv',
    presence: 'present',
    sizeBytes: 2_000,
    qualityTags: ['1080P'],
    ...overrides,
  } as unknown as MediaVersionItem
}

function group(overrides: Record<string, unknown> = {}): MediaVersionGroup {
  return {
    mediaKey: 'movie:interstellar:2024',
    title: '星际远航',
    versions: [version()],
    record: {
      title: '星际远航',
      originalTitle: 'Star Voyage',
      aliases: ['星际'],
      year: 2024,
      genres: ['科幻'],
      actorNames: ['林夏'],
      actors: [{ name: '林夏' }, { name: '周野' }],
      directors: ['', { name: '沈星河' }],
      primaryRating: 8.6,
      ratings: [{ source: 'TMDB', score: 8.1 }],
      sources: ['TMDB'],
      poster: { url: '/poster.jpg' },
    },
    ...overrides,
  } as unknown as MediaVersionGroup
}

describe('本机搜索快照', () => {
  it('keeps only video and nfo indexed entries and carries native ids and pick codes', () => {
    expect(isSearchableEntryKind('video')).toBe(true)
    expect(isSearchableEntryKind('nfo')).toBe(true)
    expect(isSearchableEntryKind('subtitle')).toBe(false)
    expect(emptyLocalSearchSnapshot('115:1')).toEqual({ sourceId: '115:1', entries: [], films: [] })

    const snapshot = buildLocalSearchSnapshot('115:100000001', [
      entry(),
      entry({ uid: '115:100000001::261', nativeId: '261', name: 'movie.nfo', kind: 'nfo', ext: undefined }),
      entry({ uid: '115:100000001::263', nativeId: '263', name: '字幕.ass', kind: 'subtitle' }),
      entry({ uid: '115:100000001::264', nativeId: '264', name: '说明.txt', kind: 'document' }),
      entry({ uid: '115:100000001::265', nativeId: '265', name: '文件夹', kind: 'directory' }),
    ], [])
    expect(snapshot.entries).toEqual([
      {
        fid: '260',
        parentId: '100',
        name: '星际远航.2024.mkv',
        kind: 'video',
        sizeBytes: 2_000,
        modifiedAtMs: 1_700_000_000_000,
        pickCode: 'pc-260',
      },
      {
        fid: '261',
        parentId: '100',
        name: 'movie.nfo',
        kind: 'nfo',
        sizeBytes: 2_000,
        modifiedAtMs: 1_700_000_000_000,
      },
    ])
    expect(snapshot.folderParents).toEqual({ 265: '100' })
  })

  it('builds ancestor folder relations from directory entries and merges known parents', () => {
    const snapshot = buildLocalSearchSnapshot(
      '115:100000001',
      [
        entry({ uid: '115:100000001::103', nativeId: '103', parentNativeId: '100', name: '多格式样例', kind: 'directory' }),
        entry({ uid: '115:100000001::107', nativeId: '107', parentNativeId: '103', name: '拍摄素材', kind: 'directory' }),
        entry({ uid: '115:100000001::104', nativeId: '104', parentNativeId: '0', name: '根目录文件夹', kind: 'directory' }),
        entry({ uid: '115:100000001::260', nativeId: '260', parentNativeId: '107', name: '星际远航.mkv' }),
      ],
      [],
      { 100: '0', 103: '999' },
    )
    expect(snapshot.entries.map(item => [item.fid, item.parentId])).toEqual([['260', '107']])
    expect(snapshot.folderParents).toEqual({
      100: '0',
      103: '100',
      107: '103',
      104: '0',
    })
    const noDirectories = buildLocalSearchSnapshot('115:100000001', [entry()], [])
    expect(noDirectories.folderParents).toBeUndefined()
  })

  it('builds films with merged metadata, present versions and default version', () => {
    const snapshot = buildLocalSearchSnapshot('115:100000001', [
      entry(),
      entry({ uid: '115:100000001::266', nativeId: '266', name: '星际远航.4K.mkv', ext: { pickCode: 'pc-4k' } }),
    ], [
      group({
        versions: [
          version(),
          version({
            fileUid: '115:100000001::266',
            fileName: '星际远航.4K.mkv',
            sizeBytes: 4_000,
            qualityTags: ['4K', 'HDR'],
          }),
          version({
            fileUid: '115:100000001::999',
            fileName: '星际远航.REMUX.mkv',
            presence: 'missing',
            qualityTags: ['4K', 'REMUX'],
          }),
        ],
      }),
      group({ mediaKey: 'movie:missing', record: undefined, versions: [version()] }),
      group({
        mediaKey: 'movie:no-present',
        record: { title: '仅缺库' },
        versions: [version({ presence: 'missing' })],
      }),
    ])

    expect(snapshot.films).toHaveLength(1)
    const film = snapshot.films[0]!
    expect(film).toMatchObject({
      mediaKey: 'movie:interstellar:2024',
      title: '星际远航',
      originalTitle: 'Star Voyage',
      aliases: ['星际'],
      year: 2024,
      genres: ['科幻'],
      actorNames: ['林夏', '周野'],
      directors: ['沈星河'],
      rating: 8.6,
      source: 'TMDB',
      posterUrl: '/poster.jpg',
    })
    expect(film.versions.map(item => item.fid)).toEqual(['260', '266'])
    expect(film.defaultVersion).toMatchObject({ fid: '266', pickCode: 'pc-4k' })
  })

  it('uses fallbacks for absent record fields and missing pick codes', () => {
    const snapshot = buildLocalSearchSnapshot('115:100000001', [
      entry({ ext: {} }),
    ], [
      group({
        record: {
          title: '稀疏记录',
          actors: [{ name: '林夏' }],
          ratings: [{ source: 'IMDb', score: 7.5 }],
        },
        versions: [version({ matchedSource: 'IMDb' })],
      }),
    ])
    const film = snapshot.films[0]!
    expect(film).toMatchObject({
      title: '稀疏记录',
      actorNames: ['林夏'],
      directors: [],
      rating: 7.5,
      source: 'IMDb',
    })
    expect(film.posterUrl).toBeUndefined()
    expect(film.versions[0]!.pickCode).toBeUndefined()
    expect(film.defaultVersion?.fid).toBe('260')
  })
})

describe('默认版本选择', () => {
  const base = {
    fid: '1',
    fileName: 'a.mkv',
    sizeBytes: 1,
    parentId: '1',
    qualityTags: [] as string[],
  }

  it('prefers present versions and follows quality, then size, then file name', () => {
    expect(pickDefaultFilmVersion([])).toBeUndefined()
    expect(pickDefaultFilmVersion([
      { ...base, fid: '720', pickCode: 'p', qualityTags: ['720P'], sizeBytes: 99_000 },
      { ...base, fid: '1080', pickCode: 'p', qualityTags: ['1080P'], sizeBytes: 10_000 },
    ])?.fid).toBe('1080')
    expect(pickDefaultFilmVersion([
      { ...base, fid: '1080', pickCode: 'p', qualityTags: ['1080P', 'HDR'], sizeBytes: 10_000 },
      { ...base, fid: '1080-big', pickCode: 'p', qualityTags: ['1080P'], sizeBytes: 99_000 },
    ])?.fid).toBe('1080')
    expect(pickDefaultFilmVersion([
      { ...base, fid: 'small', pickCode: 'p', qualityTags: ['4K'], sizeBytes: 10_000 },
      { ...base, fid: 'big', pickCode: 'p', qualityTags: ['4K'], sizeBytes: 20_000 },
    ])?.fid).toBe('big')
    expect(pickDefaultFilmVersion([
      { ...base, fid: 'b', fileName: 'b.mkv', pickCode: 'p', qualityTags: ['4K'], sizeBytes: 20_000 },
      { ...base, fid: 'a', fileName: 'a.mkv', pickCode: 'p', qualityTags: ['4K'], sizeBytes: 20_000 },
    ])?.fid).toBe('a')
    expect(pickDefaultFilmVersion([
      { ...base, fid: 'missing', qualityTags: ['4K'], sizeBytes: 90_000 },
      { ...base, fid: 'present', pickCode: 'p', qualityTags: ['720P'], sizeBytes: 10_000 },
    ])?.fid).toBe('present')
  })

  it('honors an explicit primary marker when one is available', () => {
    const primary = { ...base, fid: 'primary', pickCode: 'p', qualityTags: ['720P'], isPrimary: true } as typeof base & { isPrimary: boolean }
    const better = { ...base, fid: '4k', pickCode: 'p', qualityTags: ['4K', 'REMUX'], sizeBytes: 99_000 }
    expect(pickDefaultFilmVersion([better, primary])?.fid).toBe('primary')
  })
})

describe('内存条目查询', () => {
  const entries = [
    { fid: '1', parentId: '10', name: '星际.2024.mkv', kind: 'video' as const, sizeBytes: 1, modifiedAtMs: 1, path: '/电影/科幻/星际.2024.mkv' },
    { fid: '2', parentId: '10', name: '星际.ass', kind: 'nfo' as const, sizeBytes: 1, modifiedAtMs: 1, path: '/电影/科幻/星际.ass' },
    { fid: '3', parentId: '20', name: '星际续集.mkv', kind: 'video' as const, sizeBytes: 1, modifiedAtMs: 1 },
  ]

  it('filters keyword, kind, parent and path prefix with a limit', () => {
    expect(queryLocalEntries(entries, { nameContains: '星际' }).map(item => item.fid)).toEqual(['1', '2', '3'])
    expect(queryLocalEntries(entries, { nameContains: 'Star' })).toEqual([])
    expect(queryLocalEntries(entries, { kinds: ['video'] }).map(item => item.fid)).toEqual(['1', '3'])
    expect(queryLocalEntries(entries, { parentNativeId: '10', kinds: ['video'] }).map(item => item.fid)).toEqual(['1'])
    expect(queryLocalEntries(entries, { pathPrefix: '/电影/科幻/' }).map(item => item.fid)).toEqual(['1', '2'])
    expect(queryLocalEntries(entries, { pathPrefix: '/电影' }).map(item => item.fid)).toEqual(['1', '2'])
    expect(queryLocalEntries(entries, { nameContains: '星际', limit: 2 }).map(item => item.fid)).toEqual(['1', '2'])
    expect(queryLocalEntries(entries, { nameContains: '  ' }).map(item => item.fid)).toEqual(['1', '2', '3'])
  })
})
