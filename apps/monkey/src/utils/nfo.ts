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

function children(element: Element | undefined, name?: string) {
  return Array.from(element?.children ?? []).filter(child => !name || child.localName.toLowerCase() === name)
}

function elementText(element: Element | undefined) {
  return element?.textContent.trim() || undefined
}

function text(element: Element | undefined, name: string) {
  return elementText(children(element, name)[0])
}

function number(value: string | null | undefined) {
  return value?.trim() && Number.isFinite(Number(value)) ? Number(value) : undefined
}

function flag(value: string | null) {
  return value === 'true' || value === '1'
}

function names(root: Element, tag: string, nested = 'name'): NamedItem[] {
  return children(root, tag).flatMap((element) => {
    const name = text(element, nested) ?? (element.childElementCount ? undefined : elementText(element))
    if (!name)
      return []
    const description = tag === 'tag' ? text(element, 'description') : undefined
    return [description ? { name, description } : { name }]
  })
}

function values(root: Element, tag: string) {
  return names(root, tag).map(({ name }) => name)
}

function parseArtwork(root: Element): NonNullable<NfoMovie['artwork']> {
  const artwork: NonNullable<NfoMovie['artwork']> = []
  function add(role: 'poster' | 'thumb' | 'fanart', item: Element) {
    const name = elementText(item)
    if (name)
      artwork.push({ role, name })
  }
  for (const item of children(root, 'thumb')) {
    const aspect = item.getAttribute('aspect')?.toLowerCase()
    if (aspect === 'poster')
      add('poster', item)
    else if (aspect === 'fanart')
      add('fanart', item)
    else
      add('thumb', item)
  }
  for (const item of [...children(root, 'fanart'), ...children(children(root, 'art')[0], 'fanart')]) {
    const thumbs = children(item, 'thumb')
    for (const thumb of thumbs.length ? thumbs : [item])
      add('fanart', thumb)
  }
  for (const container of [root, children(root, 'art')[0]]) {
    for (const item of children(container, 'poster'))
      add('poster', item)
  }
  for (const item of children(children(root, 'art')[0], 'thumb'))
    add('thumb', item)
  return artwork
}

export function parseNfo(raw: string): NfoDocument {
  if (!raw.trimStart().startsWith('<') || /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(raw))
    return { raw }
  const doc = new DOMParser().parseFromString(raw, 'application/xml')
  const root = doc.documentElement
  const kind = root.localName.toLowerCase()
  if (doc.querySelector('parsererror') || (kind !== 'movie' && kind !== 'tvshow' && kind !== 'episodedetails'))
    return { raw }

  const legacyId = text(root, 'num') ?? text(root, 'number') ?? text(root, 'id')
  const uniqueIds = children(root, 'uniqueid').flatMap((item): UniqueId[] => {
    const value = elementText(item)
    return value ? [{ type: item.getAttribute('type') ?? '', value, default: flag(item.getAttribute('default')) }] : []
  })
  const tmdbId = text(root, 'tmdbid')
  if (kind === 'movie' && tmdbId && !uniqueIds.some(id => id.type.toLowerCase() === 'tmdb' && id.value === tmdbId))
    uniqueIds.push({ type: 'tmdb', value: tmdbId })
  if (legacyId && !uniqueIds.some(id => id.value === legacyId))
    uniqueIds.push({ type: '', value: legacyId })

  const ratings = children(children(root, 'ratings')[0], 'rating').flatMap((item): Rating[] => {
    const value = number(text(item, 'value'))
    return value === undefined
      ? []
      : [{ name: item.getAttribute('name') ?? '', value, max: number(item.getAttribute('max')) ?? 10, votes: number(text(item, 'votes')), default: flag(item.getAttribute('default')) }]
  })
  const ratingElement = children(root, 'rating')[0]
  const rating = number(elementText(ratingElement))
  if (rating !== undefined && !ratings.length)
    ratings.push({ name: '', value: rating, max: number(ratingElement?.getAttribute('max')) ?? 10, votes: number(text(root, 'votes')) })

  const artwork = parseArtwork(root)
  const actors = children(root, 'actor').flatMap((item): Actor[] => {
    const name = text(item, 'name') ?? (item.childElementCount ? undefined : elementText(item))
    const thumb = text(item, 'thumb')
    if (name && thumb)
      artwork.push({ role: 'actor', actor: name, name: thumb })
    return name ? [{ name, role: text(item, 'role'), order: number(text(item, 'order')), sex: parseActorSex(text(item, 'gender')) }] : []
  })

  const streams = children(children(children(root, 'fileinfo')[0], 'streamdetails')[0]).flatMap((item): NfoStream[] => {
    const type = item.localName.toLowerCase()
    if (type !== 'video' && type !== 'audio' && type !== 'subtitle')
      return []
    const codec = text(item, 'codec')
    const language = text(item, 'language')
    const width = number(text(item, 'width'))
    const height = number(text(item, 'height'))
    const channels = number(text(item, 'channels'))
    return codec || language || width || height || channels ? [{ type, codec, language, width, height, channels }] : []
  })

  return {
    raw,
    movie: {
      kind,
      code: text(root, 'code'),
      title: text(root, 'title'),
      originalTitle: text(root, 'originaltitle'),
      sortTitle: text(root, 'sorttitle'),
      showTitle: text(root, 'showtitle'),
      season: number(text(root, 'season')),
      episode: number(text(root, 'episode')),
      year: text(root, 'year'),
      plot: text(root, 'plot'),
      outline: text(root, 'outline'),
      tagline: text(root, 'tagline'),
      premiered: text(root, 'premiered') ?? text(root, 'releasedate') ?? text(root, 'aired') ?? text(root, 'released'),
      productionDate: parseProductionDate(text(root, 'productiondate')),
      runtime: number(text(root, 'runtime')),
      directors: names(root, 'director'),
      writers: [...names(root, 'credits'), ...names(root, 'writer')],
      actors,
      studios: names(root, 'studio'),
      sets: names(root, 'set'),
      genres: names(root, 'genre'),
      tags: names(root, 'tag'),
      countries: values(root, 'country'),
      mpaa: text(root, 'mpaa'),
      ratings,
      userRating: number(text(root, 'userrating')),
      uniqueIds,
      streams,
      artwork,
    },
  }
}
