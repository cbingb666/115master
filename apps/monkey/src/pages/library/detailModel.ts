import type { LibraryFilm, LibraryVersion } from './model'
import type { RecentItem } from '@/pages/recent/model'
import { filmCode, filmDisplayTitle, isPlayableVersion } from './model'
import { libraryReleaseDate, profileValues } from './profileFilters'

export type DetailPlayback
  = { status: 'unavailable' }
    | { status: 'unwatched' | 'finished', startTime: 0 }
    | { status: 'resume', startTime: number, recordIndex: number, percent?: number, remaining?: number }

function positive(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

export function detailPlayback(version: LibraryVersion | undefined, recent: readonly RecentItem[]): DetailPlayback {
  if (!version || !isPlayableVersion(version))
    return { status: 'unavailable' }

  if (version.contentChangedWarning)
    return { status: 'unwatched', startTime: 0 }

  const recordIndex = recent.findIndex((item) => {
    if (item.blocked || (item.fid && item.fid !== version.fid) || (item.pickCode && item.pickCode !== version.pickCode))
      return false
    return item.pickCode === version.pickCode || item.fid === version.fid
  })
  const record = recent[recordIndex]
  if (record?.done)
    return { status: 'finished', startTime: 0 }

  const seconds = record?.seconds
  const duration = positive(version.durationSec) ? version.durationSec : record?.duration
  if (!positive(seconds) || seconds < 1)
    return { status: 'unwatched', startTime: 0 }
  if (!positive(duration))
    return { status: 'resume', startTime: seconds, recordIndex }
  if (seconds >= duration) {
    return seconds === duration || (positive(record?.duration) && record.duration === duration)
      ? { status: 'finished', startTime: 0 }
      : { status: 'unwatched', startTime: 0 }
  }
  return {
    status: 'resume',
    startTime: seconds,
    recordIndex,
    percent: 100 * seconds / duration,
    remaining: Math.max(1, Math.round((duration - seconds) / 60)),
  }
}

const RESOLUTIONS = new Set(['4K', '1080P', '720P'])
const DYNAMIC_RANGES = new Set(['HDR', 'DV'])
const SUBTITLE_MARKER = /中文字幕|中字|双语字幕|内[封嵌]字幕|(?<![a-z\d])(?:chs|cht|subbed)(?![a-z\d])/i

export function versionQuality(version: LibraryVersion): string[] {
  if (version.contentChangedWarning)
    return []

  const resolution = version.qualityTags.filter(tag => RESOLUTIONS.has(tag))
  const range = version.qualityTags.filter(tag => DYNAMIC_RANGES.has(tag))
  const sdr = /(?<![a-z\d])sdr(?![a-z\d])/i.test(version.fileName)
  return [
    ...(resolution.length === 1 ? resolution : []),
    ...(sdr ? (range.length ? [] : ['SDR']) : range.map(tag => tag === 'DV' ? '杜比视界' : tag)),
    ...(SUBTITLE_MARKER.test(version.fileName) ? ['有字幕'] : []),
  ]
}

type SeriesMember
  = { status: 'current' | 'missing', key: string, title: string }
    | { status: 'in-library', key: string, title: string, film: LibraryFilm }

export function detailSeries(film: LibraryFilm, films: readonly LibraryFilm[], indexReady: boolean) {
  const record = film.record
  if (!record)
    return

  const collection = record.collection
  const title = collection?.name ?? record.seriesName
  if (!title)
    return
  const catalogue = collection?.members ?? (collection && films.find(item => item.record?.collection?.id === collection.id
    && item.record.collection.members)?.record?.collection?.members)
  const byTmdb = new Map(films.filter(item => item.mediaType === 'movie' && item.record?.ids?.tmdb)
    .map(item => [item.record!.ids.tmdb!, item]))
  const members = new Map<string, SeriesMember>()

  function addFilm(item: LibraryFilm) {
    const current = item.mediaKey === film.mediaKey
    const key = item.record?.ids?.tmdb ?? item.mediaKey
    members.set(key, current
      ? { status: 'current', key, title: item.title }
      : item.versions.some(version => version.presence === 'present')
        ? { status: 'in-library', key, title: item.title, film: item }
        : { status: 'missing', key, title: item.title })
  }

  for (const member of catalogue ?? []) {
    const item = member.tmdbId === record.ids?.tmdb ? film : byTmdb.get(member.tmdbId)
    if (item)
      addFilm(item)
    else if (indexReady)
      members.set(member.tmdbId, { status: 'missing', key: member.tmdbId, title: member.title })
  }
  addFilm(film)
  for (const item of films) {
    const other = item.record
    if (!other || members.has(other.ids?.tmdb ?? item.mediaKey) || item.mediaType !== film.mediaType || item.mediaKey === film.mediaKey)
      continue
    if (collection && other.collection ? other.collection.id === collection.id : record.seriesKey && other.seriesKey === record.seriesKey)
      addFilm(item)
  }

  const entries = [...members.values()]
  const localFilms = entries.flatMap((member) => {
    if (member.status === 'in-library')
      return [member.film]
    if (member.status === 'current' && film.versions.some(version => version.presence === 'present'))
      return [film]
    return []
  })
  const missing = entries.length - localFilms.length
  const inventory = `已入库 ${localFilms.length} 部${missing ? ` · 缺 ${missing} 部` : ''}`
  return { title, members: entries, localFilms, inventory }
}

function detailTextKey(value: string) {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
}

function uniqueDetailValues(values: readonly string[], exclude: readonly string[] = []) {
  const seen = new Set(exclude.map(detailTextKey))
  return values.filter((value) => {
    const key = detailTextKey(value)
    if (!key || seen.has(key))
      return false
    seen.add(key)
    return true
  })
}

export function filmTitleAndCode(film: Pick<LibraryFilm, 'title' | 'code'>) {
  const title = filmDisplayTitle(film).trim()
  const code = film.code && detailTextKey(title) !== detailTextKey(film.code) ? film.code : undefined
  return { title, code }
}

export function detailTitles(film: Pick<LibraryFilm, 'title' | 'code' | 'originalTitle' | 'aliases' | 'mediaType'>) {
  const key = detailTextKey
  const { title, code } = filmTitleAndCode(film)
  const seenTitles = new Set([key(title), key(film.code ?? '')])
  const titles = [film.originalTitle, ...(film.mediaType === 'jav' ? film.aliases : [])].flatMap((value) => {
    const display = value && filmDisplayTitle({ title: value, code: film.code }).trim()
    if (!display || seenTitles.has(key(display)))
      return []
    seenTitles.add(key(display))
    return [display]
  })
  return { title, code, titles }
}

export function detailProfile(film: LibraryFilm) {
  const date = libraryReleaseDate(film.record?.releaseDate) ?? film.year
  const actors = new Map<string, string>()
  for (const { value, label } of profileValues(film, 'actor')) {
    if (!actors.has(value))
      actors.set(value, label)
  }
  const directors = [...new Set(profileValues(film, 'director').map(({ value }) => value))]
  const validCode = filmCode(film.code)
  const { title, code, titles: [originalTitle] } = detailTitles({ ...film, code: validCode, aliases: [] })
  const aliases = uniqueDetailValues(
    film.aliases.map(value => filmDisplayTitle({ title: value, code: validCode }).trim()),
    [title, originalTitle ?? '', validCode ?? ''],
  )
  const genres = uniqueDetailValues(film.genres)
  return {
    title,
    code,
    originalTitle,
    date,
    actors: [...actors],
    directors: uniqueDetailValues(directors),
    studio: film.record?.studio?.trim(),
    publisher: film.record?.publisher?.trim(),
    series: film.record?.seriesName?.trim(),
    genres,
    aliases,
    tags: uniqueDetailValues(film.recordTags.map(tag => tag.trim()), genres),
  }
}

export function detailEpisode(version: LibraryVersion | undefined): string {
  const season = version?.season
  const episode = version?.episode
  return [
    season === undefined ? '' : `S${String(season).padStart(2, '0')}`,
    episode === undefined ? '' : `E${String(episode).padStart(2, '0')}`,
  ].join('')
}
