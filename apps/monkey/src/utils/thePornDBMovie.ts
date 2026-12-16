import type { Actor, NfoMovie } from './nfo'
import type { THE_PORN_DB_CATEGORIES } from './thePornDBApi'
import { matchMovieCode, parseMovieCode, withFallbackJavId } from './movieCodeMatch.ts'
import { parseActorSex, parseProductionDate } from './nfo.ts'

export type ThePornDBMovie = NfoMovie & {
  provider: { name: 'ThePornDB', baseUrl: string, detailUrl: string }
}

const BASE_URL = 'https://theporndb.net'
const IMAGE_ORIGINS = new Set([BASE_URL, 'https://cdn.theporndb.net', 'https://thumb.theporndb.net'])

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
    return
  const url = new URL(address)
  if (!url.username && !url.password)
    return url
}

function firstImage(...values: unknown[]) {
  for (const value of values) {
    const url = webUrl(value)
    if (url && IMAGE_ORIGINS.has(url.origin))
      return { url: url.href }
  }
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

export function parseThePornDBMovie(payload: unknown, category: typeof THE_PORN_DB_CATEGORIES[number], hash: string): ThePornDBMovie | undefined {
  const data = unwrapThePornDBData(payload)
  if (data === null)
    return

  const scene = record(data)
  const id = pathSegment(scene?.id)
  if (!scene || !id)
    throw new Error('ThePornDB 响应格式无效')

  const matchingHash = records(scene.hashes).find(item => item.type === 'OSHASH' && text(item.hash)?.toLowerCase() === hash)
  if ('hashes' in scene && !matchingHash)
    return

  return toMovie(scene, id, category, scene.duration ?? matchingHash?.duration)
}

export function parseThePornDBMovieByCode(payload: unknown, code: string, duration?: number): ThePornDBMovie | undefined {
  const data = unwrapThePornDBData(payload)
  if (data === null)
    return
  if (!Array.isArray(data))
    throw new Error('ThePornDB 响应格式无效')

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
  if (match)
    return withFallbackJavId(toMovie(match.scene, match.id, 'jav', match.seconds), code)
}

function toMovie(scene: Record<string, unknown>, id: string, category: typeof THE_PORN_DB_CATEGORIES[number], duration: unknown): ThePornDBMovie {
  const slug = pathSegment(scene.slug) ?? id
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
      url: performerSlug ? `${BASE_URL}/performers/${performerSlug}` : undefined,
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
    provider: { name: 'ThePornDB', baseUrl: BASE_URL, detailUrl: `${BASE_URL}/${category}/${slug}` },
  }
}
