export interface UniqueId {
  type: string
  value: string
  default?: boolean
}

export interface Rating {
  name: string
  value: number
  max: number
  votes?: number
  default?: boolean
}

export interface NamedItem {
  name: string
  url?: string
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

export interface NfoMovie {
  uniqueIds?: UniqueId[]
  title?: string
  originalTitle?: string
  sortTitle?: string
  plot?: string
  outline?: string
  tagline?: string
  /** 发行日期，YYYY-MM-DD */
  premiered?: string
  /** 时长，单位为分钟 */
  runtime?: number

  directors?: NamedItem[]
  writers?: NamedItem[]
  actors?: Actor[]
  studios?: NamedItem[]
  sets?: NamedItem[]
  genres?: NamedItem[]
  tags?: string[]
  countries?: string[]

  mpaa?: string
  trailer?: string
  ratings?: Rating[]
  userRating?: number

  art?: {
    poster?: ImageInfo
    landscape?: ImageInfo
    fanart?: ImageInfo[]
  }
}
