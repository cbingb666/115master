import type { ExplicitMediaIds, MediaCategory } from '@115master/movie-code'
import type { MovieCommentPage } from '../model/comments.ts'
import type { MovieSourceId, MovieSourceResult, TmdbQuery } from '../model/types.ts'

export type ProviderConnectionStatus = 'connected' | 'unauthorized' | 'invalid' | 'unreachable'

export interface MediaLookupQuery {
  category: Exclude<MediaCategory, 'jav_code' | 'unknown'>
  title: string
  reportAmbiguity?: boolean
  altTitle?: string
  year?: number
  season?: number
  episode?: number
  explicitIds?: ExplicitMediaIds
  animeIds?: { bangumi?: string, anilist?: string }
}

export interface ProviderLookupQuery {
  code?: string
  duration?: number
  oshash?: string
  tmdb?: TmdbQuery
  media?: MediaLookupQuery
  imdbYearFallback?: boolean
}

export interface ProviderLookupOptions {
  signal: AbortSignal
  strict?: boolean
  retry?: boolean
}

export interface MovieSourceProvider {
  readonly id: MovieSourceId
  readonly baseUrl: string
  lookup: (query: ProviderLookupQuery, options: ProviderLookupOptions) => Promise<MovieSourceResult | undefined>
  getCached?: (code: string) => Promise<MovieSourceResult | undefined>
  testConnection?: (signal: AbortSignal) => Promise<boolean | ProviderConnectionStatus>
  getSearchUrl?: (code: string) => string
  getMovieId?: (detailUrl: string) => string | undefined
  getReviews?: (movieId: string, page: number, signal: AbortSignal) => Promise<MovieCommentPage>
  confirmMissingAvatar?: (url: string, status: number, signal: AbortSignal) => Promise<boolean>
}
