import type { MovieCollection, NfoMovie, UniqueId } from '../../model/nfo.ts'
import type { MovieSourceResult, MovieTransport, TmdbQuery } from '../../model/types.ts'
import type { MediaLookupQuery, MovieSourceProvider, ProviderLookupOptions, ProviderLookupQuery } from '../types.ts'
import { z } from 'zod'
import { isScraperError } from '../../model/errors.ts'
import { TMDB_API_ORIGIN, TMDB_IMAGE_ORIGIN, TMDB_WEB_ORIGIN } from '../../registry/index.ts'
import { isSeasonCompatible, isYearCompatibleForQuery, resolveQuerySeason, toProviderHttpError } from '../matching.ts'

const movieSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().trim().min(1),
  original_title: z.string().nullish(),
  release_date: z.string().nullish(),
})

const tvSeasonSchema = z.object({
  season_number: z.number().int(),
  episode_count: z.number().int().nonnegative().nullish(),
})

const tvSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().trim().min(1),
  original_name: z.string().nullish(),
  first_air_date: z.string().nullish(),
  number_of_episodes: z.number().int().nonnegative().nullish(),
  seasons: z.array(tvSeasonSchema).optional(),
})

const namedSchema = z.object({ name: z.string().trim().min(1) })
const searchResultSchema = z.object({ results: z.array(movieSchema), total_pages: z.number().optional() })
const tvSearchResultSchema = z.object({ results: z.array(tvSchema), total_pages: z.number().optional() })

const creditsSchema = z.object({
  cast: z.array(namedSchema.extend({ character: z.string().nullish(), profile_path: z.string().nullish() })),
  crew: z.array(namedSchema.extend({ job: z.string() })).optional(),
}).optional()

const imagesSchema = z.object({
  backdrops: z.array(z.object({ file_path: z.string() })),
}).optional()

const translationsSchema = z.object({
  translations: z.array(z.object({
    iso_639_1: z.string(),
    data: z.object({ title: z.string().nullish(), name: z.string().nullish() }),
  })),
}).optional()

const externalIdsSchema = z.object({
  imdb_id: z.string().nullish(),
}).optional()

const collectionSummarySchema = namedSchema.extend({ id: z.number().int().positive() })
const collectionSchema = collectionSummarySchema.extend({ parts: z.array(movieSchema) })

const detailSchema = movieSchema.extend({
  belongs_to_collection: z.unknown().optional(),
  translations: translationsSchema,
  external_ids: externalIdsSchema,
  overview: z.string().nullish(),
  runtime: z.number().positive().nullish(),
  vote_average: z.number().min(0).max(10).nullish(),
  vote_count: z.number().nullish(),
  genres: z.array(namedSchema).optional(),
  poster_path: z.string().nullish(),
  backdrop_path: z.string().nullish(),
  images: imagesSchema,
  credits: creditsSchema,
})

const tvDetailSchema = tvSchema.extend({
  translations: translationsSchema,
  external_ids: externalIdsSchema,
  overview: z.string().nullish(),
  episode_run_time: z.array(z.number().positive()).optional(),
  vote_average: z.number().min(0).max(10).nullish(),
  vote_count: z.number().nullish(),
  genres: z.array(namedSchema).optional(),
  created_by: z.array(namedSchema).optional(),
  poster_path: z.string().nullish(),
  backdrop_path: z.string().nullish(),
  images: imagesSchema,
  credits: creditsSchema,
})

function image(path: string | undefined | null, size: string) {
  if (path && /^\/[\w-]+\.(?:jpg|png|webp)$/i.test(path))
    return { url: `${TMDB_IMAGE_ORIGIN}/t/p/${size}${path}` }
  return undefined
}

function toMovieResult(data: z.infer<typeof detailSchema>, collection: MovieCollection | undefined): MovieSourceResult {
  const backdrops = new Set([data.backdrop_path, ...data.images?.backdrops.map(item => item.file_path) ?? []])
  const uniqueIds: UniqueId[] = [{ type: 'tmdb', value: String(data.id), default: true }]
  if (data.external_ids?.imdb_id)
    uniqueIds.push({ type: 'imdb', value: data.external_ids.imdb_id, default: false })

  const movie: NfoMovie = {
    kind: 'movie',
    ...(collection ? { collection } : {}),
    uniqueIds,
    title: data.title,
    originalTitle: data.original_title ?? undefined,
    plot: data.overview || undefined,
    premiered: data.release_date || undefined,
    year: data.release_date?.slice(0, 4),
    runtime: data.runtime ?? undefined,
    ratings: data.vote_average && data.vote_count !== 0
      ? [{ name: 'TMDB', max: 10, value: Number(data.vote_average.toFixed(1)) }]
      : undefined,
    genres: data.genres,
    directors: data.credits?.crew?.filter(item => item.job === 'Director').map(({ name }) => ({ name })),
    actors: data.credits?.cast.slice(0, 30).map(actor => ({
      name: actor.name,
      role: actor.character || undefined,
      thumb: image(actor.profile_path, 'w185')?.url,
    })),
    art: {
      poster: image(data.poster_path, 'w500'),
      fanart: [...backdrops].flatMap(path => image(path, 'w780') ?? []).slice(0, 20),
    },
  }
  return {
    movie,
    provider: {
      id: 'TMDB',
      name: 'TMDB',
      baseUrl: TMDB_WEB_ORIGIN,
      detailUrl: `${TMDB_WEB_ORIGIN}/movie/${data.id}`,
    },
    sources: ['TMDB'],
  }
}

function toTvResult(data: z.infer<typeof tvDetailSchema>, query: TmdbQuery): MovieSourceResult {
  const backdrops = new Set([data.backdrop_path, ...data.images?.backdrops.map(item => item.file_path) ?? []])
  const uniqueIds: UniqueId[] = [{ type: 'tmdb', value: String(data.id), default: true }]
  if (data.external_ids?.imdb_id)
    uniqueIds.push({ type: 'imdb', value: data.external_ids.imdb_id, default: false })

  const directors = data.created_by?.length
    ? data.created_by.map(({ name }) => ({ name }))
    : data.credits?.crew?.filter(item => item.job === 'Director').map(({ name }) => ({ name }))
  const season = 'title' in query && query.mediaType === 'tv'
    ? resolveQuerySeason({ title: query.title, altTitle: query.englishTitle, season: query.season })
    : undefined

  const movie: NfoMovie = {
    kind: 'tvshow',
    uniqueIds,
    title: data.name,
    originalTitle: data.original_name ?? undefined,
    plot: data.overview || undefined,
    premiered: data.first_air_date || undefined,
    year: data.first_air_date?.slice(0, 4),
    ...(season !== undefined ? { season } : {}),
    runtime: data.episode_run_time?.[0],
    ratings: data.vote_average && data.vote_count !== 0
      ? [{ name: 'TMDB', max: 10, value: Number(data.vote_average.toFixed(1)) }]
      : undefined,
    genres: data.genres,
    directors: directors?.length ? directors : undefined,
    actors: data.credits?.cast.slice(0, 30).map(actor => ({
      name: actor.name,
      role: actor.character || undefined,
      thumb: image(actor.profile_path, 'w185')?.url,
    })),
    art: {
      poster: image(data.poster_path, 'w500'),
      fanart: [...backdrops].flatMap(path => image(path, 'w780') ?? []).slice(0, 20),
    },
  }
  return {
    movie,
    provider: {
      id: 'TMDB',
      name: 'TMDB',
      baseUrl: TMDB_WEB_ORIGIN,
      detailUrl: `${TMDB_WEB_ORIGIN}/tv/${data.id}`,
    },
    sources: ['TMDB'],
  }
}

function normalizeTitle(title: string) {
  return title.normalize('NFKC').toLowerCase().replace(/[\s._-]+/g, '')
}

function toLookupContext(query: Extract<TmdbQuery, { title: string }>): MediaLookupQuery {
  const year = query.year && /^\d{4}$/.test(query.year) ? Number(query.year) : undefined
  return {
    category: query.mediaType === 'tv' ? 'tv_episode' : 'movie',
    title: query.title,
    ...(query.englishTitle ? { altTitle: query.englishTitle } : {}),
    ...(year !== undefined ? { year } : {}),
    ...(query.season !== undefined ? { season: query.season } : {}),
    ...(query.episode !== undefined ? { episode: query.episode } : {}),
  }
}

function matchesItem(
  query: Extract<TmdbQuery, { title: string }>,
  item: {
    title?: string | null
    originalTitle?: string | null
    date?: string | null
    translations?: z.infer<typeof translationsSchema>
  },
) {
  const titles = [item.title, item.originalTitle]
  const candidates = [normalizeTitle(query.title)]
  if (query.englishTitle) {
    candidates.push(normalizeTitle(query.englishTitle))
    for (const translation of item.translations?.translations ?? []) {
      if (translation.iso_639_1 === 'en')
        titles.push(translation.data.title ?? translation.data.name)
    }
  }
  const context = toLookupContext(query)
  if (query.mediaType === 'tv' && !isSeasonCompatible(titles, context))
    return false
  if (!titles.some(value => value && candidates.includes(normalizeTitle(value))))
    return false
  return !query.year || !item.date || isYearCompatibleForQuery(item.date, context, titles)
}

function matchesTvDetail(query: TmdbQuery, data: z.infer<typeof tvDetailSchema>): boolean {
  const titles = [data.name, data.original_name]
  if ('title' in query) {
    const context = toLookupContext(query)
    if (!isSeasonCompatible(titles, context))
      return false
  }
  const season = query.mediaType === 'tv' && 'season' in query ? query.season : undefined
  const episode = 'episode' in query ? query.episode : undefined
  if (season !== undefined && data.seasons?.length) {
    const matchedSeason = data.seasons.find(item => item.season_number === season)
    if (!matchedSeason)
      return false
    if (episode !== undefined && matchedSeason.episode_count !== undefined && matchedSeason.episode_count !== null && episode > matchedSeason.episode_count)
      return false
  }
  if (episode !== undefined && data.number_of_episodes !== undefined && data.number_of_episodes !== null && episode > data.number_of_episodes)
    return false
  return true
}

function mediaQueryToTmdbQuery(media: MediaLookupQuery): TmdbQuery {
  const mediaType: 'movie' | 'tv' = media.category === 'movie' ? 'movie' : 'tv'
  if (media.explicitIds?.tmdb && /^[1-9]\d{0,9}$/.test(media.explicitIds.tmdb))
    return { id: Number(media.explicitIds.tmdb), mediaType }
  return {
    title: media.title,
    ...(media.altTitle ? { englishTitle: media.altTitle } : {}),
    ...(media.year !== undefined ? { year: String(media.year) } : {}),
    mediaType,
    ...(media.season !== undefined ? { season: media.season } : {}),
    ...(media.episode !== undefined ? { episode: media.episode } : {}),
  }
}

export interface TmdbClientOptions {
  getToken: () => string | undefined
  transport: MovieTransport
}

export async function findTmdbMovie(
  query: TmdbQuery,
  signal: AbortSignal,
  options: TmdbClientOptions,
): Promise<MovieSourceResult | undefined> {
  const isTv = query.mediaType === 'tv'

  async function get(path: string, params: Record<string, string>) {
    signal.throwIfAborted()
    const token = options.getToken()
    if (!token)
      return undefined
    const search = new URLSearchParams({ language: 'zh-CN', ...params })
    const response = await options.transport(`${TMDB_API_ORIGIN}/3/${path}?${search}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-cache',
      signal,
    })
    if (response.status === 404)
      return undefined
    if (!response.ok || response.redirected)
      throw toProviderHttpError('TMDB', response, { sourceId: 'TMDB' })
    return response.json()
  }

  try {
    let id: number
    if ('id' in query) {
      id = query.id
    }
    else {
      const searchPath = isTv ? 'search/tv' : 'search/movie'
      const yearParam = isTv ? 'first_air_date_year' : 'primary_release_year'
      const searchTitles = [query.title, query.englishTitle].filter((value): value is string => Boolean(value))

      const searchPass = async (includeYear: boolean): Promise<{ id?: number, aborted?: boolean }> => {
        const ids = new Set<number>()
        for (const title of searchTitles) {
          const payload = await get(searchPath, {
            query: title,
            language: title === query.englishTitle ? 'en-US' : 'zh-CN',
            ...(includeYear && query.year ? { [yearParam]: query.year } : {}),
          })
          if (!payload)
            return { aborted: true }

          if (isTv) {
            const result = tvSearchResultSchema.parse(payload)
            if ((result.total_pages ?? 1) > 1 && result.results.length > 20)
              return { aborted: true }
            for (const item of result.results) {
              if (matchesItem(query, { title: item.name, originalTitle: item.original_name, date: item.first_air_date }))
                ids.add(item.id)
            }
          }
          else {
            const result = searchResultSchema.parse(payload)
            if ((result.total_pages ?? 1) > 1)
              return { aborted: true }
            for (const item of result.results) {
              if (matchesItem(query, { title: item.title, originalTitle: item.original_title, date: item.release_date }))
                ids.add(item.id)
            }
          }

          if (ids.size > 1)
            return { aborted: true }
          if (ids.size === 1)
            return { id: [...ids][0] }
        }
        return {}
      }

      const primary = await searchPass(true)
      if (primary.aborted)
        return undefined
      let matchedId = primary.id
      if (matchedId === undefined && query.year) {
        const retry = await searchPass(false)
        if (retry.aborted)
          return undefined
        matchedId = retry.id
      }
      if (matchedId === undefined)
        return undefined
      id = matchedId
    }

    const append = 'englishTitle' in query
      ? 'credits,images,translations,external_ids'
      : 'credits,images,external_ids'
    const raw = await get(`${isTv ? 'tv' : 'movie'}/${id}`, {
      append_to_response: append,
      include_image_language: 'zh,en,null',
    })
    if (!raw)
      return undefined

    if (isTv) {
      const data = tvDetailSchema.parse(raw)
      if (data.id === id && ('id' in query || matchesItem(query, {
        title: data.name,
        originalTitle: data.original_name,
        date: data.first_air_date,
        translations: data.translations,
      })) && matchesTvDetail(query, data)) {
        return toTvResult(data, query)
      }
      return undefined
    }

    const data = detailSchema.parse(raw)
    if (data.id === id && ('id' in query || matchesItem(query, {
      title: data.title,
      originalTitle: data.original_title,
      date: data.release_date,
      translations: data.translations,
    }))) {
      const summary = collectionSummarySchema.safeParse(data.belongs_to_collection).data
      if (!summary)
        return toMovieResult(data, undefined)

      const collection: MovieCollection = { id: String(summary.id), name: summary.name }
      try {
        const catalogue = collectionSchema.safeParse(await get(`collection/${summary.id}`, {})).data
        if (catalogue?.id === summary.id && catalogue.parts.some(part => part.id === data.id)) {
          collection.members = [...catalogue.parts]
            .sort((a, b) => (a.release_date || '9999').localeCompare(b.release_date || '9999'))
            .map(part => ({ tmdbId: String(part.id), title: part.title }))
        }
      }
      catch (error) {
        signal.throwIfAborted()
        if (isScraperError(error) && (error.code === 'rate_limited' || error.code === 'challenge' || error.code === 'unauthorized'))
          throw error
      }
      return toMovieResult(data, collection)
    }
    return undefined
  }
  catch (error) {
    signal.throwIfAborted()
    if (isScraperError(error) && (error.code === 'rate_limited' || error.code === 'challenge' || error.code === 'unauthorized'))
      throw error
    throw new Error('TMDB 查询失败，请稍后重试或检查访问令牌。')
  }
}

export function createTmdbClient(options: TmdbClientOptions): MovieSourceProvider & {
  findMovie: (query: TmdbQuery, signal: AbortSignal) => Promise<MovieSourceResult | undefined>
} {
  async function findMovie(query: TmdbQuery, signal: AbortSignal) {
    return findTmdbMovie(query, signal, options)
  }

  async function lookup(query: ProviderLookupQuery, lookupOptions: ProviderLookupOptions): Promise<MovieSourceResult | undefined> {
    if (query.tmdb)
      return findMovie(query.tmdb, lookupOptions.signal)
    if (query.media)
      return findMovie(mediaQueryToTmdbQuery(query.media), lookupOptions.signal)
    return undefined
  }

  return {
    id: 'TMDB',
    baseUrl: TMDB_WEB_ORIGIN,
    lookup,
    findMovie,
  }
}
