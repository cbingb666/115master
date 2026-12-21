import type { NfoMovie } from '../../model/nfo.ts'
import type { MovieSourceResult, MovieTransport, TmdbQuery } from '../../model/types.ts'
import type { MovieSourceProvider, ProviderLookupOptions, ProviderLookupQuery } from '../types.ts'
import { z } from 'zod'
import { TMDB_API_ORIGIN, TMDB_IMAGE_ORIGIN, TMDB_WEB_ORIGIN } from '../../registry/index.ts'

const movieSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().trim().min(1),
  original_title: z.string().nullish(),
  release_date: z.string().nullish(),
})

const namedSchema = z.object({ name: z.string().trim().min(1) })
const searchResultSchema = z.object({ results: z.array(movieSchema), total_pages: z.number().optional() })
const detailSchema = movieSchema.extend({
  translations: z.object({
    translations: z.array(z.object({ iso_639_1: z.string(), data: z.object({ title: z.string().nullish() }) })),
  }).optional(),
  overview: z.string().nullish(),
  runtime: z.number().positive().nullish(),
  vote_average: z.number().min(0).max(10).nullish(),
  vote_count: z.number().nullish(),
  genres: z.array(namedSchema).optional(),
  poster_path: z.string().nullish(),
  backdrop_path: z.string().nullish(),
  images: z.object({ backdrops: z.array(z.object({ file_path: z.string() })) }).optional(),
  credits: z.object({
    cast: z.array(namedSchema.extend({ character: z.string().nullish(), profile_path: z.string().nullish() })),
    crew: z.array(namedSchema.extend({ job: z.string() })).optional(),
  }).optional(),
})

function image(path: string | undefined | null, size: string) {
  if (path && /^\/[\w-]+\.(?:jpg|png|webp)$/i.test(path))
    return { url: `${TMDB_IMAGE_ORIGIN}/t/p/${size}${path}` }
  return undefined
}

function toResult(data: z.infer<typeof detailSchema>): MovieSourceResult {
  const backdrops = new Set([data.backdrop_path, ...data.images?.backdrops.map(item => item.file_path) ?? []])
  const movie: NfoMovie = {
    kind: 'movie',
    uniqueIds: [{ type: 'tmdb', value: String(data.id), default: true }],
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

function matches(query: Extract<TmdbQuery, { title: string }>, item: z.infer<typeof detailSchema>) {
  const normalize = (title: string) => title.normalize('NFKC').toLowerCase().replace(/[\s._-]+/g, '')
  if (query.year && item.release_date?.slice(0, 4) !== query.year)
    return false
  const titles = [item.title, item.original_title]
  const candidates = [normalize(query.title)]
  if (query.englishTitle) {
    candidates.push(normalize(query.englishTitle))
    for (const translation of item.translations?.translations ?? []) {
      if (translation.iso_639_1 === 'en')
        titles.push(translation.data.title)
    }
  }
  return titles.some(value => value && candidates.includes(normalize(value)))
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
      throw new Error('TMDB 未返回可用资料')
    return response.json()
  }

  try {
    let id: number
    if ('id' in query) {
      id = query.id
    }
    else {
      const ids = new Set<number>()
      for (const title of [query.title, query.englishTitle]) {
        if (!title)
          continue
        const payload = await get('search/movie', {
          query: title,
          language: title === query.englishTitle ? 'en-US' : 'zh-CN',
          ...(query.year && { primary_release_year: query.year }),
        })
        if (!payload)
          return undefined
        const result = searchResultSchema.parse(payload)
        if ((result.total_pages ?? 1) > 1)
          return undefined
        for (const item of result.results) {
          if (matches(query, item))
            ids.add(item.id)
        }
        if (ids.size > 1)
          return undefined
      }
      const [match] = ids
      if (!match)
        return undefined
      id = match
    }
    const append = 'englishTitle' in query ? 'credits,images,translations' : 'credits,images'
    const raw = await get(`movie/${id}`, { append_to_response: append, include_image_language: 'zh,en,null' })
    if (!raw)
      return undefined
    const data = detailSchema.parse(raw)
    if (data.id === id && ('id' in query || matches(query, data)))
      return toResult(data)
    return undefined
  }
  catch {
    signal.throwIfAborted()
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
    if (!query.tmdb)
      return undefined
    return findMovie(query.tmdb, lookupOptions.signal)
  }

  return {
    id: 'TMDB',
    baseUrl: TMDB_WEB_ORIGIN,
    lookup,
    findMovie,
  }
}
