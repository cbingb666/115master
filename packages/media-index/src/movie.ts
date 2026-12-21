import type { MovieSourceResult, NfoMovie } from '@115master/movie-source'
import type {
  Art,
  Grant,
  Movie,
  Origin,
  Person,
  Rating,
  SourceId,
  SourceRecord,
} from './types.ts'

function toFiniteYear(value: string | number | undefined): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 1800 && value <= 2200)
    return value
  if (typeof value === 'string') {
    const match = /^\d{4}/.exec(value.trim())
    if (match) {
      const parsed = Number(match[0])
      if (parsed >= 1800 && parsed <= 2200)
        return parsed
    }
  }
  return null
}

function toSafeNonNegInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

/** 将标准 NfoMovie 投影为单来源规范化 Movie（缺失字段留 null / []）。 */
export function projectNfoMovie(raw: NfoMovie): Movie {
  const actors: Person[] = (raw.actors ?? []).map((actor, index) => ({
    name: actor.name,
    personId: null,
    role: actor.role ?? null,
    portrait: actor.thumb
      ? { kind: 'portrait', origin: 'remote', ref: actor.thumb, sort: index, actor: actor.name }
      : null,
  }))

  const ratings: Rating[] = (raw.ratings ?? [])
    .filter(r => Number.isFinite(r.value) && Number.isFinite(r.max) && r.max > 0)
    .map(r => ({
      source: r.name || 'default',
      value: r.value,
      max: r.max,
      votes: toSafeNonNegInt(r.votes),
    }))

  const ids: SourceId[] = (raw.uniqueIds ?? [])
    .filter(id => Boolean(id.value?.trim()))
    .map(id => ({
      namespace: id.type.trim().toLowerCase() || 'default',
      value: id.value.trim(),
    }))

  return {
    title: raw.title?.trim() || null,
    originalTitle: raw.originalTitle?.trim() || null,
    code: raw.code?.trim() || null,
    year: toFiniteYear(raw.year ?? raw.premiered),
    premiered: raw.premiered?.trim() || null,
    runtimeMin: toSafeNonNegInt(raw.runtime),
    plot: raw.plot?.trim() || raw.outline?.trim() || null,
    actors,
    directors: (raw.directors ?? []).map(d => d.name).filter(Boolean),
    studios: (raw.studios ?? []).map(s => s.name).filter(Boolean),
    genres: (raw.genres ?? []).map(g => g.name).filter(Boolean),
    tags: (raw.tags ?? []).map(t => t.name).filter(Boolean),
    series: raw.sets?.[0]?.name?.trim() || null,
    showTitle: raw.showTitle?.trim() || null,
    season: toSafeNonNegInt(raw.season),
    episode: toSafeNonNegInt(raw.episode),
    ratings,
    ids,
  }
}

/** 从 MovieSourceResult 提取安全图片引用（不存临时签名或二进制，保留可重建资源键）。 */
export function projectSourceArtwork(provider: string, result: MovieSourceResult): Art[] {
  const art: Art[] = []
  const posterUrl = result.movie.art?.landscape?.url ?? result.movie.art?.poster?.url
  if (posterUrl)
    art.push({ kind: 'poster', origin: provider, ref: posterUrl, sort: 0 })

  let stillSort = 0
  for (const item of result.movie.art?.fanart ?? []) {
    const ref = item.url || item.preview
    if (ref && ref !== posterUrl) {
      art.push({ kind: 'still', origin: provider, ref, sort: stillSort++ })
    }
  }

  let portraitSort = 0
  for (const actor of result.movie.actors ?? []) {
    if (actor.thumb) {
      art.push({ kind: 'portrait', origin: provider, ref: actor.thumb, sort: portraitSort++, actor: actor.name })
    }
  }
  return art
}

export interface ComposedMovieResult {
  movie: Movie | null
  art: Art[]
  provenance: Origin[]
  sourceKeys: string[]
}

const SCALAR_MOVIE_FIELDS = [
  'title',
  'originalTitle',
  'code',
  'year',
  'premiered',
  'runtimeMin',
  'plot',
  'series',
  'showTitle',
  'season',
  'episode',
] as const

const STRING_ARRAY_FIELDS = [
  'directors',
  'studios',
  'genres',
  'tags',
] as const

/**
 * 按有序授权快照合并单来源影片投影，并记录逐字段与数组成员的不可变 `Origin[]` 出处。
 * 严格遵循本地优先 + 缺失字段按序补齐 + ratings/ids 去重追加规则。
 */
export function composeSourcesWithProvenance(
  orderedSources: readonly SourceRecord[],
): ComposedMovieResult {
  const hits = orderedSources.filter(s => s.result === 'hit' && s.movie !== null)
  if (!hits.length) {
    /** 即使没有命中影片文本，本地图片仍可能存在 */
    const artOnly = orderedSources.flatMap(s => s.art)
    return {
      movie: null,
      art: artOnly,
      provenance: [],
      sourceKeys: orderedSources.map(s => s.sourceKey),
    }
  }

  const provenance: Origin[] = []
  const movie: Movie = {
    title: null,
    originalTitle: null,
    code: null,
    year: null,
    premiered: null,
    runtimeMin: null,
    plot: null,
    actors: [],
    directors: [],
    studios: [],
    genres: [],
    tags: [],
    series: null,
    showTitle: null,
    season: null,
    episode: null,
    ratings: [],
    ids: [],
  }

  for (const field of SCALAR_MOVIE_FIELDS) {
    for (const source of hits) {
      const value = source.movie![field]
      if (value !== null && value !== undefined) {
        ;(movie as unknown as Record<string, unknown>)[field] = value
        provenance.push({ field, sourceKey: source.sourceKey })
        break
      }
    }
  }

  for (const field of STRING_ARRAY_FIELDS) {
    for (const source of hits) {
      const list = source.movie![field]
      if (list.length > 0) {
        movie[field] = [...list]
        list.forEach((_, index) => {
          provenance.push({ field: `${field}[${index}]`, sourceKey: source.sourceKey })
        })
        break
      }
    }
  }

  for (const source of hits) {
    const actors = source.movie!.actors
    if (actors.length > 0) {
      movie.actors = actors.map(a => ({ ...a, portrait: a.portrait ? { ...a.portrait } : null }))
      actors.forEach((_, index) => {
        provenance.push({ field: `actors[${index}]`, sourceKey: source.sourceKey })
      })
      break
    }
  }

  const seenRatings = new Set<string>()
  for (const source of hits) {
    for (const rating of source.movie!.ratings) {
      const key = `${rating.source.toLowerCase()}:${rating.value}:${rating.max}`
      if (!seenRatings.has(key)) {
        seenRatings.add(key)
        const index = movie.ratings.length
        movie.ratings.push({ ...rating })
        provenance.push({ field: `ratings[${index}]`, sourceKey: source.sourceKey })
      }
    }
  }

  const seenIds = new Set<string>()
  for (const source of hits) {
    for (const id of source.movie!.ids) {
      const key = `${id.namespace.toLowerCase()}:${id.value}`
      if (!seenIds.has(key)) {
        seenIds.add(key)
        const index = movie.ids.length
        movie.ids.push({ ...id })
        provenance.push({ field: `ids[${index}]`, sourceKey: source.sourceKey })
      }
    }
  }

  /** 合成图片引用（保留所有来源的有序去重引用，读取时按 image 授权裁剪） */
  const art: Art[] = []
  const seenArt = new Set<string>()
  for (const source of orderedSources) {
    for (const item of source.art) {
      const key = `${item.kind}:${item.origin}:${item.ref}`
      if (!seenArt.has(key)) {
        seenArt.add(key)
        art.push({ ...item })
      }
    }
  }

  return {
    movie,
    art,
    provenance,
    sourceKeys: orderedSources.map(s => s.sourceKey),
  }
}

/**
 * 读取时按当前 `Grant[]` 复核并裁剪影片字段、出处与图片引用：
 * - 撤权来源的字段与数组成员被移除，数组路径重新连续编号
 * - 未授 `image` 的来源图片被过滤
 * - 仅剩空字段时返回 `movie: null`
 */
export function trimMovieByGrants(
  sourcesByKey: ReadonlyMap<string, SourceRecord>,
  sourceKeys: readonly string[],
  grants: readonly Grant[],
  localArt: readonly Art[] = [],
): { movie: Movie | null, art: Art[], provenance: Origin[] } {
  const grantMap = new Map(grants.map(g => [g.provider, g]))
  const findGrant = (provider: string) => provider === 'nfo' || provider === 'local'
    ? (grantMap.get('nfo') ?? grantMap.get('local'))
    : grantMap.get(provider)

  const allowedSources: SourceRecord[] = []
  for (const key of sourceKeys) {
    const rec = sourcesByKey.get(key)
    if (!rec)
      continue
    const grant = findGrant(rec.provider)
    if (!grant || !grant.browse)
      continue
    allowedSources.push(rec)
  }

  // 按当前 grant.order 排序重组（不因调序重扫网盘，且无法恢复已撤权来源）
  allowedSources.sort((a, b) => {
    const orderA = findGrant(a.provider)?.order ?? Number.MAX_SAFE_INTEGER
    const orderB = findGrant(b.provider)?.order ?? Number.MAX_SAFE_INTEGER
    return orderA - orderB
  })

  const composed = composeSourcesWithProvenance(allowedSources)
  const localGrant = grantMap.get('local') ?? grantMap.get('nfo')
  const allowLocalImage = Boolean(localGrant?.browse && localGrant?.image)

  const combinedArt: Art[] = []
  const seenArt = new Set<string>()
  if (allowLocalImage) {
    for (const item of localArt) {
      const key = `${item.kind}:${item.origin}:${item.ref}`
      if (!seenArt.has(key)) {
        seenArt.add(key)
        combinedArt.push({ ...item })
      }
    }
  }
  for (const item of composed.art) {
    const g = item.origin === 'local' ? localGrant : grantMap.get(item.origin)
    if (!g || !g.browse || !g.image)
      continue
    const key = `${item.kind}:${item.origin}:${item.ref}`
    if (!seenArt.has(key)) {
      seenArt.add(key)
      combinedArt.push({ ...item })
    }
  }

  return {
    movie: composed.movie,
    art: combinedArt,
    provenance: composed.provenance,
  }
}

/** 将规范化 Movie 逆向投影为标准 NfoMovie（供长廊卡片复用现有展示组件）。 */
export function movieToNfoMovie(movie: Movie): NfoMovie {
  return {
    kind: movie.episode !== null ? 'episodedetails' : 'movie',
    title: movie.title ?? undefined,
    originalTitle: movie.originalTitle ?? undefined,
    code: movie.code ?? undefined,
    year: movie.year !== null ? String(movie.year) : undefined,
    premiered: movie.premiered ?? undefined,
    runtime: movie.runtimeMin ?? undefined,
    plot: movie.plot ?? undefined,
    actors: movie.actors.map(a => ({
      name: a.name,
      role: a.role ?? undefined,
      thumb: a.portrait?.ref,
    })),
    directors: movie.directors.map(name => ({ name })),
    studios: movie.studios.map(name => ({ name })),
    genres: movie.genres.map(name => ({ name })),
    tags: movie.tags.map(name => ({ name })),
    sets: movie.series ? [{ name: movie.series }] : undefined,
    showTitle: movie.showTitle ?? undefined,
    season: movie.season ?? undefined,
    episode: movie.episode ?? undefined,
    ratings: movie.ratings.map(r => ({
      name: r.source,
      value: r.value,
      max: r.max,
      votes: r.votes ?? undefined,
    })),
    uniqueIds: movie.ids.map(id => ({
      type: id.namespace,
      value: id.value,
    })),
  }
}
