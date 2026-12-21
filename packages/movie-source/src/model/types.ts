import type { IRequest } from '@115master/shared'
import type { NamedItem, NfoMovie } from './nfo.ts'

export type MovieSourceId = 'JavBus' | 'JavDB' | 'StashDB' | 'ThePornDB' | 'TMDB'

export type MovieSourceCapability = 'code' | 'oshash' | 'tmdbId' | 'titleYear' | 'comments'

export type MovieSourceAuthType = 'none' | 'apiKey' | 'bearerToken'

export type MovieTransport = IRequest['request']

export interface MovieSourceProviderMeta {
  id: MovieSourceId | 'NFO'
  name: string
  baseUrl?: string
  detailUrl?: string
  searchUrl?: string
}

export interface MovieSourceExtra {
  publishers?: NamedItem[]
  viewCount?: number
  downloadCount?: number
}

export interface ArtworkHandle<Ctx = unknown> {
  id: string
  role: 'poster' | 'thumb' | 'fanart' | 'actor'
  actor?: string
  source: string
  online: boolean
  url?: string
  preview?: string
  referer?: string
  load?: (ctx: Ctx) => Promise<Blob | Uint8Array | null>
}

export interface MovieSourceArtwork<Ctx = unknown> {
  poster?: ArtworkHandle<Ctx>
  stills: ArtworkHandle<Ctx>[]
  portraits: ArtworkHandle<Ctx>[]
}

export interface MovieSourceResult<Ctx = unknown> {
  movie: NfoMovie
  provider: MovieSourceProviderMeta
  sources: string[]
  artwork?: MovieSourceArtwork<Ctx>
  extra?: MovieSourceExtra
}

export interface MovieCachePort<T = MovieSourceResult> {
  get: (key: string) => Promise<T | undefined>
  set: (key: string, value: T) => Promise<void>
  remove?: (key: string) => Promise<void>
}

export type TmdbQuery
  = | { id: number }
    | { title: string, englishTitle?: string, year?: string }

export interface MediaIdentity {
  filename: string
  cleanFilename: string
  code?: string
  codeAmbiguous: boolean
  isEpisodic: boolean
  tmdb?: TmdbQuery
  tmdbIds: string[]
  duration?: number
  oshash?: string
}

export type XmlDocumentParser = (raw: string) => Document
export type HtmlDocumentParser = (html: string) => Document
