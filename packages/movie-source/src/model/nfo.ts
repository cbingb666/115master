export const DEFAULT_PORTRAIT_LIMIT = 3

export interface UniqueId {
  type: string
  value: string
  default?: boolean
}

export interface LibreDmmWorkReference {
  code: string
  workId: string
  productId: string
  productService: 'digital/videoa'
  productUrl?: string
  detailUrl: string
  fetchedAtMs: number
}

export interface Rating {
  name: string
  value: number
  max: number
  votes?: number
  default?: boolean
  /** NFO 缺少显式 max 属性时为 false；消费端需要严格校验量表时可据此过滤。 */
  explicitMax?: boolean
  libreDmm?: LibreDmmWorkReference
}

export interface NamedItem {
  name: string
  url?: string
  description?: string
}

export interface Actor extends NamedItem {
  thumb?: string
  role?: string
  order?: number
  sex?: 0 | 1
}

export interface ImageInfo {
  url: string
  preview?: string
  referer?: string
}

export interface NfoStream {
  type: 'video' | 'audio' | 'subtitle'
  codec?: string
  language?: string
  width?: number
  height?: number
  channels?: number
}

export type NfoImageRole = { role: 'poster' | 'thumb' | 'fanart' } | { role: 'actor', actor: string }

export interface MovieCollection {
  id: string
  name: string
  members?: { tmdbId: string, title: string }[]
}

export interface NfoMovie {
  kind?: 'movie' | 'tvshow' | 'episodedetails'
  showTitle?: string
  season?: number
  episode?: number
  year?: string
  streams?: NfoStream[]
  artwork?: (NfoImageRole & { name: string })[]
  uniqueIds?: UniqueId[]
  code?: string
  title?: string
  originalTitle?: string
  sortTitle?: string
  plot?: string
  outline?: string
  tagline?: string
  /** 发行日期，YYYY-MM-DD */
  premiered?: string
  productionDate?: string
  /** 时长，单位为分钟 */
  runtime?: number

  directors?: NamedItem[]
  writers?: NamedItem[]
  actors?: Actor[]
  studios?: NamedItem[]
  sets?: NamedItem[]
  collection?: MovieCollection
  genres?: NamedItem[]
  tags?: NamedItem[]
  countries?: string[]

  mpaa?: string
  links?: { name: string, url: string }[]
  trailer?: string
  ratings?: Rating[]
  userRating?: number

  art?: {
    poster?: ImageInfo
    landscape?: ImageInfo
    fanart?: ImageInfo[]
  }
}

export interface NfoDocument {
  raw: string
  movie?: NfoMovie
}

export function parseProductionDate(value?: string): string | undefined {
  if (!value || !/^(?!0000)\d{4}(?:-\d{2}){0,2}$/.test(value))
    return undefined
  const date = new Date(value)
  if (Number.isFinite(date.getTime()) && date.toISOString().startsWith(value))
    return value
}

export function parseActorSex(value?: string): Actor['sex'] {
  switch (value?.toUpperCase()) {
    case 'FEMALE':
    case 'TRANSGENDER_FEMALE':
      return 1
    case 'MALE':
    case 'TRANSGENDER_MALE':
      return 0
    default:
      return undefined
  }
}

export function getMovieAvNumber(movie: NfoMovie): string | undefined {
  return movie.uniqueIds?.find(id => id.type === 'jav')?.value
}

export function getMovieTmdbIds(movie: NfoMovie): string[] {
  return movie.uniqueIds
    ?.filter(id => id.type.toLowerCase() === 'tmdb')
    .map(id => id.value.trim())
    .filter(Boolean) ?? []
}

export function isValidNamedRating(rating: Pick<Rating, 'name' | 'value' | 'max' | 'explicitMax'> | undefined): rating is Rating {
  if (!rating || rating.explicitMax === false)
    return false
  const source = rating.name.trim()
  if (!source || /^nfo$/i.test(source))
    return false
  return Number.isFinite(rating.value)
    && Number.isFinite(rating.max)
    && rating.max > 0
    && rating.value >= 0
    && rating.value <= rating.max
}

export function parseNamedRating(name?: string | null, score?: string | null, scale?: string | null): Rating | undefined {
  const source = name?.trim()
  if (!source || /^nfo$/i.test(source) || !score?.trim() || !scale?.trim())
    return undefined
  const max = Number(scale)
  const value = Number(score)
  if (Number.isFinite(value) && Number.isFinite(max) && max > 0 && value >= 0 && value <= max)
    return { name: source, value, max }
}

/** 选取主展示评分：优先带 default 标记的有效具名评分，忽略个人评分、缺量表、来源名为 NFO 或越界值。 */
export function getPrimaryRating(movie: Pick<NfoMovie, 'ratings'> | undefined): Rating | undefined {
  const valid = movie?.ratings?.filter(isValidNamedRating) ?? []
  const preferred = valid.some(item => item.libreDmm) ? valid.filter(item => !item.libreDmm && item.value > 0) : valid
  return preferred.find(item => item.default) ?? preferred[0] ?? valid.find(item => item.default) ?? valid[0]
}
