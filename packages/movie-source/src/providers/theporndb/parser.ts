import type { Actor, NfoMovie } from '../../model/nfo.ts'
import type { MovieSourceResult } from '../../model/types.ts'
import { matchMovieCode, parseMovieCode } from '@115master/movie-code'
import { withFallbackJavId } from '../../identify/index.ts'
import { parseActorSex, parseProductionDate } from '../../model/nfo.ts'
import { THE_PORN_DB_IMAGE_ORIGINS, THE_PORN_DB_WEB_ORIGIN } from '../../registry/index.ts'

export const THE_PORN_DB_CATEGORIES = ['scenes', 'movies', 'jav'] as const
export type ThePornDBCategory = typeof THE_PORN_DB_CATEGORIES[number]

const IMAGE_ORIGINS = new Set<string>(THE_PORN_DB_IMAGE_ORIGINS)

export function unwrapThePornDBData(payload: unknown): unknown {
  return payload && typeof payload === 'object' && 'data' in payload ? payload.data : payload
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function records(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value))
    return []
  return value.flatMap((item) => {
    const entry = record(item)
    return entry ? [entry] : []
  })
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() || undefined : undefined
}

function pathSegment(value: unknown) {
  const segment = text(value)
  return segment && /^[\w-]+$/.test(segment) ? segment : undefined
}

function webUrl(value: unknown) {
  const address = text(value)
  if (!address || !/^https?:\/\//i.test(address) || !URL.canParse(address))
    return undefined
  const url = new URL(address)
  if (!url.username && !url.password)
    return url
  return undefined
}

function firstImage(...values: unknown[]) {
  for (const value of values) {
    const url = webUrl(value)
    if (url && IMAGE_ORIGINS.has(url.origin))
      return { url: url.href }
  }
  return undefined
}

function sizedImage(value: unknown) {
  const images = record(value)
  return firstImage(images?.full, images?.large, images?.medium, images?.small)
}

function parseLinks(source: unknown, siteName: string | undefined, extra: unknown) {
  const links = new Map<string, { name: string, url: string }>()
  for (const [name, value] of [[siteName, source], ...Object.entries(record(extra) ?? {})]) {
    const url = webUrl(value)
    if (url && !links.has(url.href))
      links.set(url.href, { name: text(name) ?? url.hostname, url: url.href })
  }
  return links.size ? [...links.values()] : undefined
}

function toMovie(scene: Record<string, unknown>, id: string, duration: unknown): NfoMovie {
  const date = parseProductionDate(text(scene.date))
  const site = record(scene.site)
  const siteName = text(site?.name)
  const actors = records(scene.performers).flatMap((performer): Actor[] => {
    const name = text(performer.name) ?? text(performer.full_name)
    if (!name)
      return []

    const performerSlug = pathSegment(performer.slug) ?? pathSegment(performer.id)
    return [{
      name,
      url: performerSlug ? `${THE_PORN_DB_WEB_ORIGIN}/performers/${performerSlug}` : undefined,
      thumb: firstImage(performer.thumbnail, performer.face, performer.image, ...records(performer.posters).map(image => image.url))?.url,
      sex: parseActorSex(text(record(performer.extras)?.gender)),
    }]
  })
  const directors = records(scene.directors).flatMap((director) => {
    const name = text(director.name)
    return name ? [{ name }] : []
  })
  const tags = records(scene.tags).flatMap((tag) => {
    const name = text(tag.name)
    return name ? [{ name }] : []
  })
  const poster = sizedImage(scene.posters) ?? firstImage(scene.poster, scene.poster_image)
  const landscape = sizedImage(scene.background) ?? firstImage(scene.image)
  const back = sizedImage(scene.background_back) ?? firstImage(scene.back_image)
  const media = firstImage(record(scene.media)?.url)
  const fanart = [...new Set([landscape?.url, back?.url, media?.url].filter(url => url !== undefined))].map(url => ({ url }))

  return {
    kind: 'movie',
    uniqueIds: [{ type: 'theporndb', value: id, default: true }],
    code: text(scene.sku) ?? text(scene.external_id),
    title: text(scene.title),
    plot: text(scene.description),
    premiered: date?.length === 10 ? date : undefined,
    year: date?.slice(0, 4),
    runtime: typeof duration === 'number' && Number.isFinite(duration) && duration > 0
      ? Math.max(1, Math.round(duration / 60))
      : undefined,
    directors: directors.length ? directors : undefined,
    studios: siteName ? [{ name: siteName, url: webUrl(site?.url)?.href }] : undefined,
    actors: actors.length ? actors : undefined,
    tags: tags.length ? tags : undefined,
    links: parseLinks(scene.url, siteName, scene.links),
    trailer: webUrl(scene.trailer)?.href,
    art: poster || landscape || fanart.length ? { poster, landscape, fanart: fanart.length ? fanart : undefined } : undefined,
  }
}

function toResult(movie: NfoMovie, scene: Record<string, unknown>, id: string, category: ThePornDBCategory): MovieSourceResult {
  const slug = pathSegment(scene.slug) ?? id
  return {
    movie,
    provider: {
      id: 'ThePornDB',
      name: 'ThePornDB',
      baseUrl: THE_PORN_DB_WEB_ORIGIN,
      detailUrl: `${THE_PORN_DB_WEB_ORIGIN}/${category}/${slug}`,
    },
    sources: ['ThePornDB'],
  }
}

export function parseThePornDBMovie(
  payload: unknown,
  category: ThePornDBCategory,
  hash: string,
): MovieSourceResult | undefined {
  const data = unwrapThePornDBData(payload)
  if (data === null)
    return undefined

  const scene = record(data)
  const id = pathSegment(scene?.id)
  if (!scene || !id)
    throw new Error('ThePornDB 响应格式无效')

  const matchingHash = records(scene.hashes).find(item => item.type === 'OSHASH' && text(item.hash)?.toLowerCase() === hash)
  if ('hashes' in scene && !matchingHash)
    return undefined

  return toResult(toMovie(scene, id, scene.duration ?? matchingHash?.duration), scene, id, category)
}

export function parseThePornDBMovieByCode(
  payload: unknown,
  code: string,
  duration?: number,
): MovieSourceResult | undefined {
  const data = unwrapThePornDBData(payload)
  if (data === null)
    return undefined
  if (!Array.isArray(data))
    throw new TypeError('ThePornDB 响应格式无效')

  const candidates = records(data).flatMap((scene) => {
    const id = pathSegment(scene.id)
    if (!id || scene.deleted || scene.deleted_at)
      return []
    const externalId = text(scene.external_id)
    const externalCode = parseMovieCode(externalId) ? externalId : undefined
    return [{
      id,
      scene: { ...scene, external_id: externalCode },
      codes: [text(scene.sku), externalCode],
      titles: [text(scene.title), text(scene.slug)],
      fingerprintDurations: records(scene.hashes).map(hash => hash.duration),
    }]
  })
  const match = matchMovieCode(code, candidates, duration)
  if (!match)
    return undefined
  const movie = withFallbackJavId(toMovie(match.scene, match.id, match.seconds), code)
  return toResult(movie, match.scene, match.id, 'jav')
}
