import type { Actor, NfoMovie } from './nfo'
import { matchMovieCode, withFallbackJavId } from './movieCodeMatch'
import { parseActorSex, parseProductionDate } from './nfo'

export type StashDBMovie = NfoMovie & {
  provider: { name: 'StashDB', baseUrl: string, detailUrl: string }
}

const SCENE_FIELDS = `
  id
  deleted
  title
  code
  release_date
  production_date
  duration
  details
  director
  studio { id name }
  performers { as performer { id name gender images { url } } }
  tags { id name description }
  urls { url site { name } }
  images { url }
`

export const STASH_DB_MOVIE_QUERY = `
  query StashDBInfo($fingerprints: [[FingerprintQueryInput!]!]!) {
    findScenesBySceneFingerprints(fingerprints: $fingerprints) {
      ${SCENE_FIELDS}
      fingerprints { hash algorithm }
    }
  }
`

export const STASH_DB_CODE_QUERY = `
  query StashDBByCode($code: String!) {
    queryScenes(input: { code: { value: $code, modifier: EQUALS }, per_page: 15 }) {
      scenes { ...MovieScene }
    }
    byTitle: queryScenes(input: { title: $code, per_page: 15 }) {
      scenes { ...MovieScene }
    }
  }
  fragment MovieScene on Scene {
    ${SCENE_FIELDS}
    fingerprints { duration }
  }
`

function record(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value))
    return value as Record<string, unknown>
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() || undefined : undefined
}

function id(value: unknown): string | undefined {
  if (typeof value === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value))
    return value
}

function imageUrls(images: unknown, baseUrl: string) {
  return list(images).flatMap((image) => {
    const value = text(record(image)?.url)
    if (!value || !URL.canParse(value))
      return []
    const url = new URL(value)
    return (url.origin === baseUrl || (baseUrl === 'https://stashdb.org' && url.origin === 'https://cdn.stashdb.org')) && !url.username && !url.password
      ? [url.href]
      : []
  })
}

function parseLinks(urls: unknown): NfoMovie['links'] {
  const links = new Map<string, { name: string, url: string }>()
  for (const item of list(urls)) {
    const entry = record(item)
    const value = text(entry?.url)
    if (!value || !/^https?:\/\//i.test(value) || !URL.canParse(value))
      continue
    const url = new URL(value)
    if (url.username || url.password || links.has(url.href))
      continue
    links.set(url.href, { name: text(record(entry?.site)?.name) ?? url.hostname, url: url.href })
  }
  return links.size ? [...links.values()] : undefined
}

export function parseStashDBMovie(groups: unknown, hash: string, baseUrl: string): StashDBMovie | undefined {
  if (!Array.isArray(groups) || groups.length !== 1 || !Array.isArray(groups[0]))
    throw new Error('StashDB 响应格式无效')

  const scenes = list(groups[0]).flatMap((value) => {
    const scene = record(value)
    const sceneId = id(scene?.id)
    if (!sceneId || scene?.deleted !== false)
      return []
    const matches = list(scene.fingerprints).some((value) => {
      const fingerprint = record(value)
      return fingerprint?.algorithm === 'OSHASH' && text(fingerprint.hash)?.toLowerCase() === hash
    })
    return matches ? [{ scene, sceneId }] : []
  })
  if (scenes.length !== 1)
    return

  const { scene, sceneId } = scenes[0]!
  return toMovie(scene, sceneId, baseUrl)
}

export function parseStashDBMovieByCode(data: Record<string, unknown>, code: string, baseUrl: string, duration?: number): StashDBMovie | undefined {
  const byCode = record(data.queryScenes)?.scenes
  const byTitle = record(data.byTitle)?.scenes
  if (!Array.isArray(byCode) || !Array.isArray(byTitle))
    throw new Error('StashDB 响应格式无效')

  const candidates = [...byCode, ...byTitle].flatMap((value) => {
    const scene = record(value)
    const sceneId = id(scene?.id)
    if (!sceneId || scene?.deleted !== false)
      return []
    return [{
      id: sceneId,
      scene,
      codes: [text(scene.code)],
      titles: [text(scene.title)],
      fingerprintDurations: list(scene.fingerprints).map(item => record(item)?.duration),
    }]
  })
  const match = matchMovieCode(code, candidates, duration)
  if (match)
    return withFallbackJavId(toMovie({ ...match.scene, duration: match.seconds }, match.id, baseUrl), code)
}

function toMovie(scene: Record<string, unknown>, sceneId: string, baseUrl: string): StashDBMovie {
  const date = text(scene.release_date)?.match(/^(\d{4})(?:-\d{2}){0,2}$/)
  const director = text(scene.director)
  const studio = record(scene.studio)
  const studioId = id(studio?.id)
  const studioName = text(studio?.name)
  const actors = list(scene.performers).flatMap((value): Actor[] => {
    const appearance = record(value)
    const performer = record(appearance?.performer)
    const name = text(appearance?.as) ?? text(performer?.name)
    if (!name)
      return []

    const performerId = id(performer?.id)
    return [{
      name,
      url: performerId ? `${baseUrl}/performers/${performerId}` : undefined,
      thumb: imageUrls(performer?.images, baseUrl)[0],
      sex: parseActorSex(text(performer?.gender)),
    }]
  })
  const tags = list(scene.tags).flatMap((value) => {
    const tag = record(value)
    const name = text(tag?.name)
    if (!name)
      return []

    const tagId = id(tag?.id)
    return [{ name, url: tagId ? `${baseUrl}/tags/${tagId}` : undefined, description: text(tag?.description) }]
  })
  const fanart = [...new Set(imageUrls(scene.images, baseUrl))].map(url => ({ url }))
  return {
    kind: 'movie',
    uniqueIds: [{ type: 'stashdb', value: sceneId, default: true }],
    code: text(scene.code),
    title: text(scene.title),
    premiered: date?.[0].length === 10 ? date[0] : undefined,
    productionDate: parseProductionDate(text(scene.production_date)),
    year: date?.[1],
    runtime: typeof scene.duration === 'number' && Number.isSafeInteger(scene.duration) && scene.duration > 0
      ? Math.max(1, Math.round(scene.duration / 60))
      : undefined,
    plot: text(scene.details),
    directors: director ? [{ name: director }] : undefined,
    studios: studioName ? [{ name: studioName, url: studioId ? `${baseUrl}/studios/${studioId}` : undefined }] : undefined,
    actors: actors.length ? actors : undefined,
    tags: tags.length ? tags : undefined,
    links: parseLinks(scene.urls),
    art: fanart.length ? { fanart } : undefined,
    provider: { name: 'StashDB', baseUrl, detailUrl: `${baseUrl}/scenes/${sceneId}` },
  }
}
