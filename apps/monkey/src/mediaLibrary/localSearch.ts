import type { EntryKind, IndexedEntry, SourceId } from '@115master/file-index'
import type { MediaVersionGroup, MediaVersionItem } from '@115master/media-library'

/**
 * 影库本地搜索视图的轻量快照。
 *
 * 只包含影库扫描范围内已经索引的 video / nfo 条目，以及已匹配并落库的影片。
 * 不含字幕、文档、压缩包与文件夹；这些由 115 网盘搜索补齐。
 */
export interface LocalSearchEntry {
  fid: string
  parentId: string
  name: string
  kind: 'video' | 'nfo'
  sizeBytes: number
  modifiedAtMs: number
  pickCode?: string
  path?: string
}

export interface LocalFilmVersion {
  fid: string
  pickCode?: string
  fileName: string
  sizeBytes: number
  parentId: string
  path?: string
  qualityTags: string[]
  edition?: string
  season?: number
  episode?: number
  partIndex?: number
  matchedSource?: string
}

export interface LocalFilm {
  mediaKey: string
  title: string
  originalTitle?: string
  aliases: string[]
  year?: number
  genres: string[]
  actorNames: string[]
  directors: string[]
  rating?: number
  source?: string
  posterUrl?: string
  versions: LocalFilmVersion[]
  defaultVersion?: LocalFilmVersion
}

export interface LocalSearchSnapshot {
  sourceId: string
  entries: LocalSearchEntry[]
  films: LocalFilm[]
  /** 已知目录父子关系（nativeId -> parentNativeId），用于离线判断当前文件夹子树。 */
  folderParents?: Readonly<Record<string, string>>
}

export interface LocalSearchEntryQuery {
  nameContains?: string
  kinds?: readonly EntryKind[]
  pathPrefix?: string
  parentNativeId?: string
  limit?: number
}

export function emptyLocalSearchSnapshot(sourceId = ''): LocalSearchSnapshot {
  return { sourceId, entries: [], films: [] }
}

export function isSearchableEntryKind(kind: EntryKind): kind is 'video' | 'nfo' {
  return kind === 'video' || kind === 'nfo'
}

function pickCodeOf(entry: IndexedEntry | undefined): string | undefined {
  const ext = entry?.ext
  if (!ext || typeof ext !== 'object')
    return undefined
  const raw = (ext as { pickCode?: unknown }).pickCode
  return typeof raw === 'string' && raw.trim() ? raw : undefined
}

function nativeIdOf(uid: string): string {
  const index = uid.indexOf('::')
  return index >= 0 ? uid.slice(index + 2) : uid
}

const RESOLUTION_SCORE: Record<string, number> = {
  '4K': 400,
  '1080P': 300,
  '720P': 200,
}

const EXTRA_QUALITY_SCORE: Record<string, number> = {
  'REMUX': 40,
  'DV': 30,
  'HDR': 20,
  'BluRay': 12,
  '10bit': 10,
  'HEVC': 8,
  'Atmos': 8,
  '60FPS': 5,
  'WEB-DL': 4,
  'AVC': 2,
}

function qualityScore(tags: readonly string[]): number {
  let score = 0
  for (const tag of tags) {
    if (tag in RESOLUTION_SCORE)
      score = Math.max(score, RESOLUTION_SCORE[tag]!)
  }
  for (const tag of tags)
    score += EXTRA_QUALITY_SCORE[tag] ?? 0
  return score
}

/**
 * 选择影片的默认播放版本。
 *
 * 当前 `MediaVersionGroup` 没有携带显式的「主版本」标记；若后续模型提供主版本标记，
 * 这里应优先采用主版本（例如 `isPrimary`）。在现有数据下按以下顺序回退：
 * 1. 仅在库（present）版本；
 * 2. 画质更高者（4K > 1080P > 720P > 未知，并叠加 HDR / DV / REMUX 等）；
 * 3. 同画质下文件更大者；
 * 4. 文件名稳定排序。
 */
export function pickDefaultFilmVersion(versions: readonly LocalFilmVersion[]): LocalFilmVersion | undefined {
  const present = versions.filter(version => version.pickCode)
  const candidates = present.length ? present : [...versions]
  if (!candidates.length)
    return undefined
  const explicit = (candidates as Array<LocalFilmVersion & { isPrimary?: boolean }>).find(version => version.isPrimary === true)
  if (explicit)
    return explicit
  return [...candidates].sort((a, b) =>
    qualityScore(b.qualityTags) - qualityScore(a.qualityTags)
    || b.sizeBytes - a.sizeBytes
    || a.fileName.localeCompare(b.fileName),
  )[0]
}

function toVersion(
  version: MediaVersionItem,
  entryByUid: ReadonlyMap<string, IndexedEntry>,
): LocalFilmVersion | undefined {
  if (version.presence !== 'present')
    return undefined
  const entry = entryByUid.get(version.fileUid)
  const pickCode = pickCodeOf(entry)
  return {
    fid: nativeIdOf(version.fileUid),
    ...(pickCode ? { pickCode } : {}),
    fileName: version.fileName,
    sizeBytes: version.sizeBytes,
    parentId: entry?.parentNativeId ?? '',
    ...(version.path ?? entry?.path ? { path: version.path ?? entry?.path } : {}),
    qualityTags: [...version.qualityTags],
    ...(version.edition ? { edition: version.edition } : {}),
    ...(version.season !== undefined ? { season: version.season } : {}),
    ...(version.episode !== undefined ? { episode: version.episode } : {}),
    ...(version.partIndex !== undefined ? { partIndex: version.partIndex } : {}),
    ...(version.matchedSource ? { matchedSource: version.matchedSource } : {}),
  }
}

export function buildLocalSearchSnapshot(
  sourceId: SourceId | string,
  entries: readonly IndexedEntry[],
  groups: readonly MediaVersionGroup[],
  knownFolderParents?: Readonly<Record<string, string>>,
): LocalSearchSnapshot {
  const indexedEntries: LocalSearchEntry[] = []
  const entryByUid = new Map<string, IndexedEntry>()
  const folderParents: Record<string, string> = { ...knownFolderParents }
  for (const entry of entries) {
    entryByUid.set(entry.uid, entry)
    if (entry.kind === 'directory' && entry.nativeId) {
      const parentId = entry.parentNativeId ?? '0'
      if (parentId && parentId !== entry.nativeId)
        folderParents[entry.nativeId] = parentId
      continue
    }
    if (!isSearchableEntryKind(entry.kind))
      continue
    const pickCode = pickCodeOf(entry)
    indexedEntries.push({
      fid: entry.nativeId,
      parentId: entry.parentNativeId ?? '0',
      name: entry.name,
      kind: entry.kind,
      sizeBytes: entry.sizeBytes,
      modifiedAtMs: entry.modifiedAtMs,
      ...(pickCode ? { pickCode } : {}),
      ...(entry.path ? { path: entry.path } : {}),
    })
  }

  const films: LocalFilm[] = []
  for (const group of groups) {
    const record = group.record
    if (!record)
      continue
    const versions = group.versions
      .map(version => toVersion(version, entryByUid))
      .filter((version): version is LocalFilmVersion => version !== undefined)
    if (!versions.length)
      continue
    const actorNames = [...new Set([
      ...(record.actorNames ?? []),
      ...(record.actors ?? []).map(actor => actor.name),
    ].map(name => name?.trim()).filter((name): name is string => !!name))]
    const directors = [...new Set((record.directors ?? []).map(person => person.name?.trim()).filter((name): name is string => !!name))]
    const rating = record.primaryRating ?? record.ratings?.[0]?.score
    const source = record.sources?.find(Boolean) ?? versions[0]?.matchedSource ?? record.ratings?.[0]?.source
    const film: LocalFilm = {
      mediaKey: group.mediaKey,
      title: record.title,
      ...(record.originalTitle ? { originalTitle: record.originalTitle } : {}),
      aliases: [...(record.aliases ?? [])],
      ...(record.year !== undefined ? { year: record.year } : {}),
      genres: [...(record.genres ?? [])],
      actorNames,
      directors,
      ...(rating !== undefined && Number.isFinite(rating) ? { rating } : {}),
      ...(source ? { source } : {}),
      ...(record.poster?.url ? { posterUrl: record.poster.url } : {}),
      versions,
    }
    film.defaultVersion = pickDefaultFilmVersion(versions)
    films.push(film)
  }

  return {
    sourceId: String(sourceId),
    entries: indexedEntries,
    films,
    ...(Object.keys(folderParents).length ? { folderParents } : {}),
  }
}

/** 在已加载的本机快照上做内存过滤，避免每次输入重扫 IndexedDB。 */
export function queryLocalEntries(
  entries: readonly LocalSearchEntry[],
  query: LocalSearchEntryQuery,
): LocalSearchEntry[] {
  const keyword = query.nameContains?.trim().toLowerCase() ?? ''
  const kinds = query.kinds ? new Set(query.kinds) : undefined
  const pathPrefix = query.pathPrefix?.replace(/\\/g, '/').replace(/\/+$/, '')
  const result: LocalSearchEntry[] = []
  for (const entry of entries) {
    if (kinds && !kinds.has(entry.kind))
      continue
    if (query.parentNativeId !== undefined && entry.parentId !== query.parentNativeId)
      continue
    if (keyword && !entry.name.toLowerCase().includes(keyword))
      continue
    if (pathPrefix) {
      const path = entry.path?.replace(/\\/g, '/')
      if (!path || (path !== pathPrefix && !path.startsWith(`${pathPrefix}/`)))
        continue
    }
    result.push(entry)
    if (query.limit !== undefined && result.length >= query.limit)
      break
  }
  return result
}
