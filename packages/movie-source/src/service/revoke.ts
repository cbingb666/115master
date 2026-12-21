import type { NfoMovie } from '../model/nfo.ts'
import type { ConfiguredMovieSource } from './config.ts'
import type { MovieLookupStatus } from './failure.ts'

export interface RetainableMovieItem {
  id: string
  time?: number
}

export interface RetainableMovieMeta {
  status?: MovieLookupStatus
  movie?: NfoMovie
  source?: string
  sources?: string[]
  stills?: readonly unknown[]
}

export interface RetainableMovieSnapshot<
  TItem extends RetainableMovieItem = RetainableMovieItem,
  TPoster = string,
> {
  meta?: RetainableMovieMeta
  items: readonly TItem[]
  poster?: TPoster
  posterId?: string
}

export interface RetainedMovieSnapshot<
  TItem extends RetainableMovieItem = RetainableMovieItem,
  TPoster = string,
> {
  meta: {
    status: 'ready'
    movie?: NfoMovie
    source?: string
    sources?: string[]
    stills: []
  }
  items: TItem[]
  poster?: TPoster
  posterId?: string
}

/**
 * 撤权后裁剪已加载的影片快照：仅保留仍获许可的来源图片、本地视频截帧与元数据，
 * 丢弃已被撤权来源的资料、旧索引和演员头像列表。
 */
export function retainAllowedMovieSnapshot<
  TItem extends RetainableMovieItem,
  TPoster = string,
>(
  snapshot: RetainableMovieSnapshot<TItem, TPoster>,
  preferences: { nfo: boolean, sources: readonly Pick<ConfiguredMovieSource, 'id'>[] },
): RetainedMovieSnapshot<TItem, TPoster> | undefined {
  const allowedSources = new Set<string>(preferences.sources.map(source => source.id))
  if (preferences.nfo)
    allowedSources.add('NFO')

  const isAllowed = (id: string) => allowedSources.has(id.split(':')[0]!)
  const items = snapshot.items.filter(item => item.time !== undefined || isAllowed(item.id))
  const poster = snapshot.posterId && isAllowed(snapshot.posterId) ? snapshot.poster : undefined
  const movie = snapshot.meta?.movie
  const movieSources = snapshot.meta?.sources ?? snapshot.meta?.source?.split(' · ') ?? []
  const keepMovie = Boolean(movie && movieSources.length && movieSources.every(source => allowedSources.has(source)))

  if (!poster && !keepMovie && !items.length)
    return undefined

  return {
    meta: {
      status: 'ready',
      movie: keepMovie && movie ? { ...movie, actors: undefined } : undefined,
      source: keepMovie ? snapshot.meta?.source : undefined,
      sources: keepMovie ? movieSources : undefined,
      stills: [],
    },
    items,
    poster,
    posterId: poster ? snapshot.posterId : undefined,
  }
}
