import type { ArtworkHandle, MovieSourceArtwork, MovieSourceId, MovieSourceResult, TmdbQuery } from '../model/types.ts'
import { identifyStrictMovieCode } from '../identify/index.ts'
import { tmdbQuery } from '../identify/tmdbQuery.ts'
import { isScraperError, ScraperError } from '../model/errors.ts'
import { getMovieTmdbIds } from '../model/nfo.ts'
import { filterAllowedAssetUrl, filterTrustedImageOriginUrl, normalizeArtworkId } from '../providers/shared.ts'
import { mergeNfoMovie } from './merge.ts'

export const DEFAULT_PORTRAIT_LIMIT = 3

export interface OnlineArtworkExtractorOptions<Ctx> {
  source: MovieSourceId
  origin: string
  allowedImageOrigins: readonly string[]
  portraitLimit?: number
  createHandle: (role: 'poster' | 'fanart' | 'actor', id: string, url: string, actor?: string) => ArtworkHandle<Ctx>
}

/** 从统一 MovieSourceResult 提取受图床白名单约束的按需懒加载配图句柄（供长廊与影库批量消费）。 */
export function extractOnlineArtworkHandles<Ctx>(
  result: MovieSourceResult,
  options: OnlineArtworkExtractorOptions<Ctx>,
): MovieSourceArtwork<Ctx> {
  const { source, origin, allowedImageOrigins, portraitLimit = DEFAULT_PORTRAIT_LIMIT, createHandle } = options
  const isJavSite = source === 'JavBus' || source === 'JavDB'
  const filterUrl = (raw: string | undefined, portrait = false) => isJavSite
    ? filterAllowedAssetUrl(raw, origin, allowedImageOrigins, portrait)
    : filterTrustedImageOriginUrl(raw, allowedImageOrigins)

  const rawPoster = isJavSite ? result.movie.art?.landscape?.url : result.movie.art?.poster?.url
  const posterUrl = filterUrl(rawPoster, false)
  const poster = posterUrl ? createHandle('poster', posterUrl, posterUrl) : undefined

  const stillsMap = new Map<string, string>()
  const posterNormId = posterUrl ? (isJavSite ? normalizeArtworkId(posterUrl) : posterUrl) : undefined
  for (const item of result.movie.art?.fanart ?? []) {
    const url = filterUrl(item.url, false) ?? (isJavSite ? filterUrl(item.preview, false) : undefined)
    if (!url)
      continue
    const dedupId = isJavSite ? normalizeArtworkId(url) : url
    if (!stillsMap.has(dedupId) && (!posterNormId || posterNormId !== dedupId))
      stillsMap.set(dedupId, url)
  }

  const portraits: ArtworkHandle<Ctx>[] = []
  const actors = result.movie.actors ?? []
  for (let index = 0; index < actors.length && index < portraitLimit; index++) {
    const actor = actors[index]!
    const thumbUrl = filterUrl(actor.thumb, true)
    if (thumbUrl)
      portraits.push(createHandle('actor', thumbUrl, thumbUrl, actor.name))
  }

  return {
    poster,
    stills: [...stillsMap.entries()].map(([id, url]) => createHandle('fanart', id, url)),
    portraits,
  }
}

export interface BatchMergeSite<Ctx> {
  id: MovieSourceId
  resolve: (query: string | TmdbQuery, ctx: Ctx) => Promise<BatchMergeSitePayload<Ctx> | undefined>
}

export interface BatchMergeSitePayload<Ctx> {
  result?: MovieSourceResult<Ctx>
  poster?: ArtworkHandle<Ctx>
  stills: ArtworkHandle<Ctx>[]
  portraits: ArtworkHandle<Ctx>[]
}

export interface BatchMergeState<Ctx> {
  stage: string
  local?: BatchMergeSitePayload<Ctx>
  online: Map<MovieSourceId, BatchMergeSitePayload<Ctx>>
}

export interface BatchMergeOptions<Ctx> {
  filename: string
  enableNfo: boolean
  enableOnline: boolean
  sites: readonly BatchMergeSite<Ctx>[]
  signal: AbortSignal
  bad?: ReadonlySet<string>
  state: BatchMergeState<Ctx>
  loadLocal: () => Promise<BatchMergeSitePayload<Ctx>>
}

export function filterAvailablePayload<Ctx>(
  payload: BatchMergeSitePayload<Ctx>,
  bad?: ReadonlySet<string>,
): BatchMergeSitePayload<Ctx> {
  if (!bad?.size)
    return payload
  return {
    result: payload.result,
    poster: payload.poster && !bad.has(payload.poster.id) ? payload.poster : undefined,
    stills: payload.stills.filter(image => !bad.has(image.id)),
    portraits: payload.portraits.filter(image => !bad.has(image.id)),
  }
}

/**
 * 批量合并编排器（供 Space 长廊与未来影库）：
 * - 本地 NFO 优先；本地已有剧照直接短路
 * - 严格编号 + TMDB 识别；绝不触发 OSHASH
 * - 本地 NFO 与线上源字段级合并，完整保留标准 NfoMovie
 * - JavBus 验证阻塞或 TMDB 查询失败时继续尝试后续已授权来源
 * - 坏图重查按 bad 集合剔除后必要时切源
 */
export async function resolveBatchMerge<Ctx>(
  options: BatchMergeOptions<Ctx>,
  ctx: Ctx,
): Promise<BatchMergeSitePayload<Ctx>> {
  const { filename, enableNfo, enableOnline, sites, signal, bad, state, loadLocal } = options

  if (enableNfo && !state.local) {
    state.stage = 'NFO'
    state.local = await loadLocal()
    signal.throwIfAborted()
  }

  const local = filterAvailablePayload(state.local ?? { stills: [], portraits: [] }, bad)
  if (local.stills.length || !enableOnline)
    return local

  state.stage = '文件名'
  let code: string | undefined
  let codeFailure: unknown
  try {
    code = identifyStrictMovieCode(filename)
  }
  catch (error) {
    codeFailure = error
  }

  const localTmdbIds = local.result ? getMovieTmdbIds(local.result.movie) : []
  let first: BatchMergeSitePayload<Ctx> | undefined
  let blocked: { stage: string, error: unknown } | undefined

  for (const site of sites) {
    signal.throwIfAborted()
    const query: string | TmdbQuery | undefined = site.id === 'TMDB'
      ? tmdbQuery(filename, localTmdbIds)
      : code
    if (!query)
      continue

    state.stage = site.id
    let cached = state.online.get(site.id)
    if (!cached) {
      try {
        cached = (await site.resolve(query, ctx)) ?? { stills: [], portraits: [] }
      }
      catch (error) {
        signal.throwIfAborted()
        if (site.id === 'TMDB') {
          blocked ??= {
            stage: site.id,
            error: error instanceof ScraperError ? error : new ScraperError('network', 'TMDB 查询失败', { reason: 'TMDB 查询失败', cause: error }),
          }
          continue
        }
        if (isScraperError(error, 'challenge') || (error instanceof Error && 'kind' in error && error.kind === 'verification')) {
          blocked ??= { stage: site.id, error }
          continue
        }
        throw error
      }
      signal.throwIfAborted()
      state.online.set(site.id, cached)
    }

    const art = filterAvailablePayload(cached, bad)
    const mergedMovie = mergeNfoMovie(local.result?.movie, art.result?.movie)
    const mergedSources = local.result && art.result
      ? [...new Set([...local.result.sources, ...art.result.sources])]
      : (local.result?.sources ?? art.result?.sources ?? [])
    const mergedPortraits = local.result?.movie.actors?.length ? local.portraits : art.portraits
    const combinedResult: MovieSourceResult<Ctx> | undefined = mergedMovie
      ? {
          movie: mergedMovie,
          provider: local.result?.provider ?? art.result!.provider,
          sources: mergedSources,
          extra: local.result?.extra ?? art.result?.extra,
          artwork: {
            poster: local.poster ?? art.poster,
            stills: art.stills,
            portraits: mergedPortraits,
          },
        }
      : undefined
    const combined: BatchMergeSitePayload<Ctx> = {
      result: combinedResult,
      poster: local.poster ?? art.poster,
      stills: art.stills,
      portraits: mergedPortraits,
    }

    if (art.stills.length || (art.result && (site.id !== 'JavDB' || !bad?.size)))
      return combined
    if (!first && art.result)
      first = combined
  }

  if (first)
    return first
  if (blocked) {
    state.stage = blocked.stage
    throw blocked.error
  }
  if (codeFailure)
    throw codeFailure
  return local
}
