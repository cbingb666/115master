import type { IRequest } from '@115master/shared'
import type { NfoMovie } from './nfo'
import type { TmdbQuery } from './tmdbQuery'
import { z } from 'zod'
import { tmdbToken } from '@/preferences/tmdb'
import { GMRequestInstance } from './request/gmRequest'

export const tmdbApi = 'https://api.themoviedb.org'
export const tmdbImages = 'https://image.tmdb.org'
const website = 'https://www.themoviedb.org'
export type TmdbMovie = NfoMovie & { provider: { name: 'TMDB', baseUrl: string, detailUrl: string } }

const movie = z.object({
  id: z.number().int().positive(),
  title: z.string().trim().min(1),
  original_title: z.string().nullish(),
  release_date: z.string().nullish(),
})
const named = z.object({ name: z.string().trim().min(1) })
const detail = movie.extend({
  overview: z.string().nullish(),
  runtime: z.number().positive().nullish(),
  vote_average: z.number().min(0).max(10).nullish(),
  vote_count: z.number().nullish(),
  genres: z.array(named).optional(),
  poster_path: z.string().nullish(),
  backdrop_path: z.string().nullish(),
  images: z.object({ backdrops: z.array(z.object({ file_path: z.string() })) }).optional(),
  credits: z.object({
    cast: z.array(named.extend({ character: z.string().nullish(), profile_path: z.string().nullish() })),
    crew: z.array(named.extend({ job: z.string() })).optional(),
  }).optional(),
})

function image(path: string | undefined | null, size: string) {
  if (path && /^\/[\w-]+\.(?:jpg|png|webp)$/i.test(path))
    return { url: `${tmdbImages}/t/p/${size}${path}` }
}

function toMovie(data: z.infer<typeof detail>): TmdbMovie {
  const backdrops = new Set([data.backdrop_path, ...data.images?.backdrops.map(item => item.file_path) ?? []])
  return {
    kind: 'movie',
    provider: { name: 'TMDB', baseUrl: website, detailUrl: `${website}/movie/${data.id}` },
    title: data.title,
    originalTitle: data.original_title ?? undefined,
    plot: data.overview || undefined,
    premiered: data.release_date || undefined,
    year: data.release_date?.slice(0, 4),
    runtime: data.runtime ?? undefined,
    ratings: data.vote_average && data.vote_count !== 0 ? [{ name: 'TMDB', max: 10, value: Number(data.vote_average.toFixed(1)) }] : undefined,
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
}

function matches(query: Extract<TmdbQuery, { title: string }>, item: z.infer<typeof movie>) {
  const normalize = (title: string) => title.normalize('NFKC').toLowerCase().replace(/[\s._-]+/g, '')
  return (!query.year || item.release_date?.slice(0, 4) === query.year)
    && [item.title, item.original_title].some(value => value && normalize(value) === normalize(query.title))
}

export async function findTmdbMovie(
  query: TmdbQuery,
  configId: string,
  signal: AbortSignal,
  send: IRequest['request'] = (url, options) => GMRequestInstance.request(url, { ...options, maxResponseBytes: 1024 * 1024 }),
) {
  async function get(path: string, params: Record<string, string>) {
    signal.throwIfAborted()
    const token = tmdbToken(configId)
    if (!token)
      return
    const search = new URLSearchParams({ language: 'zh-CN', ...params })
    const response = await send(`${tmdbApi}/3/${path}?${search}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-cache',
      signal,
    })
    if (response.status === 404)
      return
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
      const payload = await get('search/movie', {
        query: query.title,
        ...(query.year && { primary_release_year: query.year }),
      })
      if (!payload)
        return
      const result = z.object({ results: z.array(movie), total_pages: z.number().optional() }).parse(payload)
      const hits = result.results.filter(item => matches(query, item))
      if (hits.length !== 1 || (result.total_pages ?? 1) > 1)
        return
      id = hits[0].id
    }
    const raw = await get(`movie/${id}`, { append_to_response: 'credits,images', include_image_language: 'zh,en,null' })
    if (!raw)
      return
    const data = detail.parse(raw)
    if (data.id === id && ('id' in query || matches(query, data)))
      return toMovie(data)
  }
  catch {
    signal.throwIfAborted()
    throw new Error('TMDB 查询失败，请稍后重试或检查访问令牌。')
  }
}
