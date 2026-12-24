import type { Share } from '@115master/drive115'
import type { CurrentFolderScope } from '../scopeContext'
import type { BuildSearchResultsInput, SearchFileResult, SearchFilmResult, SearchFolderResult, SearchResults, SearchTagInput } from '../searchModel'
import type { LocalFilm, LocalSearchEntry, LocalSearchSnapshot } from '@/mediaLibrary/localSearch'
import { describe, expect, it } from 'vitest'
import {
  buildSearchResults,
  fileDisplayPath,
  fileExtension,
  queryTokens,
  splitFileNameForDisplay,
  splitHighlight,
} from '../searchModel'

const sourceId = '115::100000001'

function film(overrides: Partial<LocalFilm> = {}): LocalFilm {
  return {
    mediaKey: 'movie:interstellar:2024',
    title: '星际远航',
    originalTitle: 'Star Voyage',
    aliases: [],
    year: 2024,
    genres: ['科幻', '冒险'],
    actorNames: ['林夏', '周野'],
    directors: ['沈星河'],
    rating: 8.6,
    source: 'TMDB',
    posterUrl: '/poster.jpg',
    versions: [
      {
        fid: '260',
        pickCode: 'pc-260',
        fileName: '星际远航.2024.1080P.mkv',
        sizeBytes: 2_000,
        parentId: '100',
        qualityTags: ['1080P'],
      },
    ],
    ...overrides,
  }
}

function localEntry(overrides: Partial<LocalSearchEntry> = {}): LocalSearchEntry {
  return {
    fid: '260',
    parentId: '100',
    name: '星际远航.2024.1080P.mkv',
    kind: 'video',
    sizeBytes: 2_000,
    modifiedAtMs: 1_700_000_000_000,
    pickCode: 'pc-260',
    ...overrides,
  }
}

function snapshot(overrides: Partial<LocalSearchSnapshot> = {}): LocalSearchSnapshot {
  return {
    sourceId,
    entries: [],
    films: [],
    ...overrides,
  }
}

function remoteFile(id: string, name: string, parentId: string, extra: Record<string, unknown> = {}): Share.Entity.FilesItem {
  return {
    fc: 1,
    fid: id,
    cid: parentId,
    pid: parentId,
    n: name,
    ns: name,
    pc: `remote-pc-${id}`,
    s: '1024',
    t: 1_700_000_000,
    tu: 1_700_000_000,
    ico: fileExtension(name) || 'bin',
    iv: fileExtension(name) === 'mkv' || fileExtension(name) === 'mp4' ? 1 : 0,
    ...extra,
  } as unknown as Share.Entity.FilesItem
}

function remoteFolder(cid: string, name: string, parentId = '0'): Share.Entity.FilesItem {
  return {
    fc: 0,
    cid,
    pid: parentId,
    n: name,
    ns: name,
  } as unknown as Share.Entity.FilesItem
}

function build(overrides: Partial<BuildSearchResultsInput>): SearchResults {
  return buildSearchResults({
    query: '',
    scope: { mode: 'all' },
    local: snapshot(),
    remoteItems: [],
    remotePhase: 'done',
    tags: [],
    ...overrides,
  })
}

const currentFolder: CurrentFolderScope = {
  cid: '100',
  name: '视频与字幕',
  path: '全部文件 / 视频与字幕',
  fsPath: '/视频与字幕',
}

describe('文本工具', () => {
  it('segments query tokens and splits highlights without losing matches at boundaries', () => {
    expect(queryTokens('  星际  4K ').map(token => token.lower)).toEqual(['星际', '4k'])
    expect(splitHighlight('星际远航 星际', '星际')).toEqual([
      { text: '星际', match: true },
      { text: '远航 ', match: false },
      { text: '星际', match: true },
    ])
    expect(splitHighlight('abc', '')).toEqual([{ text: 'abc', match: false }])
    expect(splitFileNameForDisplay('星际远航.2024.mkv')).toEqual({ base: '星际远航.2024', ext: '.mkv' })
    expect(splitFileNameForDisplay('README')).toEqual({ base: 'README', ext: '' })
    expect(fileDisplayPath('全部文件 / 视频与字幕')).toBe('视频与字幕')
    expect(fileDisplayPath('')).toBe('全部文件')
  })
})

describe('影片与文件组合', () => {
  it('orders groups and hides video versions already represented by a matched film', () => {
    const result = build({
      query: '星际',
      local: snapshot({ entries: [localEntry()], films: [film()] }),
    })
    expect(result.groups.map(group => group.kind)).toEqual(['films', 'actions'])
    expect(result.films[0]).toMatchObject({
      reason: '',
      titleMatched: true,
      rating: 8.6,
      source: 'TMDB',
      versionCount: 1,
    })
    expect(result.films[0]!.defaultVersion?.pickCode).toBe('pc-260')
    expect(result.files).toHaveLength(0)
    expect(result.rows.map(row => row.type)).toEqual(['film', 'view-all'])
  })

  it('keeps subtitles and NFO files visible while hiding film versions', () => {
    const result = build({
      query: '星际',
      local: snapshot({
        entries: [
          localEntry(),
          localEntry({ fid: '263', name: '星际远航.zh.ass', kind: 'nfo' }),
        ],
        films: [film()],
      }),
    })
    expect(result.films).toHaveLength(1)
    expect(result.files.map(file => file.name)).toEqual(['星际远航.zh.ass'])
  })

  it('does not hide versions when the query contains an extension or path separator', () => {
    const dotted = film({
      mediaKey: 'movie:dotted',
      title: '星际.远航.2024',
      versions: [{
        fid: '260',
        pickCode: 'pc-260',
        fileName: '星际.远航.2024.mkv',
        sizeBytes: 2_000,
        parentId: '100',
        qualityTags: [],
      }],
    })
    const result = build({
      query: '星际.远航.2024',
      local: snapshot({
        entries: [localEntry({ name: '星际.远航.2024.mkv' })],
        films: [dotted],
      }),
    })
    expect(result.specificQuery).toBe(true)
    // 查询同时命中影片与文件时，精确文件查询仍保留该视频文件。
    expect(result.films).toHaveLength(1)
    expect(result.files.map(file => file.name)).toEqual(['星际.远航.2024.mkv'])

    const slash = build({
      query: '视频/星际',
      local: snapshot({ entries: [localEntry({ name: '星际远航.mkv' })], films: [film()] }),
    })
    expect(slash.specificQuery).toBe(true)
  })

  it('shows a film when the query matches actor, director, genre or year and puts reason first', () => {
    const actor = build({ query: '林夏', local: snapshot({ films: [film()] }) })
    expect(actor.films[0]).toMatchObject({ titleMatched: false, reason: '主演 林夏' })

    const director = build({ query: '沈星河', local: snapshot({ films: [film()] }) })
    expect(director.films[0]!.reason).toBe('导演 沈星河')

    const genre = build({ query: '科幻', local: snapshot({ films: [film()] }) })
    expect(genre.films[0]!.reason).toBe('类型 科幻')

    const year = build({ query: '2024', local: snapshot({ films: [film({ genres: [], actorNames: [], directors: [] })] }) })
    expect(year.films[0]!.reason).toBe('2024 年')
  })

  it('sorts title matches before metadata matches and by rating', () => {
    const titleMatch = film({ mediaKey: 'movie:other', title: '星际归来', rating: 5 })
    const ratingHigh = film({ mediaKey: 'movie:high', title: '远航', rating: 9, genres: ['星际'] })
    const ratingLow = film({ mediaKey: 'movie:low', title: '远航 2', rating: 6, genres: ['星际'] })
    const result = build({ query: '星际', local: snapshot({ films: [ratingLow, ratingHigh, titleMatch] }) })
    expect(result.films.map(item => item.film.mediaKey)).toEqual(['movie:other', 'movie:high', 'movie:low'])
  })

  it('merges local and remote files by fid and path and keeps remote-only files', () => {
    const result = build({
      query: '演示',
      local: snapshot({
        entries: [
          localEntry({ fid: '200', name: '演示素材.mp4', parentId: '100', pickCode: 'local-pc' }),
        ],
      }),
      remoteItems: [
        remoteFile('200', '演示素材.mp4', '100', { s: '2048', pc: 'remote-pc' }),
        remoteFile('261', '演示脚本.txt', '107', { s: '512', ico: 'txt' }),
      ],
    })
    expect(result.files).toHaveLength(2)
    const merged = result.files.find(file => file.fid === '200')!
    expect(merged).toMatchObject({
      source: 'both',
      parentId: '100',
      sizeBytes: 2048,
      pickCode: 'remote-pc',
      kind: 'video',
    })
    const remoteOnly = result.files.find(file => file.fid === '261')!
    expect(remoteOnly).toMatchObject({ source: 'remote', kind: 'document', ext: 'txt', sizeBytes: 512 })
    expect(result.files.map(file => file.name)).toEqual(['演示素材.mp4', '演示脚本.txt'])
  })

  it('deduplicates folders by cid and limits display to three folders and six files', () => {
    const folders = Array.from({ length: 4 }, (_, index) => remoteFolder(String(500 + index), `演示文件夹 ${index}`))
    const files = Array.from({ length: 8 }, (_, index) => remoteFile(String(600 + index), `演示文件 ${index}.txt`, '105'))
    const result = build({ query: '演示', remoteItems: [...folders, folders[0]!, ...files] })
    expect(result.folders).toHaveLength(4)
    expect(result.files).toHaveLength(8)
    expect(result.fileTotal).toBe(12)
    expect(result.remaining).toBe(3)
    expect(result.groups.find(group => group.kind === 'files')!.rows.map(row => row.type)).toEqual([
      'folder',
      'folder',
      'folder',
      'file',
      'file',
      'file',
      'file',
      'file',
      'file',
      'more-files',
    ])
    const moreRows = result.groups.find(group => group.kind === 'files')!.rows
    const more = moreRows[moreRows.length - 1]!
    expect(more).toMatchObject({ type: 'more-files', count: 3 })
  })

  it('keeps remote results hidden while loading or showing previous items not ready', () => {
    const loading = build({
      query: '演示',
      remoteItems: [remoteFile('261', '演示脚本.txt', '107')],
      remotePhase: 'loading',
    })
    expect(loading.files).toHaveLength(0)
    expect(loading.canViewAll).toBe(true)

    const error = build({ query: '演示', remotePhase: 'error' })
    expect(error.total).toBe(0)
    expect(error.canViewAll).toBe(true)
    expect(error.groups).toEqual([])
  })

  it('matches tags only without current-folder scope and preserves optional counts', () => {
    const tags: SearchTagInput[] = [
      { id: '1', name: '演示素材', count: 2 },
      { id: '2', name: '待整理' },
    ]
    const all = build({ query: '演示', tags })
    expect(all.tags).toEqual([{ id: '1', name: '演示素材', count: 2 }])

    const scoped = build({ query: '演示', scope: { mode: 'current', folder: currentFolder }, tags, remoteItems: [remoteFolder('501', '演示目录', '100')] })
    expect(scoped.tags).toEqual([])
    expect(scoped.folders.map(folder => folder.cid)).toEqual(['501'])
  })
})

describe('当前文件夹范围', () => {
  it('filters local films and entries to the current folder or its indexed path', () => {
    const inFolder = film({ mediaKey: 'movie:in', versions: [{ ...film().versions[0]!, parentId: '100' }] })
    const outFolder = film({ mediaKey: 'movie:out', title: '星际远航 2', versions: [{ ...film().versions[0]!, fid: '999', parentId: '200' }] })
    const local = snapshot({
      films: [inFolder, outFolder],
      entries: [
        localEntry({ fid: '260', name: '星际远航.2024.1080P.mkv', parentId: '100' }),
        localEntry({ fid: '2', name: '星际 其他.mp4', parentId: '200' }),
        localEntry({ fid: '3', name: '星际 路径.mp4', parentId: 'x', path: '/视频与字幕/子目录' }),
      ],
    })
    const result = build({ query: '星际', scope: { mode: 'current', folder: currentFolder }, local })
    expect(result.films.map(item => item.film.mediaKey)).toEqual(['movie:in'])
    // 影片已出现时，其视频版本不重复；仅返回范围内其余文件。
    expect(result.files.map(file => file.fid)).toEqual(['3'])
  })

  it('adds a film to current-folder results when the remote search confirms a version inside its subtree', () => {
    const nested = film({
      mediaKey: 'movie:nested',
      title: '星际远航',
      versions: [{ ...film().versions[0]!, fid: '260', parentId: '103' }],
    })
    const local = snapshot({ films: [nested], entries: [localEntry({ fid: '260', parentId: '103' })] })
    const beforeRemote = build({ query: '星际', scope: { mode: 'current', folder: currentFolder }, local, remotePhase: 'loading' })
    expect(beforeRemote.films).toHaveLength(0)

    const afterRemote = build({
      query: '星际',
      scope: { mode: 'current', folder: currentFolder },
      local,
      remoteItems: [remoteFile('260', '星际远航.2024.1080P.mkv', '103')],
    })
    expect(afterRemote.films.map(item => item.film.mediaKey)).toEqual(['movie:nested'])
    expect(afterRemote.files).toHaveLength(0)
  })
})

describe('排序与默认版本', () => {
  it('orders folders and files by prefix match, kind, modified time and name', () => {
    const result = build({
      query: '演示',
      remoteItems: [
        remoteFolder('3', '其他演示'),
        remoteFolder('1', '演示 二'),
        remoteFolder('2', '演示 一'),
        remoteFile('a', '文档演示.txt', '105', { tu: 300 }),
        remoteFile('b', '演示视频.mp4', '105', { tu: 100 }),
        remoteFile('c', '演示文档.txt', '105', { tu: 500 }),
      ],
    })
    expect(result.folders.map(folder => folder.name)).toEqual(['演示 一', '演示 二', '其他演示'])
    expect(result.files.map(file => file.name)).toEqual(['演示视频.mp4', '演示文档.txt', '文档演示.txt'])
  })

  it('uses defaultVersion chosen by quality and file size for film playback', () => {
    const versions: LocalFilm['versions'] = [
      { fid: '1', pickCode: 'p720', fileName: '片.720P.mkv', sizeBytes: 9_000, parentId: '1', qualityTags: ['720P'] },
      { fid: '2', pickCode: 'p4k', fileName: '片.4K.mkv', sizeBytes: 5_000, parentId: '1', qualityTags: ['4K'] },
      { fid: '3', fileName: '片.REMUX.mkv', sizeBytes: 90_000, parentId: '1', qualityTags: ['4K', 'REMUX'] },
    ]
    const result = build({
      query: '片',
      local: snapshot({ films: [film({ mediaKey: 'movie:quality', title: '片', versions })] }),
    })
    expect(result.films[0]!.defaultVersion).toMatchObject({ fid: '2', pickCode: 'p4k' })
  })
})

describe('exported row shapes', () => {
  it('exposes file fields with stable keys and search result metadata', () => {
    const result = build({
      query: '星际',
      local: snapshot({ entries: [localEntry({ fid: '260', name: '星际远航.mkv', parentId: '100' })], films: [film()] }),
    })
    expect(result.total).toBe(1)
    expect(result.fileTotal).toBe(0)
    const folderResult: SearchFolderResult = { key: 'folder:1', cid: '1', name: '星际', parentId: '0' }
    expect(folderResult.key).toBe('folder:1')
    const file: SearchFileResult = {
      key: 'file:1',
      fid: '1',
      name: 'a.txt',
      parentId: '0',
      sizeBytes: 1,
      modifiedAtMs: 0,
      kind: 'document',
      ext: 'txt',
      qualityTags: [],
      source: 'remote',
    }
    expect(file.kind).toBe('document')
    const filmResult: SearchFilmResult = result.films[0]!
    expect(filmResult.film.title).toBe('星际远航')
  })
})
