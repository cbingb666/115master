import type { ParsedMediaIdentity } from '@115master/movie-code'
import type { MovieSourceEntry, MovieSourceField, MovieSourceResult, NfoMovie } from '@115master/movie-source'
import type {
  MediaBinding,
  MediaExternalIds,
  MediaKey,
  MediaRecordActor,
  MediaRecordArtwork,
  MediaRecordField,
  MediaRecordPerson,
  MediaRecordRating,
  MediaRecordRow,
  MediaRecordSource,
  MediaRecordStill,
  MediaRecordType,
} from './types.ts'
import { getPrimaryRating, movieFieldSource, movieSourceEntry } from '@115master/movie-source'
import { createMediaKey, MEDIA_LIBRARY_SCHEMA_VERSION } from './types.ts'

const EPHEMERAL_SIGNED_HOST_RE = /^qnmob\d*-sign\.doubanio\.com$/i
const EPHEMERAL_QUERY_PARAM_RE = /(?:^|&)(?:sig|sign|signature|token|expires?|auth_key|t)=/i

export interface MediaRecordBuildInput {
  fileUid: string
  fileName: string
  parsedIdentity: ParsedMediaIdentity
  dedupeQueryKey?: string
  durationSec?: number
}

/** 规范化查询字符串，用于同剧多集与同片多版本去重键 */
export function normalizeDedupeText(value: string | undefined): string {
  if (!value)
    return ''
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\-_.:：·•/\\()（）【】[\]'"《》<>]+/g, '')
    .trim()
}

/**
 * 为视频文件生成同剧多集 / 同片多版本去重查询键：
 * - 番号类：`jav:SSIS-001`
 * - 剧集类：`tv:{normalizedTitle}:{year}`，已解析季号时追加 `:s{season}`
 * - 动画类：`anime:{normalizedTitle}:{year}`，已解析季号时追加 `:s{season}`
 * - 电影类：`movie:{normalizedTitle}:{year}`
 * - 未识别：`undefined`
 */
export function buildDedupeQueryKey(identity: ParsedMediaIdentity): string | undefined {
  if (identity.category === 'unknown')
    return undefined
  if (identity.category === 'jav_code') {
    const code = identity.javCode?.trim().toUpperCase()
    return code ? `jav:${code}` : undefined
  }
  const episodic = identity.category === 'tv_episode' || identity.category === 'anime'
  const withSeason = (key: string) => episodic && identity.season !== undefined ? `${key}:s${identity.season}` : key
  if (identity.explicitIds?.douban)
    return withSeason(`id:douban:${identity.explicitIds.douban}`)
  if (identity.explicitIds?.imdb)
    return withSeason(`id:imdb:${identity.explicitIds.imdb.toLowerCase()}`)
  if (identity.explicitIds?.tmdb) {
    const kind = identity.category === 'tv_episode' ? 'tv' : 'movie'
    return withSeason(`id:tmdb:${kind}:${identity.explicitIds.tmdb}`)
  }
  const titleKey = normalizeDedupeText(identity.title || identity.altTitle)
  if (!titleKey)
    return undefined
  const prefix = identity.category === 'tv_episode'
    ? 'tv'
    : identity.category === 'anime'
      ? 'anime'
      : 'movie'
  return withSeason(`${prefix}:${titleKey}:${identity.year ?? ''}`)
}

/** 仅允许无时效签名的稳定图床 URL 落库（防止带过期签名的图片 URL 落盘失效） */
export function isPersistableImageUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl || !rawUrl.trim())
    return false
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')
      return false
    if (EPHEMERAL_SIGNED_HOST_RE.test(parsed.hostname))
      return false
    if (/\.doubanio\.com$/i.test(parsed.hostname) && parsed.search && EPHEMERAL_QUERY_PARAM_RE.test(parsed.search.slice(1)))
      return false
    return true
  }
  catch {
    return false
  }
}

export function extractExternalIds(movie: NfoMovie, identity?: ParsedMediaIdentity): MediaExternalIds {
  const ids: MediaExternalIds = {}
  for (const item of movie.uniqueIds ?? []) {
    const type = item.type.trim().toLowerCase()
    const value = item.value.trim()
    if (!value)
      continue
    if (type === 'douban' && !ids.douban)
      ids.douban = value
    else if (type === 'imdb' && !ids.imdb)
      ids.imdb = value
    else if ((type === 'tmdb' || type === 'themoviedb') && !ids.tmdb)
      ids.tmdb = value
    else if ((type === 'bangumi' || type === 'bgm') && !ids.bangumi)
      ids.bangumi = value
    else if ((type === 'jav' || type === 'javdb' || type === 'javbus' || type === 'num') && !ids.javCode)
      ids.javCode = value.toUpperCase()
    else if (type === 'stashdb' && !ids.stashdb)
      ids.stashdb = value
    else if ((type === 'theporndb' || type === 'tpdb') && !ids.theporndb)
      ids.theporndb = value
  }

  if (!ids.javCode && identity?.javCode)
    ids.javCode = identity.javCode.toUpperCase()
  if (!ids.douban && identity?.explicitIds?.douban)
    ids.douban = identity.explicitIds.douban
  if (!ids.imdb && identity?.explicitIds?.imdb)
    ids.imdb = identity.explicitIds.imdb
  if (!ids.tmdb && identity?.explicitIds?.tmdb)
    ids.tmdb = identity.explicitIds.tmdb

  return ids
}

export function resolveMediaRecordType(category: ParsedMediaIdentity['category'], movie: NfoMovie): MediaRecordType {
  if (category === 'jav_code')
    return 'jav'
  if (category === 'anime')
    return 'anime'
  if (category === 'tv_episode')
    return 'tv'
  if (movie.uniqueIds?.some(item => ['jav', 'javdb', 'javbus'].includes(item.type.toLowerCase())))
    return 'jav'
  return 'movie'
}

/**
 * 构建稳定可跨源聚合的 mediaKey：
 * 优先级：jav > douban > imdb > tmdb > bangumi > stashdb > theporndb > local:${fileUid}
 */
export function buildMediaKey(
  fileUid: string,
  mediaType: MediaRecordType,
  ids: MediaExternalIds,
): MediaKey {
  if (ids.javCode)
    return createMediaKey(`jav:${ids.javCode.toUpperCase()}`)
  if (ids.douban)
    return createMediaKey(`douban:${ids.douban}`)
  if (ids.imdb)
    return createMediaKey(`imdb:${ids.imdb.toLowerCase()}`)
  if (ids.tmdb)
    return createMediaKey(`tmdb:${mediaType === 'tv' ? 'tv' : 'movie'}:${ids.tmdb}`)
  if (ids.bangumi)
    return createMediaKey(`bgm:${ids.bangumi}`)
  if (ids.stashdb)
    return createMediaKey(`stashdb:${ids.stashdb}`)
  if (ids.theporndb)
    return createMediaKey(`tpdb:${ids.theporndb}`)
  return createMediaKey(`local:${fileUid}`)
}

function parseYear(movie: NfoMovie): { value: number, field: 'year' | 'premiered' } | undefined {
  if (movie.year) {
    const parsed = Number.parseInt(movie.year, 10)
    if (Number.isInteger(parsed) && parsed >= 1880 && parsed <= 2100)
      return { value: parsed, field: 'year' }
  }
  if (movie.premiered) {
    const match = /(\d{4})/.exec(movie.premiered)
    if (match) {
      const parsed = Number.parseInt(match[1]!, 10)
      if (parsed >= 1880 && parsed <= 2100)
        return { value: parsed, field: 'premiered' }
    }
  }
}

export function normalizeRatings(movie: NfoMovie, primarySource: string): Pick<MediaRecordRow, 'ratings' | 'primaryRating' | 'primaryRatingSource'> {
  const ratings: MediaRecordRating[] = []
  for (const item of movie.ratings ?? []) {
    if (!Number.isFinite(item.value) || item.value <= 0)
      continue
    const max = Number.isFinite(item.max) && item.max > 0 ? item.max : 10
    ratings.push({
      source: item.name || primarySource,
      score: item.value,
      max,
      ...(item.votes && item.votes > 0 ? { votes: item.votes } : {}),
      ...(item.libreDmm ? { libreDmm: item.libreDmm } : {}),
    })
  }
  const primary = getPrimaryRating(movie)
  if (!primary || primary.value <= 0)
    return { ratings }
  return {
    ratings,
    primaryRating: Math.round(primary.value * 100 / primary.max) / 10,
    primaryRatingSource: primary.name.trim(),
  }
}

function uniqueStrings(values: Array<string | undefined>): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of values) {
    const trimmed = item?.trim()
    if (!trimmed || seen.has(trimmed))
      continue
    seen.add(trimmed)
    result.push(trimmed)
  }
  return result
}

function toPersistableArtwork(
  image: { url?: string, referer?: string } | undefined,
  source: string,
): MediaRecordArtwork | undefined {
  if (!image?.url || !isPersistableImageUrl(image.url))
    return undefined
  return {
    url: image.url,
    ...(image.referer ? { referer: image.referer } : {}),
    source,
  }
}

function toRecordBuildInput(source: MediaBinding | MediaRecordBuildInput): MediaRecordBuildInput {
  if ('fileSnapshot' in source) {
    return {
      fileUid: source.fileUid,
      fileName: source.fileSnapshot.name,
      parsedIdentity: source.parsedIdentity,
      dedupeQueryKey: source.dedupeQueryKey,
      durationSec: source.derived?.stream?.info.durationSec,
    }
  }
  return source
}

export function groupFieldSources(owners: Map<MediaRecordField, MovieSourceEntry | undefined>): MediaRecordSource[] {
  const groups: MediaRecordSource[] = []
  for (const [field, owner] of owners) {
    const entry = movieSourceEntry(owner)
    if (!entry)
      continue
    let group = groups.find(item => item.id === entry.id && item.detailUrl === entry.detailUrl && item.snapshot === entry.snapshot && item.recordKey === entry.recordKey)
    if (!group) {
      group = { ...entry, fields: [] }
      groups.push(group)
    }
    group.fields.push(field)
  }
  return groups
}

export function recordFieldOwners(record?: MediaRecordRow) {
  const owners = new Map<MediaRecordField, MovieSourceEntry | undefined>()
  for (const entry of record?.fieldSources ?? []) {
    for (const field of entry.fields)
      owners.set(field, entry)
  }
  return owners
}

export function buildMediaRecordFromResult(
  source: MediaBinding | MediaRecordBuildInput,
  result: MovieSourceResult,
  nowMs: number,
  existing?: MediaRecordRow,
): MediaRecordRow {
  const file = toRecordBuildInput(source)
  const movie = result.movie
  const primarySource = result.provider.name || result.sources[0] || 'Unknown'
  const mediaType = resolveMediaRecordType(file.parsedIdentity.category, movie)
  const ids = { ...existing?.ids, ...extractExternalIds(movie, file.parsedIdentity) }
  const mediaKey = existing?.mediaKey ?? buildMediaKey(file.fileUid, mediaType, ids)

  const title = movie.title?.trim() || existing?.title || file.parsedIdentity.title || file.fileName
  const originalTitle = movie.originalTitle?.trim() || existing?.originalTitle
  const aliases = uniqueStrings([
    ...(existing?.aliases ?? []),
    file.parsedIdentity.title && file.parsedIdentity.title !== title ? file.parsedIdentity.title : undefined,
    file.parsedIdentity.altTitle && file.parsedIdentity.altTitle !== title && file.parsedIdentity.altTitle !== originalTitle
      ? file.parsedIdentity.altTitle
      : undefined,
  ])

  const scrapedYear = parseYear(movie)
  const year = scrapedYear?.value ?? existing?.year ?? file.parsedIdentity.year
  const releaseDate = movie.premiered?.trim() || existing?.releaseDate
  const { ratings, primaryRating, primaryRatingSource } = normalizeRatings(movie, primarySource)
  const incomingLibre = getPrimaryRating(movie)?.libreDmm
  const savedLibre = existing?.ratings.find(item => item.libreDmm)?.libreDmm
  const keepPrimary = primaryRating === undefined || (incomingLibre && existing?.primaryRating !== undefined
    && (existing.primaryRatingSource !== 'FANZA' || !savedLibre || savedLibre.productId !== incomingLibre.productId
      || savedLibre.workId !== incomingLibre.workId || savedLibre.fetchedAtMs > incomingLibre.fetchedAtMs))
  const mergedRatings = keepPrimary && existing?.ratings.length
    ? [...existing.ratings, ...ratings.filter(item => item.libreDmm && !existing.ratings.some(prior => prior.source === item.source))]
    : ratings.length ? ratings : existing?.ratings ?? []
  const mergedPrimaryRating = keepPrimary ? existing?.primaryRating : primaryRating
  const mergedPrimaryRatingSource = keepPrimary ? existing?.primaryRatingSource : primaryRatingSource

  const genres = uniqueStrings([
    ...(movie.genres ?? []).map(item => item.name),
    ...(existing?.genres ?? []),
  ])
  const tags = uniqueStrings([
    ...(movie.tags ?? []).map(item => item.name),
    ...(existing?.tags ?? []),
  ])
  const countries = uniqueStrings([
    ...(movie.countries ?? []),
    ...(existing?.countries ?? []),
  ])
  const directors: MediaRecordPerson[] = (movie.directors ?? []).length
    ? (movie.directors ?? []).map(item => ({
        name: item.name,
        ...(item.url ? { url: item.url } : {}),
      }))
    : (existing?.directors ?? [])

  const actors: MediaRecordActor[] = (movie.actors ?? []).length
    ? (movie.actors ?? []).map((actor, index) => ({
        name: actor.name,
        ...(actor.role ? { role: actor.role } : {}),
        ...(actor.thumb && isPersistableImageUrl(actor.thumb) ? { avatarUrl: actor.thumb } : {}),
        ...(actor.url ? { url: actor.url } : {}),
        order: actor.order ?? index,
        ...(actor.sex === 0 || actor.sex === 1 ? { sex: actor.sex } : {}),
      }))
    : (existing?.actors ?? [])
  const actorNames = uniqueStrings(actors.map(actor => actor.name))

  const from = (field: MovieSourceField) => movieFieldSource(result, field)
  const landscape = toPersistableArtwork(movie.art?.landscape, from('landscape')?.id ?? primarySource)
  const portrait = toPersistableArtwork(movie.art?.poster, from('poster')?.id ?? primarySource)
  /** 番号来源可能只返回横图。保留已有的独立海报，但不沿用旧横图的副本。 */
  const savedPoster = mediaType === 'jav' && existing?.poster?.url !== existing?.backdrop?.url
    ? existing?.poster
    : undefined
  const poster = portrait ?? savedPoster ?? landscape ?? existing?.poster
  const backdrop = landscape ?? existing?.backdrop
  const stills: MediaRecordStill[] = (movie.art?.fanart ?? [])
    .filter(item => isPersistableImageUrl(item.url))
    .slice(0, 12)
    .map(item => ({
      url: item.url,
      ...(item.preview && isPersistableImageUrl(item.preview) ? { previewUrl: item.preview } : {}),
      ...(item.referer ? { referer: item.referer } : {}),
      source: from('fanart')?.id ?? primarySource,
    }))

  const collection = movie.collection
    ? (!movie.collection.members && movie.collection.id === existing?.collection?.id
        ? { ...movie.collection, members: existing.collection.members }
        : movie.collection)
    : existing?.collection
  const seriesName = collection?.name || movie.sets?.[0]?.name?.trim() || existing?.seriesName
  const seriesKey = seriesName ? `series:${normalizeDedupeText(seriesName)}` : existing?.seriesKey
  const studio = movie.studios?.[0]?.name?.trim() || existing?.studio
  const publisher = result.extra?.publishers?.[0]?.name?.trim() || movie.studios?.[1]?.name?.trim() || existing?.publisher
  const durationSec = movie.runtime && movie.runtime > 0
    ? movie.runtime * 60
    : existing?.durationSec ?? file.durationSec
  const plot = movie.plot?.trim() || movie.outline?.trim() || existing?.plot
  const sources = uniqueStrings([...(existing?.sources ?? []), ...(result.sources ?? []), primarySource])
  const dedupeQueryKey = file.dedupeQueryKey ?? buildDedupeQueryKey(file.parsedIdentity) ?? existing?.dedupeQueryKey

  /** 仅在实际采用新值时覆盖旧来源，包括新值本身来源未知的情况。 */
  const owners = recordFieldOwners(existing)
  if (movie.title?.trim())
    owners.set('title', from('title'))
  if (movie.originalTitle?.trim())
    owners.set('originalTitle', from('originalTitle'))
  if (movie.plot?.trim() || movie.outline?.trim())
    owners.set('plot', from(movie.plot?.trim() ? 'plot' : 'outline'))
  if (movie.directors?.length)
    owners.set('directors', from('directors'))
  if (movie.actors?.length)
    owners.set('actors', from('actors'))
  if (!keepPrimary)
    owners.set('primaryRating', from('primaryRating'))
  if (portrait || (!savedPoster && landscape))
    owners.set('poster', from(portrait ? 'poster' : 'landscape'))
  if (landscape)
    owners.set('backdrop', from('landscape'))
  if (stills.length)
    owners.set('stills', from('fanart'))
  if (scrapedYear)
    owners.set('year', from(scrapedYear.field))
  if (movie.premiered?.trim())
    owners.set('releaseDate', from('premiered'))
  if (movie.runtime && movie.runtime > 0)
    owners.set('durationSec', from('runtime'))
  if (result.extra?.publishers?.[0]?.name?.trim())
    owners.set('publisher', from('publisher'))
  if (movie.studios?.[0]?.name?.trim())
    owners.set('studio', from('studios'))
  if (movie.collection?.name)
    owners.set('seriesName', from('collection'))
  else if (!collection?.name && movie.sets?.[0]?.name?.trim())
    owners.set('seriesName', from('sets'))
  if (extractExternalIds(movie).javCode)
    owners.set('javCode', from('javCode'))
  else if (ids.javCode !== existing?.ids.javCode)
    owners.delete('javCode')
  for (const field of ['genres', 'tags'] as const) {
    const incoming = new Set(movie[field]?.map(item => item.name.trim()))
    const prior = new Map(existing?.[field].map((value, index) => [value, owners.get(`${field}:${index}`)]))
    const values = field === 'genres' ? genres : tags
    values.forEach((value, index) => owners.set(`${field}:${index}`, incoming.has(value) ? from(field) : prior.get(value)))
  }
  const fieldSources = groupFieldSources(owners)

  return {
    mediaKey,
    mediaType,
    title,
    ...(originalTitle ? { originalTitle } : {}),
    aliases,
    ...(year !== undefined ? { year } : {}),
    ...(releaseDate ? { releaseDate } : {}),
    ...(existing?.totalSeasons !== undefined ? { totalSeasons: existing.totalSeasons } : {}),
    ...(existing?.totalEpisodes !== undefined ? { totalEpisodes: existing.totalEpisodes } : {}),
    ids,
    ...(seriesKey ? { seriesKey } : {}),
    ...(seriesName ? { seriesName } : {}),
    ...(collection ? { collection } : {}),
    genres,
    tags,
    countries,
    languages: existing?.languages ?? [],
    ...(movie.mpaa?.trim() ? { contentRating: movie.mpaa.trim() } : existing?.contentRating ? { contentRating: existing.contentRating } : {}),
    ...(durationSec !== undefined ? { durationSec } : {}),
    ratings: mergedRatings,
    ...(result.extra?.libreDmm || existing?.libreDmm ? { libreDmm: result.extra?.libreDmm ?? existing?.libreDmm } : {}),
    ...((existing?.javDbRatingChecked || result.provider.id === 'JavDB') && (mergedPrimaryRating === undefined || mergedPrimaryRatingSource === 'FANZA') ? { javDbRatingChecked: true } : {}),
    ...(mergedPrimaryRating !== undefined ? { primaryRating: mergedPrimaryRating } : {}),
    ...(mergedPrimaryRating !== undefined && mergedPrimaryRatingSource ? { primaryRatingSource: mergedPrimaryRatingSource } : {}),
    ...(studio ? { studio } : {}),
    ...(publisher ? { publisher } : {}),
    directors,
    actors,
    actorNames,
    ...(poster ? { poster } : {}),
    ...(backdrop ? { backdrop } : {}),
    stills: stills.length ? stills : (existing?.stills ?? []),
    ...(plot ? { plot } : {}),
    sources,
    ...(fieldSources.length ? { fieldSources } : {}),
    ...(result.provider.detailUrl ? { detailUrl: result.provider.detailUrl } : existing?.detailUrl ? { detailUrl: existing.detailUrl } : {}),
    schemaVersion: MEDIA_LIBRARY_SCHEMA_VERSION,
    scrapedAtMs: existing?.scrapedAtMs ?? nowMs,
    ...(existing?.refreshedAtMs !== undefined ? { refreshedAtMs: existing.refreshedAtMs } : {}),
    updatedAtMs: nowMs,
    ...(dedupeQueryKey ? { dedupeQueryKey } : {}),
  }
}

/** 将落库的 MediaRecordRow 还原为标准 NfoMovie，供长廊/播放页 0ms 直接消费 */
export function mediaRecordToNfoMovie(record: MediaRecordRow): NfoMovie {
  const uniqueIds: NonNullable<NfoMovie['uniqueIds']> = []
  if (record.ids.javCode)
    uniqueIds.push({ type: 'jav', value: record.ids.javCode, default: true })
  if (record.ids.douban)
    uniqueIds.push({ type: 'douban', value: record.ids.douban, default: !uniqueIds.length })
  if (record.ids.imdb)
    uniqueIds.push({ type: 'imdb', value: record.ids.imdb })
  if (record.ids.tmdb)
    uniqueIds.push({ type: 'tmdb', value: record.ids.tmdb })
  if (record.ids.bangumi)
    uniqueIds.push({ type: 'bangumi', value: record.ids.bangumi })
  if (record.ids.stashdb)
    uniqueIds.push({ type: 'stashdb', value: record.ids.stashdb })
  if (record.ids.theporndb)
    uniqueIds.push({ type: 'theporndb', value: record.ids.theporndb })
  if (record.libreDmm) {
    uniqueIds.push({ type: 'libredmm', value: record.libreDmm.workId }, { type: 'fanza', value: record.libreDmm.productId })
  }

  return {
    title: record.title,
    ...(record.libreDmm?.productUrl ? { links: [{ name: 'FANZA', url: record.libreDmm.productUrl }] } : {}),
    ...(record.originalTitle ? { originalTitle: record.originalTitle } : {}),
    ...(record.year !== undefined ? { year: String(record.year) } : {}),
    ...(record.releaseDate ? { premiered: record.releaseDate } : {}),
    ...(record.durationSec !== undefined ? { runtime: Math.round(record.durationSec / 60) } : {}),
    ...(record.plot ? { plot: record.plot } : {}),
    ...(record.contentRating ? { mpaa: record.contentRating } : {}),
    ...(record.countries.length ? { countries: [...record.countries] } : {}),
    ...(record.genres.length ? { genres: record.genres.map(name => ({ name })) } : {}),
    ...(record.tags.length ? { tags: record.tags.map(name => ({ name })) } : {}),
    ...(record.studio ? { studios: [{ name: record.studio }, ...(record.publisher && record.publisher !== record.studio ? [{ name: record.publisher }] : [])] } : {}),
    ...(record.seriesName ? { sets: [{ name: record.seriesName }] } : {}),
    ...(record.collection ? { collection: record.collection } : {}),
    ...(record.directors.length ? { directors: record.directors.map(d => ({ name: d.name, url: d.url })) } : {}),
    ...(record.actors.length
      ? {
          actors: record.actors.map(actor => ({
            name: actor.name,
            ...(actor.role ? { role: actor.role } : {}),
            ...(actor.avatarUrl ? { thumb: actor.avatarUrl } : {}),
            ...(actor.url ? { url: actor.url } : {}),
            order: actor.order,
            ...(actor.sex !== undefined ? { sex: actor.sex } : {}),
          })),
        }
      : {}),
    ...(record.ratings.length
      ? {
          ratings: record.ratings.map((item, index) => ({
            name: item.source,
            value: item.score,
            max: item.max,
            ...(item.votes !== undefined ? { votes: item.votes } : {}),
            ...(item.libreDmm ? { libreDmm: item.libreDmm } : {}),
            default: record.primaryRatingSource ? item.source === record.primaryRatingSource : index === 0,
          })),
        }
      : {}),
    ...(uniqueIds.length ? { uniqueIds } : {}),
    art: {
      ...(record.poster ? { poster: { url: record.poster.url, referer: record.poster.referer } } : {}),
      ...(record.backdrop ? { landscape: { url: record.backdrop.url, referer: record.backdrop.referer } } : {}),
      ...(record.stills.length
        ? {
            fanart: record.stills.map(still => ({
              url: still.url,
              preview: still.previewUrl,
              referer: still.referer,
            })),
          }
        : {}),
    },
  }
}
