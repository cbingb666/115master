import type { IndexedEntry } from '@115master/file-index'
import type { AuditRow, MediaRecordRow, MediaVersionGroup, MediaVersionItem } from '@115master/media-library'
import type { RecentItem } from '@/pages/recent/model'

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
  aliases: string[]
  year?: number
  mediaType: MediaRecordRow['mediaType']
  categoryLabel: string
  rating?: number
  ratingSource?: string
  genres: string[]
  recordTags: string[]
  plot?: string
  posterUrl?: string
  backdropUrl?: string
  directors: string[]
  actors: Array<{ name: string, role?: string }>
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
}

export interface LibraryFolderSummary {
  cid: string
  videoCount: number
  matchedCount: number
  pendingCount: number
  filmKeys: string[]
}

const CATEGORY_LABELS: Record<MediaRecordRow['mediaType'], string> = {
  movie: '电影',
  tv: '剧集',
  anime: '动画',
  jav: '番号',
}

const CATEGORY_ORDER: MediaRecordRow['mediaType'][] = ['movie', 'tv', 'anime', 'jav']

const GENRE_ORDER = ['科幻', '悬疑', '剧情', '冒险', '动作', '喜剧', '爱情', '犯罪', '动画', '奇幻', '战争', '历史', '音乐', '家庭', '纪录片', '恐怖', '惊悚']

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

export function stripExtension(name: string): string {
  return name.replace(/\.[^./\\]+$/, '')
}

export function fileExtension(name: string): string {
  const match = /\.([^./\\]+)$/.exec(name)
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

export function ratingSourceLabel(record: MediaRecordRow | undefined, primaryRating: number | undefined): string | undefined {
  if (!record)
    return undefined
  const matched = primaryRating !== undefined
    ? record.ratings.find(rating => rating.score === primaryRating)
    : record.ratings[0]
  return matched?.source || record.sources[0]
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
    ...(entry?.modifiedAtMs !== undefined ? { modifiedAtMs: entry.modifiedAtMs } : {}),
  }
}

function normalizeComparable(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\-_.:：·•/\\()（）【】[\]'"《》<>]+/g, '')
}

function recentBaseName(name: string): string {
  return normalizeComparable(stripExtension(name))
}

function filmMatchesRecentTitle(film: LibraryFilm, recentName: string): boolean {
  const normalizedTitle = normalizeComparable(film.title)
  if (normalizedTitle.length < 2)
    return false
  const normalizedRecent = recentBaseName(recentName)
  if (normalizedRecent.startsWith(normalizedTitle))
    return true
  for (const version of film.versions) {
    const base = recentBaseName(version.fileName)
    if (base.startsWith(normalizedTitle) && normalizedRecent.startsWith(base))
      return true
  }
  return false
}

function directRecentVersion(film: LibraryFilm, recent: RecentItem): LibraryVersion | undefined {
  return film.versions.find((version) => {
    if (recent.fid && version.fid === recent.fid)
      return true
    if (recent.pickCode && version.pickCode && version.pickCode === recent.pickCode)
      return true
    return recentBaseName(version.fileName) === recentBaseName(recent.name)
  })
}

function resolveProgress(film: LibraryFilm, recentItems: readonly RecentItem[]): LibraryPlaybackProgress | undefined {
  let best: { progress: LibraryPlaybackProgress, score: number } | undefined
  for (const recent of recentItems) {
    if (recent.blocked || !recent.seconds || !recent.duration)
      continue
    if (recent.done || recent.seconds >= recent.duration)
      continue
    const direct = directRecentVersion(film, recent)
    if (!direct && !filmMatchesRecentTitle(film, recent.name))
      continue
    const percent = progressPercent(recent.seconds, recent.duration)
    if (percent === undefined)
      continue
    const version = direct ?? film.defaultVersion
    const progress: LibraryPlaybackProgress = {
      percent,
      seconds: recent.seconds,
      duration: recent.duration,
      ...(recent.watchedAt !== undefined ? { watchedAt: recent.watchedAt } : {}),
      recent,
      ...(version ? { version } : {}),
    }
    const score = recent.watchedAt ?? 0
    if (!best || score > best.score || (score === best.score && percent > best.progress.percent))
      best = { progress, score }
  }
  return best?.progress
}

function collectFilmLabelIds(
  film: LibraryFilm,
  recentItems: readonly RecentItem[],
  labelsByFid: Readonly<Record<string, readonly LibraryFileLabel[]>>,
): string[] {
  const ids = new Set<string>()
  for (const version of film.versions) {
    for (const label of labelsByFid[version.fid] ?? [])
      ids.add(label.id)
    for (const recent of recentItems) {
      if (recent.fid === version.fid || (recent.pickCode && recent.pickCode === version.pickCode))
        recent.tags.forEach(tag => ids.add(tag))
    }
  }
  return [...ids]
}

export function buildLibraryFilms(input: {
  groups: readonly MediaVersionGroup[]
  entries: readonly IndexedEntry[]
  recent: readonly RecentItem[]
  labelsByFid?: Readonly<Record<string, readonly LibraryFileLabel[]>>
}): LibraryFilm[] {
  const entriesByUid = new Map(input.entries.map(entry => [String(entry.uid), entry]))
  const labelsByFid = input.labelsByFid ?? {}
  const films: LibraryFilm[] = []

  for (const group of input.groups) {
    const versions = group.versions.map(version => toLibraryVersion(version, entriesByUid.get(version.fileUid as string)))
    if (!versions.length)
      continue
    const record = group.record
    const primaryVersion = versions.find(version => version.presence === 'present') ?? versions[0]!
    const title = record?.title?.trim() || stripExtension(primaryVersion.fileName)
    const mediaType = record?.mediaType ?? 'movie'
    const primaryRating = typeof record?.primaryRating === 'number' && Number.isFinite(record.primaryRating)
      ? record.primaryRating
      : undefined
    const addedAtMs = Math.max(
      record?.updatedAtMs ?? 0,
      record?.scrapedAtMs ?? 0,
      ...versions.map(version => version.modifiedAtMs ?? 0),
    )
    const film: LibraryFilm = {
      mediaKey: group.mediaKey,
      ...(record ? { record } : {}),
      title,
      ...(record?.originalTitle ? { originalTitle: record.originalTitle } : {}),
      aliases: record?.aliases ?? [],
      ...(record?.year !== undefined ? { year: record.year } : {}),
      mediaType,
      categoryLabel: CATEGORY_LABELS[mediaType],
      ...(primaryRating !== undefined ? { rating: primaryRating } : {}),
      ...(ratingSourceLabel(record, primaryRating) ? { ratingSource: ratingSourceLabel(record, primaryRating) } : {}),
      genres: record?.genres ?? [],
      recordTags: record?.tags ?? [],
      ...(record?.plot ? { plot: record.plot } : {}),
      ...(record?.poster?.url ? { posterUrl: record.poster.url } : {}),
      ...(record?.backdrop?.url ? { backdropUrl: record.backdrop.url } : {}),
      directors: record?.directors?.map(person => person.name).filter(Boolean) ?? [],
      actors: record?.actors?.map(actor => ({ name: actor.name, ...(actor.role ? { role: actor.role } : {}) }))
        ?? record?.actorNames?.map(name => ({ name })) ?? [],
      versions,
      defaultVersion: primaryVersion,
      labelIds: [],
      addedAtMs,
      ...(record?.durationSec ? { durationSec: record.durationSec } : {}),
    }
    const progress = resolveProgress(film, input.recent)
    if (progress)
      film.progress = progress
    film.labelIds = collectFilmLabelIds(film, input.recent, labelsByFid)
    films.push(film)
  }

  return sortLibraryFilms(films, 'added')
}

export function sortLibraryFilms(films: readonly LibraryFilm[], sort: LibrarySort): LibraryFilm[] {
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
      const byTitle = a.title.localeCompare(b.title, 'zh-CN', { numeric: true })
      if (byTitle)
        return byTitle
    }
    else {
      if (b.addedAtMs !== a.addedAtMs)
        return b.addedAtMs - a.addedAtMs
    }
    return a.title.localeCompare(b.title, 'zh-CN', { numeric: true }) || a.mediaKey.localeCompare(b.mediaKey)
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
  const counts = new Map<string, number>()
  for (const film of films)
    counts.set(film.mediaType, (counts.get(film.mediaType) ?? 0) + 1)
  return [
    { value: 'all', label: '全部', count: films.length },
    ...CATEGORY_ORDER.map(type => ({
      value: type,
      label: CATEGORY_LABELS[type],
      count: counts.get(type) ?? 0,
    })),
  ]
}

export function genreOptions(films: readonly LibraryFilm[]): Array<{ value: string, label: string, count: number }> {
  const counts = new Map<string, number>()
  for (const film of films) {
    for (const genre of film.genres)
      counts.set(genre, (counts.get(genre) ?? 0) + 1)
  }
  const extras = [...counts.keys()]
    .filter(genre => !GENRE_ORDER.includes(genre))
    .sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a.localeCompare(b, 'zh-CN'))
  return [
    { value: 'all', label: '全部', count: films.length },
    ...[...GENRE_ORDER, ...extras].map(genre => ({
      value: genre,
      label: genre,
      count: counts.get(genre) ?? 0,
    })),
  ]
}

export function tagOptions(films: readonly LibraryFilm[], tagsById: Readonly<Record<string, LibraryFileLabel>>): Array<{ value: string, label: string, count: number }> {
  const counts = new Map<string, number>()
  for (const film of films) {
    for (const id of new Set(film.labelIds))
      counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  const sorted = [...counts.entries()].sort((a, b) => {
    const labelA = tagsById[a[0]]?.name ?? a[0]
    const labelB = tagsById[b[0]]?.name ?? b[0]
    return b[1] - a[1] || labelA.localeCompare(labelB, 'zh-CN')
  })
  return [
    { value: 'all', label: '全部', count: films.length },
    ...sorted.map(([id, count]) => ({ value: id, label: tagsById[id]?.name ?? `标签 ${id}`, count })),
  ]
}

export function matchesLibraryFilters(film: LibraryFilm, filters: LibraryFilterState, tagsById: Readonly<Record<string, LibraryFileLabel>> = {}): boolean {
  if (filters.category !== 'all' && film.mediaType !== filters.category)
    return false
  if (filters.genre !== 'all' && !film.genres.includes(filters.genre))
    return false
  if (filters.tag !== 'all' && !film.labelIds.includes(filters.tag))
    return false
  const query = normalizeComparable(filters.query)
  if (!query)
    return true
  const haystack: string[] = [
    film.title,
    film.originalTitle ?? '',
    ...film.aliases,
    ...film.genres,
    ...film.recordTags,
    ...film.directors,
    ...film.actors.map(actor => actor.name),
    ...film.versions.map(version => version.fileName),
    ...film.labelIds.map(id => tagsById[id]?.name ?? ''),
  ]
  return haystack.some(value => normalizeComparable(value).includes(query))
}

export function filterLibraryFilms(
  films: readonly LibraryFilm[],
  filters: LibraryFilterState,
  sort: LibrarySort,
  tagsById: Readonly<Record<string, LibraryFileLabel>> = {},
): LibraryFilm[] {
  return sortLibraryFilms(films.filter(film => matchesLibraryFilters(film, filters, tagsById)), sort)
}

export function hasActiveLibraryFilter(filters: LibraryFilterState): boolean {
  return Boolean(filters.query.trim()) || filters.category !== 'all' || filters.genre !== 'all' || filters.tag !== 'all'
}

export function heroCandidates(films: readonly LibraryFilm[], limit = 3): LibraryFilm[] {
  return [...films]
    .sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1) || a.title.localeCompare(b.title, 'zh-CN'))
    .slice(0, limit)
}

export function highRatedFilms(films: readonly LibraryFilm[], threshold = 8): LibraryFilm[] {
  return films
    .filter(film => (film.rating ?? 0) >= threshold)
    .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || a.title.localeCompare(b.title, 'zh-CN'))
}

export function continueWatchingFilms(films: readonly LibraryFilm[]): LibraryFilm[] {
  return films
    .filter(film => film.progress)
    .sort((a, b) => (b.progress?.percent ?? 0) - (a.progress?.percent ?? 0))
}

export function relatedFilms(target: LibraryFilm, films: readonly LibraryFilm[], limit = 8): LibraryFilm[] {
  const targetPeople = new Set([...target.directors, ...target.actors.map(actor => actor.name)])
  return films
    .filter(film => film.mediaKey !== target.mediaKey)
    .map((film) => {
      let score = 0
      for (const genre of film.genres) {
        if (target.genres.includes(genre))
          score += 3
      }
      for (const name of [...film.directors, ...film.actors.map(actor => actor.name)]) {
        if (targetPeople.has(name))
          score += 2
      }
      return { film, score }
    })
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || (b.film.rating ?? -1) - (a.film.rating ?? -1))
    .slice(0, limit)
    .map(item => item.film)
}

export function buildFolderSummaries(films: readonly LibraryFilm[], audits: readonly AuditRow[]): LibraryFolderSummary[] {
  const filmByFileUid = new Map<string, string>()
  for (const film of films) {
    for (const version of film.versions)
      filmByFileUid.set(version.fileUid, film.mediaKey)
  }
  const folders = new Map<string, { videoCount: number, matchedCount: number, pendingCount: number, filmKeys: Set<string> }>()
  for (const row of audits) {
    const cid = row.parentNativeId || '0'
    let folder = folders.get(cid)
    if (!folder) {
      folder = { videoCount: 0, matchedCount: 0, pendingCount: 0, filmKeys: new Set() }
      folders.set(cid, folder)
    }
    folder.videoCount += 1
    const filmKey = filmByFileUid.get(row.fileUid as string) ?? (row.status === 'matched' ? row.mediaKey : undefined)
    if (row.status === 'matched') {
      folder.matchedCount += 1
      if (filmKey)
        folder.filmKeys.add(filmKey)
    }
    else {
      folder.pendingCount += 1
    }
  }
  return [...folders.entries()]
    .map(([cid, folder]) => ({
      cid,
      videoCount: folder.videoCount,
      matchedCount: folder.matchedCount,
      pendingCount: folder.pendingCount,
      filmKeys: [...folder.filmKeys],
    }))
    .sort((a, b) => b.videoCount - a.videoCount || b.matchedCount - a.matchedCount || a.cid.localeCompare(b.cid))
}

export function versionSpec(version: LibraryVersion): string {
  const parts = [version.formatLabel]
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
  return Math.max(1, Math.round(remaining / 60))
}
