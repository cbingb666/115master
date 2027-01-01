import type { NfoMovie, Rating, UniqueId } from '../model/nfo.ts'
import type { MovieSourceResult } from '../model/types.ts'

import { movieFieldSource } from '../model/fieldSource.ts'
import { getPrimaryRating } from '../model/nfo.ts'

function mergeUniqueIds(local?: UniqueId[], remote?: UniqueId[]): UniqueId[] | undefined {
  if (!local?.length)
    return remote?.length ? remote : undefined
  if (!remote?.length)
    return local
  const result = [...local]
  const seen = new Set(local.map(id => `${id.type.toLowerCase()}:${id.value}`))
  for (const id of remote) {
    const key = `${id.type.toLowerCase()}:${id.value}`
    if (!seen.has(key)) {
      seen.add(key)
      result.push({ ...id, default: false })
    }
  }
  return result
}

function mergeRatings(local?: Rating[], remote?: Rating[]): Rating[] | undefined {
  if (!local?.length)
    return remote?.length ? remote : undefined
  if (!remote?.length)
    return local
  const result = [...local]
  const seen = new Set(local.map(item => `${item.name.toLowerCase()}:${item.value}:${item.max}`))
  for (const item of remote) {
    const key = `${item.name.toLowerCase()}:${item.value}:${item.max}`
    if (!seen.has(key)) {
      seen.add(key)
      result.push(item)
    }
  }
  return result
}

function mergeArray<T>(local?: T[], remote?: T[]): T[] | undefined {
  if (local?.length)
    return local
  return remote?.length ? remote : undefined
}

/** 字段级合并本地 NFO 与线上影片资料：本地 NFO 字段优先，缺失字段由线上源补齐，完整保留所有标准 NFO 字段。 */
export function mergeNfoMovie(local?: NfoMovie, remote?: NfoMovie): NfoMovie | undefined {
  if (!local || !remote)
    return local ?? remote

  const art = (local.art || remote.art)
    ? {
        poster: local.art?.poster ?? remote.art?.poster,
        landscape: local.art?.landscape ?? remote.art?.landscape,
        fanart: mergeArray(local.art?.fanart, remote.art?.fanart),
      }
    : undefined

  return {
    kind: local.kind ?? remote.kind,
    showTitle: local.showTitle ?? remote.showTitle,
    season: local.season ?? remote.season,
    episode: local.episode ?? remote.episode,
    uniqueIds: mergeUniqueIds(local.uniqueIds, remote.uniqueIds),
    code: local.code ?? remote.code,
    title: local.title ?? remote.title,
    originalTitle: local.originalTitle ?? remote.originalTitle,
    sortTitle: local.sortTitle ?? remote.sortTitle,
    plot: local.plot ?? remote.plot,
    outline: local.outline ?? remote.outline,
    tagline: local.tagline ?? remote.tagline,
    premiered: local.premiered ?? remote.premiered,
    productionDate: local.productionDate ?? remote.productionDate,
    year: local.year ?? remote.year,
    runtime: local.runtime ?? remote.runtime,
    directors: mergeArray(local.directors, remote.directors),
    writers: mergeArray(local.writers, remote.writers),
    actors: mergeArray(local.actors, remote.actors),
    studios: mergeArray(local.studios, remote.studios),
    sets: mergeArray(local.sets, remote.sets),
    collection: remote.collection ?? local.collection,
    genres: mergeArray(local.genres, remote.genres),
    tags: mergeArray(local.tags, remote.tags),
    countries: mergeArray(local.countries, remote.countries),
    mpaa: local.mpaa ?? remote.mpaa,
    links: mergeArray(local.links, remote.links),
    trailer: local.trailer ?? remote.trailer,
    ratings: mergeRatings(local.ratings, remote.ratings),
    userRating: local.userRating ?? remote.userRating,
    streams: mergeArray(local.streams, remote.streams),
    artwork: mergeArray(local.artwork, remote.artwork),
    art,
  }
}

export function mergeMovieSourceResults<Ctx = unknown>(
  local?: MovieSourceResult<Ctx>,
  remote?: MovieSourceResult<Ctx>,
): MovieSourceResult<Ctx> | undefined {
  if (!local || !remote)
    return local ?? remote

  const movie = mergeNfoMovie(local.movie, remote.movie)
  if (!movie)
    return undefined

  /** mergeNfoMovie 保留被选中的对象引用，评分和番号则分别按主评分与首个番号 ID 判断。 */
  const fieldSources: NonNullable<MovieSourceResult['fieldSources']> = {}
  function record(field: keyof typeof fieldSources, value: unknown, fromLocal: boolean) {
    if (value == null)
      return
    const entry = movieFieldSource(fromLocal ? local! : remote!, field)
    if (entry)
      fieldSources[field] = entry
  }
  for (const field of ['title', 'originalTitle', 'plot', 'outline', 'year', 'premiered', 'runtime', 'directors', 'actors', 'studios', 'sets', 'genres', 'tags'] as const)
    record(field, movie[field], movie[field] === local.movie[field])
  record('collection', movie.collection, !remote.movie.collection)
  record('publisher', local.extra?.publishers ?? remote.extra?.publishers, Boolean(local.extra?.publishers))
  for (const field of ['poster', 'landscape', 'fanart'] as const)
    record(field, movie.art?.[field], movie.art?.[field] === local.movie.art?.[field])
  const rating = getPrimaryRating(movie)
  record('primaryRating', rating, rating === getPrimaryRating(local.movie))
  const code = movie.uniqueIds?.find(id => ['jav', 'javdb', 'javbus', 'num'].includes(id.type.trim().toLowerCase()) && id.value.trim())
  record('javCode', code, !!code && !!local.movie.uniqueIds?.includes(code))
  const sources = [...new Set([...local.sources, ...remote.sources])]
  const localArtwork = local.artwork
  const remoteArtwork = remote.artwork
  const artwork = (localArtwork || remoteArtwork)
    ? {
        poster: localArtwork?.poster ?? remoteArtwork?.poster,
        stills: localArtwork?.stills.length ? localArtwork.stills : (remoteArtwork?.stills ?? []),
        portraits: local.movie.actors?.length
          ? (localArtwork?.portraits ?? [])
          : (remoteArtwork?.portraits ?? []),
      }
    : undefined

  return {
    movie,
    provider: local.provider,
    sources,
    fieldSources,
    artwork,
    extra: local.extra || remote.extra
      ? { ...remote.extra, ...local.extra, publishers: local.extra?.publishers ?? remote.extra?.publishers }
      : undefined,
  }
}
