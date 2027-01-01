import type { IndexedEntry } from '@115master/file-index'
import type { MediaRecordRating, MediaRecordRow, MediaVersionGroup, MediaVersionItem } from '@115master/media-library'
import type { GfriendsAliasIndex } from '@115master/movie-source/actress'
import type { LibraryRefinements } from './profileFilters'
import type { RecentItem } from '@/pages/recent/model'
import { getAvNumber } from '@115master/movie-code'
import { indexActorProfiles } from './actorProfiles'
import { libraryReleaseDate, matchesRefinements } from './profileFilters'

export interface LibraryFileLabel {
  id: string
  name: string
  color: string
}

export type LibrarySort = 'added' | 'rating' | 'year' | 'title'

export interface LibrarySortOption {
  value: LibrarySort
  label: string
}

export const LIBRARY_SORT_OPTIONS: readonly LibrarySortOption[] = [
  { value: 'added', label: '最近加入' },
  { value: 'rating', label: '评分最高' },
  { value: 'year', label: '年份最新' },
  { value: 'title', label: '标题' },
]

export interface LibraryVersion {
  fileUid: string
  fid: string
  sourceId: string
  fileName: string
  extension: string
  formatLabel: string
  sizeBytes: number
  parentNativeId: string
  pickCode?: string
  sha1?: string
  durationSec?: number
  vdi?: number
  qualityTags: string[]
  presence: MediaVersionItem['presence']
  season?: number
  episode?: number
  edition?: string
  partIndex?: number
  matchedSource?: string
  contentChangedWarning?: boolean
  starred?: boolean
  modifiedAtMs?: number
}

export interface LibraryPlaybackProgress {
  percent: number
  seconds: number
  duration: number
  watchedAt?: number
  recent: RecentItem
  version?: LibraryVersion
}

export interface LibraryFilm {
  mediaKey: string
  record?: MediaRecordRow
  title: string
  originalTitle?: string
  code?: string
  aliases: string[]
  year?: number
  mediaType: MediaRecordRow['mediaType']
  categoryLabel: string
  rating?: number
  ratingSource?: string
  ratingVotes?: number
  genres: string[]
  recordTags: string[]
  plot?: string
  posterUrl?: string
  backdropUrl?: string
  directors: string[]
  actors: Array<{ name: string, role?: string, url?: string, profileUrl?: string }>
  actorAliases?: string[]
  versions: LibraryVersion[]
  defaultVersion?: LibraryVersion
  progress?: LibraryPlaybackProgress
  labelIds: string[]
  addedAtMs: number
  durationSec?: number
}

export interface LibraryFilterState {
  query: string
  category: string
  genre: string
  tag: string
  refinements?: LibraryRefinements
}

export const LIBRARY_CATEGORY_LABELS: Record<MediaRecordRow['mediaType'], string> = {
  movie: '电影',
  tv: '剧集',
  anime: '动画',
  jav: '番号',
}

const CATEGORY_ORDER: MediaRecordRow['mediaType'][] = ['movie', 'tv', 'anime', 'jav']

const QUICK_GENRE_ORDER = ['科幻', '冒险', '剧情', '动作', '悬疑', '喜剧', '爱情', '奇幻', '犯罪', '惊悚', '音乐', '历史', '战争']
const GENRE_ORDER = ['科幻', '悬疑', '剧情', '冒险', '动作', '喜剧', '爱情', '犯罪', '动画', '奇幻', '战争', '历史', '音乐', '家庭', '纪录片', '恐怖', '惊悚']

const EXTENSION_RE = /\.[^./\\]+$/
const FILE_EXTENSION_RE = /\.([^./\\]+)$/
const COMPARABLE_SEPARATORS = /[\s\-_.:：·•/\\()（）【】[\]'"《》<>]+/g
const collator = new Intl.Collator('zh-CN', {
  numeric: true,
})
const plainCollator = new Intl.Collator('zh-CN')

interface IndexedRecent {
  recent: RecentItem
  percent: number
  score: number
  nameIdentity?: PlaybackNameIdentity
  fid?: string
  pickCode?: string
}

interface RecentProgressIndex {
  valid: IndexedRecent[]
  byFid: Map<string, number[]>
  byPickCode: Map<string, number[]>
  byLooseName: Map<string, number[]>
}

interface ProgressMatch {
  version: LibraryVersion
  matchScore: number
}

interface RecentTagEntry {
  index: number
  tags: readonly string[]
}

interface RecentTagIndex {
  byFid: Map<string, RecentTagEntry[]>
  byPickCode: Map<string, RecentTagEntry[]>
}

interface RelatedIndex {
  byGenre: Map<string, LibraryFilm[]>
  byPerson: Map<string, LibraryFilm[]>
  order: Map<LibraryFilm, number>
}

const filmSearchTextCache = new WeakMap<LibraryFilm, string>()
const sortCache = new WeakMap<readonly LibraryFilm[], Map<LibrarySort, LibraryFilm[]>>()
const heroCache = new WeakMap<readonly LibraryFilm[], Map<number, LibraryFilm[]>>()
const highRatedCache = new WeakMap<readonly LibraryFilm[], Map<number, LibraryFilm[]>>()
const continueWatchingCache = new WeakMap<readonly LibraryFilm[], LibraryFilm[]>()
const categoryOptionCache = new WeakMap<readonly LibraryFilm[], ReturnType<typeof categoryOptions>>()
const genreOptionCache = new WeakMap<readonly LibraryFilm[], ReturnType<typeof genreOptions>>()
const tagOptionCache = new WeakMap<readonly LibraryFilm[], WeakMap<object, ReturnType<typeof tagOptions>>>()
const relatedIndexCache = new WeakMap<readonly LibraryFilm[], RelatedIndex>()

function compareText(a: string, b: string): number {
  return collator.compare(a, b)
}

function comparePlainText(a: string, b: string): number {
  return plainCollator.compare(a, b)
}

function rawExt(entry: IndexedEntry | undefined): Record<string, unknown> {
  if (!entry || !entry.ext || typeof entry.ext !== 'object')
    return {}
  return entry.ext as Record<string, unknown>
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

const TITLE_CODE_SEPARATOR_RE = /^[\s·:：\-_—–./\\|－＿．／＼｜]+/

export function filmCode(value: unknown): string | undefined {
  if (typeof value !== 'string')
    return undefined
  const code = value.trim().toUpperCase()
  return code && getAvNumber(code) === code ? code : undefined
}

export function filmDisplayTitle(film: Pick<LibraryFilm, 'title' | 'code'>): string {
  if (!film.code)
    return film.title
  const title = film.title.trimStart()
  const code = film.code.normalize('NFKC').toUpperCase()
  if (title.slice(0, code.length).normalize('NFKC').toUpperCase() !== code)
    return film.title
  const rest = title.slice(code.length)
  if (/^[A-Z0-9]/i.test(rest.normalize('NFKC')))
    return film.title
  return rest.replace(TITLE_CODE_SEPARATOR_RE, '') || film.title
}

export function stripExtension(name: string): string {
  return name.replace(EXTENSION_RE, '')
}

export function fileExtension(name: string): string {
  const match = FILE_EXTENSION_RE.exec(name)
  return match?.[1]?.toLowerCase() ?? ''
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0)
    return '0 B'
  if (bytes >= 1024 ** 3)
    return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2)
    return `${(bytes / 1024 ** 2).toFixed(bytes >= 100 * 1024 ** 2 ? 0 : 1)} MB`
  if (bytes >= 1024)
    return `${Math.round(bytes / 1024)} KB`
  return `${Math.round(bytes)} B`
}

export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0)
    seconds = 0
  const total = Math.floor(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (value: number) => String(value).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

export function formatRating(value: number | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(1) : '--'
}

export function needsDurationReview(record?: number, playback?: number): boolean {
  if (!record || !playback || !Number.isFinite(record) || !Number.isFinite(playback) || record <= 0 || playback <= 0)
    return false
  const difference = Math.abs(record - playback)
  return difference >= 600 && difference > Math.max(record, playback) * 0.2
}

export function formatRuntime(seconds: number | undefined): string | undefined {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0)
    return undefined
  const minutes = Math.max(1, Math.round(seconds / 60))
  if (minutes < 60)
    return `${minutes} 分钟`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `${hours} 小时 ${rest} 分钟` : `${hours} 小时`
}

export function progressPercent(seconds: number | undefined, duration: number | undefined): number | undefined {
  if (!seconds || !duration || !Number.isFinite(seconds) || !Number.isFinite(duration) || duration <= 0)
    return undefined
  const percent = Math.round(Math.min(1, Math.max(0, seconds / duration)) * 100)
  if (percent <= 0 || percent >= 100)
    return undefined
  return percent
}

function matchesStoredRating({ score, max }: MediaRecordRating, primaryRating: number): boolean {
  if (!Number.isFinite(score) || !Number.isFinite(max) || max <= 0 || score < 0 || score > max)
    return false
  const primaryTenths = Math.round(primaryRating * 10)
  if (Math.round(score * 100 / max) === primaryTenths)
    return true

  /** 旧库分别舍入原始评分和十分制结果。只有两者的舍入区间重叠，才可能来自同一评分。 */
  const scoreTenths = Math.round(score * 10)
  return scoreTenths / 10 === score
    && Math.abs(scoreTenths * 10 - primaryTenths * max) < (10 + max) / 2
}

export function ratingSourceLabel(record: MediaRecordRow | undefined, primaryRating: number | undefined): string | undefined {
  if (!record || primaryRating === undefined)
    return undefined
  if (record.primaryRatingSource)
    return record.primaryRatingSource
  const sources = new Set(record.ratings.filter(rating => matchesStoredRating(rating, primaryRating)).map(rating => rating.source.trim()))
  const source = sources.size === 1 ? sources.values().next().value : undefined
  return source && !/^(?:nfo|unknown)$/i.test(source) ? source : undefined
}

export function toLibraryVersion(version: MediaVersionItem, entry?: IndexedEntry): LibraryVersion {
  const ext = rawExt(entry)
  const separator = version.fileUid.indexOf('::')
  const fid = separator >= 0 ? version.fileUid.slice(separator + 2) : version.fileUid
  const sourceId = separator >= 0 ? version.fileUid.slice(0, separator) : ''
  const extension = fileExtension(version.fileName)
  return {
    fileUid: version.fileUid,
    fid,
    sourceId,
    fileName: version.fileName,
    extension,
    formatLabel: (extension || 'file').toUpperCase(),
    sizeBytes: version.sizeBytes,
    parentNativeId: entry?.parentNativeId ?? '0',
    ...(nonEmpty(ext.pickCode) ? { pickCode: nonEmpty(ext.pickCode) } : {}),
    ...(entry?.contentHash?.algo === 'sha1' ? { sha1: entry.contentHash.value } : {}),
    ...(finiteNumber(ext.durationSec) !== undefined ? { durationSec: finiteNumber(ext.durationSec) } : {}),
    ...(finiteNumber(ext.vdi) !== undefined ? { vdi: finiteNumber(ext.vdi) } : {}),
    qualityTags: [...version.qualityTags],
    presence: version.presence,
    ...(version.season !== undefined ? { season: version.season } : {}),
    ...(version.episode !== undefined ? { episode: version.episode } : {}),
    ...(version.edition ? { edition: version.edition } : {}),
    ...(version.partIndex !== undefined ? { partIndex: version.partIndex } : {}),
    ...(version.matchedSource ? { matchedSource: version.matchedSource } : {}),
    ...(version.contentChangedWarning ? { contentChangedWarning: true } : {}),
    ...(typeof ext.starred === 'boolean' ? { starred: ext.starred } : {}),
    ...(entry?.modifiedAtMs !== undefined ? { modifiedAtMs: entry.modifiedAtMs } : {}),
  }
}

export function normalizeComparable(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(COMPARABLE_SEPARATORS, '')
}

const VIDEO_EXTENSION_RE = /\.(?:mp4|mkv|mov|avi|wmv|webm|m4v|mpeg|mpg|ts|m2ts|mts|flv|rm|rmvb|3gp|3g2|asf|vob|ogv|divx|f4v|mxf|m2v)$/i

function recentBaseName(name: string): string {
  return normalizeComparable(name.replace(VIDEO_EXTENSION_RE, ''))
}

const NAME_TOKEN_SEPARATOR_RE = /[\s\-_.:：·•/\\()（）【】[\]'"《》<>]+/
const QUALITY_TOKEN_RE = /^(?:4k|8k|2160p|1440p|1080p|720p|576p|480p|360p|uhd|hdr|hdr10\+?|dv|dovi|dolbyvision|bluray|bdrip|brrip|webrip|webdl|hdrip|dvdrip|remux|h265|h264|hevc|x265|x264|av1|10bit|8bit|12bit|60fps|120fps|hq|hd|sd)$/i
const YEAR_TOKEN_RE = /^(?:19|20)\d{2}$/
const EPISODE_TOKEN_RE = /^(?:s(\d{1,2})e(\d{1,3})|(?:e|ep)(\d{1,3})|第(\d{1,3})集)$/
const SEASON_TOKEN_RE = /^(?:s|season|第)(\d{1,2})季?$/

interface PlaybackNameIdentity {
  core: string
  year?: number
  season?: number
  episode?: number
}

function playbackNameIdentity(name: string): PlaybackNameIdentity {
  const tokens = name.replace(VIDEO_EXTENSION_RE, '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/第\s*(\d{1,3})\s*[集话話期]/g, ' 第$1集 ')
    .replace(/第\s*(\d{1,2})\s*季/g, ' 第$1季 ')
    .replace(/\bs[ ._-]*(\d{1,2})[ ._-]*e[ ._-]*(\d{1,3})\b/g, ' s$1e$2 ')
    .replace(/\b(season|ep|e)\s+(\d{1,3})\b/g, ' $1$2 ')
    .replace(/\b(web)[ ._-]+(dl|rip)\b/g, '$1$2')
    .replace(/\b(blu|dolby)[ ._-]+(ray|vision)\b/g, '$1$2')
    .split(NAME_TOKEN_SEPARATOR_RE)
    .filter(Boolean)

  const identity: PlaybackNameIdentity = { core: '' }
  let end = tokens.length
  while (end > 1) {
    const token = tokens[end - 1]!
    if (QUALITY_TOKEN_RE.test(token)) {
      end -= 1
      continue
    }
    const episode = EPISODE_TOKEN_RE.exec(token)
    const season = SEASON_TOKEN_RE.exec(token)
    if (episode && identity.episode === undefined && !(episode[1] && identity.season !== undefined)) {
      identity.episode = Number(episode[2] ?? episode[3] ?? episode[4])
      if (episode[1])
        identity.season = Number(episode[1])
    }
    else if (season && identity.season === undefined) {
      identity.season = Number(season[1])
    }
    else if (YEAR_TOKEN_RE.test(token) && identity.year === undefined) {
      identity.year = Number(token)
    }
    else {
      break
    }
    end -= 1
  }
  identity.core = tokens.slice(0, end).join('\u0001')
  return identity
}

function conflicts(a: string | number | undefined, b: string | number | undefined): boolean {
  return a !== undefined && b !== undefined && a !== b
}

function getFilmSearchText(film: LibraryFilm): string {
  const cached = filmSearchTextCache.get(film)
  if (cached !== undefined)
    return cached
  const haystack: string[] = []
  const add = (value: string | undefined) => {
    if (!value)
      return
    const normalized = normalizeComparable(value)
    if (normalized)
      haystack.push(normalized)
  }
  add(film.title)
  add(film.originalTitle)
  add(film.code)
  add(film.record?.studio)
  add(film.record?.publisher)
  add(film.record?.libreDmm?.productId)
  add(film.record?.seriesName)
  add(libraryReleaseDate(film.record?.releaseDate))
  add(film.year?.toString())
  for (const value of film.aliases)
    add(value)
  for (const value of film.genres)
    add(value)
  for (const value of film.recordTags)
    add(value)
  for (const value of film.directors)
    add(value)
  for (const actor of film.actors)
    add(actor.name)
  for (const name of film.actorAliases ?? [])
    add(name)
  for (const version of film.versions)
    add(version.fileName)
  /** 搜索词已按空白拆分，换行能阻止单个词跨字段命中。 */
  const text = haystack.join('\n')
  filmSearchTextCache.set(film, text)
  return text
}

function addMapList<T>(map: Map<string, T[]>, key: string | undefined, value: T): void {
  if (!key)
    return
  const list = map.get(key)
  if (list)
    list.push(value)
  else
    map.set(key, [value])
}

function buildRecentProgressIndex(recentItems: readonly RecentItem[]): RecentProgressIndex {
  const valid: IndexedRecent[] = []
  const byFid = new Map<string, number[]>()
  const byPickCode = new Map<string, number[]>()
  const byLooseName = new Map<string, number[]>()
  for (const recent of recentItems) {
    if (recent.blocked || !recent.seconds || !recent.duration || recent.done || recent.seconds >= recent.duration)
      continue
    const percent = progressPercent(recent.seconds, recent.duration)
    if (percent === undefined)
      continue
    const entry: IndexedRecent = {
      recent,
      percent,
      score: recent.watchedAt ?? 0,
      ...(!recent.fid && !recent.pickCode ? { nameIdentity: playbackNameIdentity(recent.name) } : {}),
      ...(recent.fid ? { fid: recent.fid } : {}),
      ...(recent.pickCode ? { pickCode: recent.pickCode } : {}),
    }
    const validIndex = valid.length
    valid.push(entry)
    addMapList(byFid, entry.fid, validIndex)
    addMapList(byPickCode, entry.pickCode, validIndex)
    addMapList(byLooseName, entry.nameIdentity?.core, validIndex)
  }
  return { valid, byFid, byPickCode, byLooseName }
}

function buildRecentTagIndex(recentItems: readonly RecentItem[]): RecentTagIndex {
  const byFid = new Map<string, RecentTagEntry[]>()
  const byPickCode = new Map<string, RecentTagEntry[]>()
  for (let index = 0; index < recentItems.length; index += 1) {
    const recent = recentItems[index]!
    const tags = recent.tags ?? []
    if (!tags.length)
      continue
    const entry = { index, tags }
    addMapList(byFid, recent.fid, entry)
    addMapList(byPickCode, recent.pickCode, entry)
  }
  return { byFid, byPickCode }
}

function pushVersionTagIds(ids: Set<string>, version: LibraryVersion, index: RecentTagIndex): void {
  const fidEntries = index.byFid.get(version.fid)
  const pickEntries = version.pickCode ? index.byPickCode.get(version.pickCode) : undefined
  if (!fidEntries?.length && !pickEntries?.length)
    return
  if (!fidEntries?.length) {
    for (const entry of pickEntries!)
      entry.tags.forEach(tag => ids.add(tag))
    return
  }
  if (!pickEntries?.length) {
    for (const entry of fidEntries)
      entry.tags.forEach(tag => ids.add(tag))
    return
  }
  let fidIndex = 0
  let pickIndex = 0
  while (fidIndex < fidEntries.length || pickIndex < pickEntries.length) {
    const fidEntry = fidEntries[fidIndex]
    const pickEntry = pickEntries[pickIndex]
    if (fidEntry && (!pickEntry || fidEntry.index <= pickEntry.index)) {
      fidEntry.tags.forEach(tag => ids.add(tag))
      fidIndex += 1
      if (pickEntry && fidEntry.index === pickEntry.index)
        pickIndex += 1
    }
    else {
      pickEntry!.tags.forEach(tag => ids.add(tag))
      pickIndex += 1
    }
  }
}

function collectFilmLabelIds(
  film: LibraryFilm,
  recentTags: RecentTagIndex,
  labelsByFid: Readonly<Record<string, readonly LibraryFileLabel[]>>,
): string[] {
  const ids = new Set<string>()
  for (const version of film.versions) {
    const labels = labelsByFid[version.fid]
    if (labels) {
      for (const label of labels)
        ids.add(label.id)
    }
    else {
      pushVersionTagIds(ids, version, recentTags)
    }
  }
  return [...ids]
}

function collectFilmProgressMatches(
  film: LibraryFilm,
  index: RecentProgressIndex,
  add: (validIndex: number, match: ProgressMatch) => void,
) {
  if (!index.valid.length)
    return
  for (const version of film.versions) {
    const identity = index.byLooseName.size ? playbackNameIdentity(version.fileName) : undefined
    const candidates = new Set([
      ...index.byFid.get(version.fid) ?? [],
      ...(version.pickCode ? index.byPickCode.get(version.pickCode) ?? [] : []),
      ...(identity ? index.byLooseName.get(identity.core) ?? [] : []),
    ])
    for (const validIndex of candidates) {
      const entry = index.valid[validIndex]!
      if (conflicts(entry.fid, version.fid) || conflicts(entry.pickCode, version.pickCode))
        continue
      if (entry.fid === version.fid || (entry.pickCode && entry.pickCode === version.pickCode)) {
        add(validIndex, { version, matchScore: 3 })
        continue
      }
      const recent = entry.nameIdentity
      if (!recent || !identity?.core || recent.core !== identity.core)
        continue
      if ((recent.year !== undefined && recent.year !== (identity.year ?? film.year))
        || (recent.season !== undefined && recent.season !== (identity.season ?? version.season))
        || recent.episode !== (identity.episode ?? version.episode)) {
        continue
      }
      const matchScore = recentBaseName(entry.recent.name) === recentBaseName(version.fileName) ? 2 : 1
      add(validIndex, { version, matchScore })
    }
  }
}

function buildProgressFromMatches(
  index: RecentProgressIndex,
  matches: ReadonlyMap<number, ProgressMatch>,
): LibraryPlaybackProgress | undefined {
  let best: { progress: LibraryPlaybackProgress, score: number } | undefined
  for (const validIndex of [...matches.keys()].sort((a, b) => a - b)) {
    const entry = index.valid[validIndex]!
    const match = matches.get(validIndex)!
    const progress: LibraryPlaybackProgress = {
      percent: entry.percent,
      seconds: entry.recent.seconds!,
      duration: entry.recent.duration!,
      ...(entry.recent.watchedAt !== undefined ? { watchedAt: entry.recent.watchedAt } : {}),
      recent: entry.recent,
      version: match.version,
    }
    const playable = isPlayableVersion(match.version) && resolveStartTime(progress, match.version) !== undefined
    const previousPlayable = isPlayableVersion(best?.progress.version)
      && resolveStartTime(best?.progress, best?.progress.version) !== undefined
    if (!best || (playable && !previousPlayable) || (playable === previousPlayable
      && (entry.score > best.score || (entry.score === best.score && entry.percent > best.progress.percent)))) {
      best = { progress, score: entry.score }
    }
  }
  return best?.progress
}

function sameStringList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index])
}

function sameActors(a: LibraryFilm['actors'], b: LibraryFilm['actors']): boolean {
  return a.length === b.length && a.every((actor, index) => (
    actor.profileUrl === b[index]?.profileUrl && actor.name === b[index]?.name && actor.role === b[index]?.role && actor.url === b[index]?.url
  ))
}

function sameVersion(a: LibraryVersion, b: LibraryVersion): boolean {
  return a.fileUid === b.fileUid
    && a.fid === b.fid
    && a.sourceId === b.sourceId
    && a.fileName === b.fileName
    && a.extension === b.extension
    && a.formatLabel === b.formatLabel
    && a.sizeBytes === b.sizeBytes
    && a.parentNativeId === b.parentNativeId
    && a.pickCode === b.pickCode
    && a.sha1 === b.sha1
    && a.durationSec === b.durationSec
    && a.vdi === b.vdi
    && sameStringList(a.qualityTags, b.qualityTags)
    && a.presence === b.presence
    && a.season === b.season
    && a.episode === b.episode
    && a.edition === b.edition
    && a.partIndex === b.partIndex
    && a.matchedSource === b.matchedSource
    && a.contentChangedWarning === b.contentChangedWarning
    && a.starred === b.starred
    && a.modifiedAtMs === b.modifiedAtMs
}

function sameProgress(a: LibraryPlaybackProgress | undefined, b: LibraryPlaybackProgress | undefined): boolean {
  if (a === b)
    return true
  if (!a || !b)
    return false
  return a.percent === b.percent
    && a.seconds === b.seconds
    && a.duration === b.duration
    && a.watchedAt === b.watchedAt
    && a.version?.fileUid === b.version?.fileUid
}

function sameCollection(a: MediaRecordRow['collection'], b: MediaRecordRow['collection']): boolean {
  return a?.id === b?.id && a?.name === b?.name
    && a?.members?.length === b?.members?.length
    && (a?.members?.every((member, index) => (
      member.tmdbId === b?.members?.[index]?.tmdbId && member.title === b.members[index]?.title
    )) ?? true)
}

function sameArtwork(a: MediaRecordRow['poster'], b: MediaRecordRow['poster']): boolean {
  return a?.url === b?.url && a?.source === b?.source && a?.referer === b?.referer
}

function sameJavRecord(a: MediaRecordRow | undefined, b: MediaRecordRow | undefined): boolean {
  return a?.ids?.javCode === b?.ids?.javCode
    && a?.scrapedAtMs === b?.scrapedAtMs
    && a?.updatedAtMs === b?.updatedAtMs
    && a?.studio === b?.studio
    && a?.actors?.length === b?.actors?.length
    && (a?.actors ?? []).every((actor, index) => actor.url === b?.actors?.[index]?.url)
    && sameArtwork(a?.poster, b?.poster)
    && sameArtwork(a?.backdrop, b?.backdrop)
}

function sameFieldSources(a: MediaRecordRow['fieldSources'], b: MediaRecordRow['fieldSources']) {
  if (a === b)
    return true
  return !!a && !!b && a.length === b.length && a.every((entry, index) => {
    const other = b[index]
    return entry.id === other?.id && entry.detailUrl === other.detailUrl && sameStringList(entry.fields, other.fields)
  })
}

function sameFilmContent(a: LibraryFilm, b: LibraryFilm): boolean {
  return a.mediaKey === b.mediaKey
    && a.record?.ids?.tmdb === b.record?.ids?.tmdb
    && a.record?.studio === b.record?.studio
    && a.record?.publisher === b.record?.publisher
    && a.record?.libreDmm?.productId === b.record?.libreDmm?.productId
    && a.record?.releaseDate === b.record?.releaseDate
    && a.record?.seriesKey === b.record?.seriesKey
    && a.record?.seriesName === b.record?.seriesName
    && a.record?.totalEpisodes === b.record?.totalEpisodes
    && a.record?.detailUrl === b.record?.detailUrl
    && sameStringList(a.record?.sources ?? [], b.record?.sources ?? [])
    && sameFieldSources(a.record?.fieldSources, b.record?.fieldSources)
    && sameCollection(a.record?.collection, b.record?.collection)
    && a.title === b.title
    && a.originalTitle === b.originalTitle
    && a.code === b.code
    && sameStringList(a.aliases, b.aliases)
    && a.year === b.year
    && a.mediaType === b.mediaType
    && (a.mediaType !== 'jav' || sameJavRecord(a.record, b.record))
    && a.categoryLabel === b.categoryLabel
    && a.rating === b.rating
    && a.ratingVotes === b.ratingVotes
    && a.ratingSource === b.ratingSource
    && sameStringList(a.genres, b.genres)
    && sameStringList(a.recordTags, b.recordTags)
    && a.plot === b.plot
    && a.posterUrl === b.posterUrl
    && a.backdropUrl === b.backdropUrl
    && sameStringList(a.directors, b.directors)
    && sameActors(a.actors, b.actors)
    && sameStringList(a.actorAliases ?? [], b.actorAliases ?? [])
    && a.versions.length === b.versions.length
    && a.versions.every((version, index) => sameVersion(version, b.versions[index]!))
    && a.defaultVersion?.fileUid === b.defaultVersion?.fileUid
    && sameProgress(a.progress, b.progress)
    && sameStringList(a.labelIds, b.labelIds)
    && a.addedAtMs === b.addedAtMs
    && a.durationSec === b.durationSec
}

type FilmRank = Pick<LibraryFilm, 'mediaKey' | 'title' | 'addedAtMs' | 'rating' | 'year'>

export function filmRank(group: MediaVersionGroup, versions: readonly { fileName: string, modifiedAtMs?: number, presence: string }[]) {
  const record = group.record
  const primary = versions.find(version => version.presence === 'present') ?? versions[0]!
  const title = record?.title?.trim() || stripExtension(primary.fileName)
  const rating = record?.primaryRating
  let addedAtMs = Math.max(record?.updatedAtMs ?? 0, record?.scrapedAtMs ?? 0)
  for (const version of versions) {
    if (version.modifiedAtMs !== undefined && version.modifiedAtMs > addedAtMs)
      addedAtMs = version.modifiedAtMs
  }
  return {
    mediaKey: group.mediaKey,
    title,
    addedAtMs,
    ...(typeof rating === 'number' && Number.isFinite(rating) ? { rating } : {}),
  }
}

export function buildLibraryFilms(input: {
  groups: readonly MediaVersionGroup[]
  entries: readonly IndexedEntry[]
  recent: readonly RecentItem[]
  labelsByFid?: Readonly<Record<string, readonly LibraryFileLabel[]>>
  portraitAliases?: GfriendsAliasIndex
  previous?: readonly LibraryFilm[]
}): LibraryFilm[] {
  const entriesByUid = new Map(input.entries.map(entry => [String(entry.uid), entry]))
  const labelsByFid = input.labelsByFid ?? {}
  const previousByKey = input.previous?.length
    ? new Map(input.previous.map(film => [film.mediaKey, film]))
    : undefined
  const progressIndex = buildRecentProgressIndex(input.recent)
  const recentTags = buildRecentTagIndex(input.recent)
  const films: LibraryFilm[] = []
  const assignments = new Map<number, { filmIndex: number, match: ProgressMatch, ambiguous: boolean }>()

  for (const group of input.groups) {
    const versions = group.versions.map(version => toLibraryVersion(version, entriesByUid.get(version.fileUid as string)))
    if (!versions.length)
      continue
    const record = group.record
    const primaryVersion = versions.find(version => version.presence === 'present') ?? versions[0]!
    const { title, rating: primaryRating, addedAtMs } = filmRank(group, versions)
    const code = filmCode(record?.ids?.javCode)
    const mediaType = record?.mediaType ?? 'movie'
    const ratingSource = ratingSourceLabel(record, primaryRating)
    const matchingRatings = record?.ratings.filter(item => item.source === ratingSource && primaryRating !== undefined && matchesStoredRating(item, primaryRating))
    const ratingVotes = mediaType === 'jav' && matchingRatings?.length === 1 ? matchingRatings[0]?.votes : undefined
    const directors = record?.directors?.map(person => person.name).filter(Boolean) ?? []
    const actors: LibraryFilm['actors'] = record?.actors?.length
      ? record.actors.map(actor => ({ name: actor.name, ...(actor.role ? { role: actor.role } : {}), ...(actor.url ? { url: actor.url } : {}) }))
      : record?.actorNames?.map(name => ({ name })) ?? []
    const film: LibraryFilm = {
      mediaKey: group.mediaKey,
      ...(record ? { record } : {}),
      title,
      ...(record?.originalTitle ? { originalTitle: record.originalTitle } : {}),
      ...(code ? { code } : {}),
      aliases: record?.aliases ?? [],
      ...(record?.year !== undefined ? { year: record.year } : {}),
      mediaType,
      categoryLabel: LIBRARY_CATEGORY_LABELS[mediaType],
      ...(primaryRating !== undefined ? { rating: primaryRating } : {}),
      ...(ratingSource ? { ratingSource } : {}),
      ...(ratingVotes !== undefined ? { ratingVotes } : {}),
      genres: record?.genres ?? [],
      recordTags: record?.tags ?? [],
      ...(record?.plot ? { plot: record.plot } : {}),
      ...(record?.poster?.url ? { posterUrl: record.poster.url } : {}),
      ...(record?.backdrop?.url ? { backdropUrl: record.backdrop.url } : {}),
      directors,
      actors,
      versions,
      defaultVersion: primaryVersion,
      labelIds: [],
      addedAtMs,
      ...(record?.durationSec ? { durationSec: record.durationSec } : {}),
    }
    film.labelIds = collectFilmLabelIds(film, recentTags, labelsByFid)
    const filmIndex = films.length
    films.push(film)
    collectFilmProgressMatches(film, progressIndex, (validIndex, match) => {
      const existing = assignments.get(validIndex)
      if (!existing || match.matchScore > existing.match.matchScore) {
        assignments.set(validIndex, { filmIndex, match, ambiguous: false })
      }
      else if (match.matchScore === existing.match.matchScore
        && (existing.filmIndex !== filmIndex || existing.match.version.fileUid !== match.version.fileUid)) {
        existing.ambiguous = true
      }
    })
  }

  const assignedByFilm = new Map<number, Map<number, ProgressMatch>>()
  for (const [validIndex, assignment] of assignments) {
    if (assignment.ambiguous)
      continue
    let matches = assignedByFilm.get(assignment.filmIndex)
    if (!matches) {
      matches = new Map()
      assignedByFilm.set(assignment.filmIndex, matches)
    }
    matches.set(validIndex, assignment.match)
  }

  indexActorProfiles(films, input.portraitAliases)
  return sortLibraryFilms(films.map((film, filmIndex) => {
    const progress = buildProgressFromMatches(progressIndex, assignedByFilm.get(filmIndex) ?? new Map())
    if (progress)
      film.progress = progress
    const previous = previousByKey?.get(film.mediaKey)
    return previous && sameFilmContent(previous, film) ? previous : film
  }), 'added')
}

export function sortLibraryFilms(films: readonly LibraryFilm[], sort: LibrarySort): LibraryFilm[] {
  const cachedBySort = sortCache.get(films)
  if (cachedBySort) {
    const cached = cachedBySort.get(sort)
    if (cached)
      return cached
  }
  const result = sortFilmRanks(films, sort)
  let bySort = cachedBySort
  if (!bySort) {
    bySort = new Map()
    sortCache.set(films, bySort)
  }
  bySort.set(sort, result)
  return result
}

export function sortFilmRanks<T extends FilmRank>(films: readonly T[], sort: LibrarySort): T[] {
  const titleRanks = new Map<string, number>()
  const titles = [...new Set(films.map(film => film.title))].sort(compareText)
  for (let index = 0; index < titles.length; index += 1)
    titleRanks.set(titles[index]!, index)
  const getTitleRank = (film: FilmRank) => titleRanks.get(film.title) ?? -1
  const result = [...films]
  result.sort((a, b) => {
    if (sort === 'rating') {
      if ((b.rating ?? -1) !== (a.rating ?? -1))
        return (b.rating ?? -1) - (a.rating ?? -1)
    }
    else if (sort === 'year') {
      if ((b.year ?? 0) !== (a.year ?? 0))
        return (b.year ?? 0) - (a.year ?? 0)
    }
    else if (sort === 'title') {
      const byTitle = getTitleRank(a) - getTitleRank(b)
      if (byTitle)
        return byTitle
    }
    else {
      if (b.addedAtMs !== a.addedAtMs)
        return b.addedAtMs - a.addedAtMs
    }
    return getTitleRank(a) - getTitleRank(b) || collator.compare(a.mediaKey, b.mediaKey)
  })
  return result
}

export function nextLibrarySort(sort: LibrarySort): LibrarySort {
  const index = LIBRARY_SORT_OPTIONS.findIndex(option => option.value === sort)
  return LIBRARY_SORT_OPTIONS[(index + 1) % LIBRARY_SORT_OPTIONS.length]!.value
}

export function librarySortLabel(sort: LibrarySort): string {
  return LIBRARY_SORT_OPTIONS.find(option => option.value === sort)?.label ?? '最近加入'
}

export function categoryOptions(films: readonly LibraryFilm[]): Array<{ value: string, label: string, count: number }> {
  const cached = categoryOptionCache.get(films)
  if (cached)
    return cached
  const counts = new Map<string, number>()
  for (const film of films)
    counts.set(film.mediaType, (counts.get(film.mediaType) ?? 0) + 1)
  const options = [
    { value: 'all', label: '全部', count: films.length },
    ...CATEGORY_ORDER.map(type => ({
      value: type,
      label: LIBRARY_CATEGORY_LABELS[type],
      count: counts.get(type) ?? 0,
    })),
  ]
  categoryOptionCache.set(films, options)
  return options
}

export function orderedGenres(available: Set<string>) {
  return new Set([...QUICK_GENRE_ORDER.filter(genre => available.has(genre)), ...available])
}

/** 题材之间可以直接切换，候选范围只受其他条件限制。 */
export function availableGenres(films: readonly LibraryFilm[], tag = 'all', refinements?: LibraryRefinements) {
  const filters = { category: 'all', query: '', tag, genre: 'all', refinements: refinements && { ...refinements, genres: undefined } }
  const genres = new Set<string>()
  for (const film of films) {
    if (!matchesFilmFields(film, filters))
      continue
    for (const genre of film.genres)
      genres.add(genre)
  }
  return genres
}

export function genreOptions(films: readonly LibraryFilm[]): Array<{ value: string, label: string, count: number }> {
  const cached = genreOptionCache.get(films)
  if (cached)
    return cached
  const counts = new Map<string, number>()
  for (const film of films) {
    for (const genre of new Set(film.genres))
      counts.set(genre, (counts.get(genre) ?? 0) + 1)
  }
  const extras = [...counts.keys()]
    .filter(genre => !GENRE_ORDER.includes(genre))
    .sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || comparePlainText(a, b))
  const options = [
    { value: 'all', label: '全部', count: films.length },
    ...[...GENRE_ORDER.filter(genre => counts.has(genre)), ...extras].map(genre => ({
      value: genre,
      label: genre,
      count: counts.get(genre) ?? 0,
    })),
  ]
  genreOptionCache.set(films, options)
  return options
}

export function tagOptions(films: readonly LibraryFilm[], tagsById: Readonly<Record<string, LibraryFileLabel>>): Array<{ value: string, label: string, count: number }> {
  let byTags = tagOptionCache.get(films)
  if (!byTags) {
    byTags = new WeakMap()
    tagOptionCache.set(films, byTags)
  }
  const cached = byTags.get(tagsById)
  if (cached)
    return cached
  const counts = new Map<string, number>()
  for (const film of films) {
    for (const id of new Set(film.labelIds))
      counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  const sorted = [...counts.entries()].sort((a, b) => {
    const labelA = tagsById[a[0]]?.name ?? a[0]
    const labelB = tagsById[b[0]]?.name ?? b[0]
    return b[1] - a[1] || comparePlainText(labelA, labelB)
  })
  const options = [
    { value: 'all', label: '全部', count: films.length },
    ...sorted.map(([id, count]) => ({ value: id, label: tagsById[id]?.name ?? `标签 ${id}`, count })),
  ]
  byTags.set(tagsById, options)
  return options
}

function buildNormalizedTagNames(tagsById: Readonly<Record<string, LibraryFileLabel>>): Map<string, string> {
  const map = new Map<string, string>()
  for (const [id, label] of Object.entries(tagsById))
    map.set(id, normalizeComparable(label?.name ?? ''))
  return map
}

function matchesFilmQuery(
  film: LibraryFilm,
  query: string,
  tagsById: Readonly<Record<string, LibraryFileLabel>>,
  normalizedTagNames?: ReadonlyMap<string, string>,
): boolean {
  if (getFilmSearchText(film).includes(query))
    return true
  for (const id of film.labelIds) {
    const labelName = normalizedTagNames?.get(id) ?? normalizeComparable(tagsById[id]?.name ?? '')
    if (labelName.includes(query))
      return true
  }
  return false
}

function matchesFilmFields(film: LibraryFilm, filters: LibraryFilterState): boolean {
  return (filters.category === 'all' || film.mediaType === filters.category)
    && (filters.genre === 'all' || film.genres.includes(filters.genre))
    && (filters.tag === 'all' || film.labelIds.includes(filters.tag))
    && matchesRefinements(film, filters.refinements)
}

export function searchTerms(query: string): string[] {
  return query.normalize('NFKC').replace(/\p{Pd}/gu, '-').split(/\s+/).map(normalizeComparable).filter(Boolean)
}

export function matchesLibraryFilters(film: LibraryFilm, filters: LibraryFilterState, tagsById: Readonly<Record<string, LibraryFileLabel>> = {}): boolean {
  return matchesFilmFields(film, filters)
    && searchTerms(filters.query).every(term => matchesFilmQuery(film, term, tagsById))
}

export function filterLibraryFilms(
  films: readonly LibraryFilm[],
  filters: LibraryFilterState,
  sort: LibrarySort,
  tagsById: Readonly<Record<string, LibraryFileLabel>> = {},
): LibraryFilm[] {
  const sorted = sortLibraryFilms(films, sort)
  if (!hasActiveLibraryFilter(filters))
    return sorted
  const terms = searchTerms(filters.query)
  const normalizedTagNames = terms.length ? buildNormalizedTagNames(tagsById) : undefined
  return sorted.filter(film => matchesFilmFields(film, filters)
    && terms.every(term => matchesFilmQuery(film, term, tagsById, normalizedTagNames)))
}

export function hasActiveLibraryFilter(filters: LibraryFilterState): boolean {
  return Boolean(filters.query.trim()) || filters.category !== 'all' || filters.genre !== 'all' || filters.tag !== 'all'
    || Boolean(filters.refinements && Object.values(filters.refinements).some(value => Array.isArray(value) && value.length))
}

export function compareFeatured(a: FilmRank, b: FilmRank) {
  return (b.rating ?? -1) - (a.rating ?? -1) || comparePlainText(a.title, b.title)
}

export function heroCandidates(films: readonly LibraryFilm[], limit = 3): LibraryFilm[] {
  let byLimit = heroCache.get(films)
  if (!byLimit) {
    byLimit = new Map()
    heroCache.set(films, byLimit)
  }
  const cached = byLimit.get(limit)
  if (cached)
    return cached
  const result = [...films]
    .sort(compareFeatured)
    .slice(0, limit)
  byLimit.set(limit, result)
  return result
}

export function highRatedFilms(films: readonly LibraryFilm[], threshold = 8): LibraryFilm[] {
  let byThreshold = highRatedCache.get(films)
  if (!byThreshold) {
    byThreshold = new Map()
    highRatedCache.set(films, byThreshold)
  }
  const cached = byThreshold.get(threshold)
  if (cached)
    return cached
  const result = films
    .filter(film => (film.rating ?? 0) >= threshold)
    .sort(compareFeatured)
  byThreshold.set(threshold, result)
  return result
}

export function continueWatchingFilms(films: readonly LibraryFilm[]): LibraryFilm[] {
  const cached = continueWatchingCache.get(films)
  if (cached)
    return cached
  const result = films
    .filter(film => film.progress && resolveLibraryPlayback(film)?.progress)
    .sort((a, b) => (
      (b.progress?.watchedAt ?? Number.NEGATIVE_INFINITY) - (a.progress?.watchedAt ?? Number.NEGATIVE_INFINITY)
      || (b.progress?.percent ?? 0) - (a.progress?.percent ?? 0)
    ))
  continueWatchingCache.set(films, result)
  return result
}

function getRelatedIndex(films: readonly LibraryFilm[]): RelatedIndex {
  const cached = relatedIndexCache.get(films)
  if (cached)
    return cached
  const byGenre = new Map<string, LibraryFilm[]>()
  const byPerson = new Map<string, LibraryFilm[]>()
  const order = new Map<LibraryFilm, number>()
  for (let index = 0; index < films.length; index += 1) {
    const film = films[index]!
    order.set(film, index)
    for (const genre of new Set(film.genres))
      addMapList(byGenre, genre, film)
    const people = new Set([...film.directors, ...film.actors.map(actor => actor.name)])
    for (const name of people)
      addMapList(byPerson, name, film)
  }
  const index = { byGenre, byPerson, order }
  relatedIndexCache.set(films, index)
  return index
}

export function relatedFilms(target: LibraryFilm, films: readonly LibraryFilm[], limit = 8): LibraryFilm[] {
  const index = getRelatedIndex(films)
  const targetGenres = new Set(target.genres)
  const targetPeople = new Set([...target.directors, ...target.actors.map(actor => actor.name)])
  const candidates = new Set<LibraryFilm>()
  for (const genre of targetGenres) {
    for (const film of index.byGenre.get(genre) ?? [])
      candidates.add(film)
  }
  for (const name of targetPeople) {
    for (const film of index.byPerson.get(name) ?? [])
      candidates.add(film)
  }
  candidates.delete(target)
  return [...candidates]
    .filter(film => film.mediaKey !== target.mediaKey)
    .map((film) => {
      let score = 0
      for (const genre of film.genres) {
        if (targetGenres.has(genre))
          score += 3
      }
      for (const name of [...film.directors, ...film.actors.map(actor => actor.name)]) {
        if (targetPeople.has(name))
          score += 2
      }
      return { film, score }
    })
    .filter(item => item.score > 0)
    .sort((a, b) => (
      b.score - a.score
      || (b.film.rating ?? -1) - (a.film.rating ?? -1)
      || (index.order.get(a.film) ?? 0) - (index.order.get(b.film) ?? 0)
    ))
    .slice(0, limit)
    .map(item => item.film)
}

export function isPlayableVersion(version: LibraryVersion | undefined): boolean {
  return Boolean(version && version.presence === 'present' && version.pickCode)
}

export function isLocatableVersion(version: LibraryVersion | undefined): boolean {
  return isPlayableVersion(version)
}

export function playbackProgressForVersion(
  film: LibraryFilm,
  version: LibraryVersion | undefined,
): LibraryPlaybackProgress | undefined {
  if (!film.progress || !isPlayableVersion(version))
    return undefined
  if (film.progress.version?.fileUid === version!.fileUid && resolveStartTime(film.progress, version) !== undefined)
    return film.progress
}

export interface LibraryPlaybackTarget {
  version: LibraryVersion
  progress?: LibraryPlaybackProgress
  startTime?: number
}

export function resolveLibraryPlayback(film: LibraryFilm, useProgress = true): LibraryPlaybackTarget | undefined {
  const progressVersion = useProgress ? film.progress?.version : undefined
  const version = isPlayableVersion(progressVersion)
    ? progressVersion
    : [film.defaultVersion, ...film.versions].find(isPlayableVersion)
  if (!version)
    return undefined
  const progress = useProgress ? playbackProgressForVersion(film, version) : undefined
  return {
    version,
    ...(progress ? { progress } : {}),
    ...(progress ? { startTime: resolveStartTime(progress, version) } : {}),
  }
}

export function resolveLibraryLocateVersion(film: LibraryFilm, useProgress = true): LibraryVersion | undefined {
  const progressVersion = useProgress ? film.progress?.version : undefined
  if (isLocatableVersion(progressVersion))
    return progressVersion
  return [film.defaultVersion, ...film.versions].find(isLocatableVersion)
}

export function versionSpec(version: LibraryVersion, includeFormat = true): string {
  const parts = includeFormat && version.formatLabel ? [version.formatLabel] : []
  if (version.sizeBytes > 0)
    parts.push(formatFileSize(version.sizeBytes))
  const runtime = formatRuntime(version.durationSec)
  if (runtime)
    parts.push(runtime)
  return parts.join(' · ')
}

export function resolveStartTime(progress: LibraryPlaybackProgress | undefined, version?: LibraryVersion): number | undefined {
  if (!progress || progress.seconds <= 0)
    return undefined
  const duration = version?.durationSec
  if (duration && duration > 0 && progress.seconds >= duration)
    return undefined
  return progress.seconds
}

export function remainingMinutes(film: LibraryFilm): number | undefined {
  if (!film.progress)
    return undefined
  const duration = film.progress.duration || film.durationSec
  if (!duration || !Number.isFinite(duration) || duration <= 0)
    return undefined
  const remaining = Math.max(0, duration - film.progress.seconds)
  return Math.max(1, Math.ceil(remaining / 60))
}
