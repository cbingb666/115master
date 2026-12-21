import type { Share } from '@115master/drive115'
import type {
  ArtworkHandle,
  BatchMergeSite,
  BatchMergeSitePayload,
  BatchMergeState,
  MovieSourceResult,
  TmdbQuery,
} from '@115master/movie-source'
import type { GallerySite } from '../preferences'
import type { GalleryImage, GalleryResult, SourceContext, SourceOptions } from './types'
import {
  createJavBusClient,
  createJavDBClient,
  createOriginChallengeGuard,
  createStashDBClient,
  createThePornDBClient,
  createTmdbClient,
  extractOnlineArtworkHandles,
  filterAvailablePayload,
  loadStrictLocalNfo,
  resolveBatchMerge,
  ScraperError,
} from '@115master/movie-source'
import { withMovieCache } from '@115master/movie-source/cache'
import { createMemoryDataCache } from '@115master/shared'
import { createGalleryApiTransport, createGalleryHtmlTransport, toDriveNfoFile } from '@/adapters/movieSource'
import { readThePornDB } from '@/preferences/thePornDB'
import { tmdbToken } from '@/preferences/tmdb'
import { getFilesItemParent } from '@/utils/filesItem'
import { userSettings } from '@/utils/userSettings'
import { failureReason } from '../failure'
import { createDirectory } from './directory'
import { createIO, sourceClock } from './io'
import { galleryPortraitLimit, SourceError } from './types'

export { createOriginVerificationState } from './types'
export type { GalleryImage, GalleryMeta, GalleryRead, GalleryRequest, GalleryResult, OriginVerificationState, SourceContext, SourceOptions } from './types'

const GALLERY_MEMORY_CACHE_MAX_ENTRIES = 512
const GALLERY_MEMORY_CACHE_TTL_MS = 30 * 60 * 1000
const GALLERY_MEMORY_NEGATIVE_TTL_MS = 5 * 60 * 1000

interface Row {
  stage?: string
  deadline: number
  resolved?: BatchMergeSitePayload<SourceContext>
  mergeState: BatchMergeState<SourceContext>
  failure?: SourceError
  pending?: { signal: AbortSignal, promise: Promise<GalleryResult> }
}

function toGalleryImage(handle: ArtworkHandle<SourceContext>): GalleryImage {
  return {
    id: handle.id,
    source: handle.source,
    online: handle.online,
    load: ctx => handle.load ? handle.load(ctx) as Promise<Blob | null> : Promise.resolve(null),
  }
}

function toSourceError(cause: unknown): SourceError {
  if (cause instanceof SourceError)
    return cause
  if (cause instanceof ScraperError) {
    if (cause.code === 'ambiguous')
      return new SourceError('ambiguous', cause.retryAt, cause.reason)
    if (cause.kind === 'incomplete')
      return new SourceError('incomplete', cause.retryAt, cause.reason)
    if (cause.code === 'challenge' || cause.kind === 'verification')
      return new SourceError('unavailable', cause.retryAt, cause.reason, 'verification')
    if (cause.kind === 'redirect')
      return new SourceError('unavailable', cause.retryAt, cause.reason, 'redirect')
    if (cause.httpStatus !== undefined)
      return new SourceError('unavailable', cause.retryAt, failureReason({ status: cause.httpStatus }))
    return new SourceError('unavailable', cause.retryAt, cause.reason ?? failureReason(cause))
  }
  return new SourceError('unavailable', undefined, failureReason(cause))
}

function failureDetail(stage: string, failure: SourceError) {
  if (failure.reason)
    return failure.reason
  if (failure.retryAt)
    return '请求过于频繁，正在等待恢复'
  if (failure.status === 'ambiguous')
    return stage === 'NFO' ? '同名资料存在冲突，无法确认对应文件' : '无法确认唯一匹配的影片编号'
  if (failure.status === 'incomplete')
    return stage === 'NFO' ? '目录或本地资料不完整，无法确认对应文件' : '返回的影片资料不完整'
  return '资料不可用，无法确认返回内容是否符合要求'
}

function toGalleryResult(payload: BatchMergeSitePayload<SourceContext>, failure?: SourceError, stage = 'NFO'): GalleryResult {
  const status = failure?.status ?? 'ready'
  const poster = payload.poster ? toGalleryImage(payload.poster) : undefined
  const stills = payload.stills.map(toGalleryImage)
  const portraits = payload.portraits.map(toGalleryImage)
  const actorPortraits = new Map<string, GalleryImage>()
  for (const handle of payload.portraits) {
    if (handle.actor && !actorPortraits.has(handle.actor))
      actorPortraits.set(handle.actor, toGalleryImage(handle))
  }
  const sources = payload.result?.sources
  return {
    meta: {
      status,
      detail: failure ? `${stage} · ${failureDetail(stage, failure)}` : undefined,
      movie: payload.result?.movie,
      source: sources?.length ? sources.join(' · ') : undefined,
      sources,
      actorPortraits: actorPortraits.size ? actorPortraits : undefined,
      stills,
      retryAt: failure?.retryAt,
    },
    portraits,
    confirmed: !failure,
    status: failure ? 'unavailable' : undefined,
    stills,
    poster,
  }
}

export function createGallerySources(options: SourceOptions) {
  const { permission, cid } = options
  const { preferences } = permission
  const lifetime = new AbortController()
  const clock = sourceClock()
  const io = createIO(lifetime.signal, clock, permission.invalidate, options.verification)
  const challengeGuard = createOriginChallengeGuard(io.verification)
  const directory = createDirectory(options, io, clock)
  /** 长廊第三方在线数据仅驻留纯内存，撤权（lifetime / permission.signal 中止）即刻清空不落盘。 */
  const memoryCache = createMemoryDataCache({
    maxEntries: GALLERY_MEMORY_CACHE_MAX_ENTRIES,
    signal: lifetime.signal,
  })
  const rows = new Map<string, Row>()

  function dispose() {
    permission.signal.removeEventListener('abort', dispose)
    lifetime.abort()
    rows.clear()
    directory.clear()
  }
  if (permission.signal.aborted)
    dispose()
  else
    permission.signal.addEventListener('abort', dispose, { once: true })

  function wrapOnlineArtwork(site: GallerySite, result: MovieSourceResult): BatchMergeSitePayload<SourceContext> {
    const artwork = extractOnlineArtworkHandles<SourceContext>(result, {
      source: site.name,
      origin: site.origin,
      allowedImageOrigins: site.images,
      portraitLimit: galleryPortraitLimit,
      createHandle(role, id, url, actor) {
        const image = io.image(site.name, id, role === 'fanart' ? 'still' : 'poster', url)
        return {
          id: image.id,
          role,
          actor,
          source: site.name,
          online: true,
          url,
          load: image.load,
        }
      },
    })
    return {
      result: { ...result, artwork },
      poster: artwork.poster,
      stills: artwork.stills,
      portraits: artwork.portraits,
    }
  }

  async function resolveSite(
    site: GallerySite,
    query: string | TmdbQuery,
    duration: number | undefined,
    ctx: SourceContext,
  ): Promise<BatchMergeSitePayload<SourceContext> | undefined> {
    const cacheOptions = {
      cache: memoryCache,
      ttlMs: GALLERY_MEMORY_CACHE_TTL_MS,
      negativeTtlMs: GALLERY_MEMORY_NEGATIVE_TTL_MS,
    }

    if (site.name === 'JavBus' || site.name === 'JavDB') {
      if (!site.origin.startsWith('https://') || new URL(site.origin).origin !== site.origin)
        throw new SourceError('unavailable', undefined, '来源地址无效，仅支持标准 HTTPS 主站地址')
      if (typeof query !== 'string')
        return undefined
      const transport = createGalleryHtmlTransport(ctx, io)
      const client = withMovieCache(
        site.name === 'JavBus'
          ? createJavBusClient({ baseUrl: site.origin, transport, allowRedirect: false, challengeGuard })
          : createJavDBClient({ baseUrl: site.origin, transport, allowRedirect: false }),
        cacheOptions,
      )
      const data = await client.lookup({ code: query }, { signal: ctx.signal, strict: true, retry: ctx.retry })
      return data ? wrapOnlineArtwork(site, data) : undefined
    }

    let failure: unknown
    const transport = createGalleryApiTransport(site, ctx, io, (error) => {
      failure = error
    })

    let lookupPromise: Promise<MovieSourceResult | undefined> | undefined
    if (site.name === 'TMDB') {
      if (typeof query === 'string' || !site.configId)
        return undefined
      const configId = site.configId
      const client = withMovieCache(createTmdbClient({ getToken: () => tmdbToken(configId), transport }), cacheOptions)
      lookupPromise = client.lookup({ tmdb: query }, { signal: ctx.signal, strict: true, retry: ctx.retry })
    }
    else if (site.name === 'StashDB') {
      const config = userSettings.value.stashDB
      if (!config.apiKey || !site.origin.startsWith('https://') || new URL(config.endpoint).origin !== site.origin)
        throw new SourceError('unavailable', undefined, '请在「影片外部源」检查配置并重新启用此来源')
      if (typeof query !== 'string')
        return undefined
      const client = withMovieCache(createStashDBClient(config, transport), cacheOptions)
      lookupPromise = client.lookup({ code: query, duration }, { signal: ctx.signal, strict: true, retry: ctx.retry })
    }
    else if (site.name === 'ThePornDB') {
      const config = readThePornDB()
      if (!config?.apiKey)
        throw new SourceError('unavailable', undefined, '请在「影片外部源」检查配置并重新启用此来源')
      if (typeof query !== 'string')
        return undefined
      const client = withMovieCache(createThePornDBClient(config.apiKey, transport), cacheOptions)
      lookupPromise = client.lookup({ code: query, duration }, { signal: ctx.signal, strict: true, retry: ctx.retry })
    }

    if (!lookupPromise)
      return undefined

    const data = await lookupPromise.catch(() => {
      ctx.signal.throwIfAborted()
      throw failure ?? new SourceError('unavailable', undefined, '未能解析返回的资料，请检查「影片外部源」中的配置')
    })
    return data ? wrapOnlineArtwork(site, data) : undefined
  }

  async function lookup(video: Share.Entity.FileItem, ctx: SourceContext, row: Row): Promise<BatchMergeSitePayload<SourceContext>> {
    const sites: BatchMergeSite<SourceContext>[] = preferences.sites.map(site => ({
      id: site.name,
      resolve: (query, context) => resolveSite(site, query, video.play_long, context),
    }))

    try {
      return await resolveBatchMerge({
        filename: video.n,
        enableNfo: preferences.nfo,
        enableOnline: preferences.online,
        sites,
        signal: ctx.signal,
        bad: ctx.bad,
        state: row.mergeState,
        loadLocal: async () => {
          const files = await directory.get(ctx)
          ctx.signal.throwIfAborted()
          /** 播放历史缺少文件更新时间。只接受父目录中标识与播放码都吻合的当前文件。 */
          const current = options.history
            ? files.find(file => file.fid === video.fid && file.pc === video.pc && file.n === video.n && (!video.sha || video.sha === file.sha))
            : video
          if (!current)
            throw new SourceError('incomplete')

          const loaded = await loadStrictLocalNfo(
            toDriveNfoFile(current),
            files.map(toDriveNfoFile),
            ctx,
            {
              readNfoBytes: (nfoFile, context) => io.file(context, nfoFile.raw, 'nfo'),
              createImageHandle(role, target, actor) {
                const image = io.image('NFO', target.raw.fid, role === 'fanart' ? 'still' : 'poster', target.raw)
                return {
                  id: image.id,
                  role,
                  actor,
                  source: 'NFO',
                  online: false,
                  load: image.load,
                }
              },
              portraitLimit: galleryPortraitLimit,
            },
          )
          ctx.signal.throwIfAborted()
          return loaded
        },
      }, ctx)
    }
    finally {
      row.stage = row.mergeState.stage
    }
  }

  async function resolve(
    video: Share.Entity.FileItem,
    context: SourceContext,
    overrides?: Pick<SourceContext, 'retry' | 'bad'>,
  ): Promise<GalleryResult> {
    const signal = AbortSignal.any([lifetime.signal, context.signal])
    signal.throwIfAborted()
    if (!permission.uid || video.iv !== 1 || getFilesItemParent(video) !== cid)
      return toGalleryResult({ stills: [], portraits: [] }, new SourceError('incomplete'))

    const ctx = overrides ? { ...context, ...overrides } : context
    const key = JSON.stringify([video.fid, video.n, video.sha, video.tu, video.s, video.play_long])
    const row: Row = rows.get(key) ?? {
      deadline: clock.now() + 10000,
      mergeState: { stage: 'NFO', online: new Map() },
    }
    rows.set(key, row)
    if (row.pending && !row.pending.signal.aborted)
      return row.pending.promise
    if (row.resolved && !ctx.bad?.size && !row.failure)
      return toGalleryResult(row.resolved)
    if (ctx.retry && !row.pending && (!row.failure?.retryAt || row.failure.retryAt <= Date.now())) {
      row.deadline = clock.now() + 10000
      row.failure = undefined
    }
    if (row.failure)
      return toGalleryResult(filterAvailablePayload(row.mergeState.local ?? { stills: [], portraits: [] }, ctx.bad), row.failure, row.stage)

    const promise = clock.within(row.deadline, signal, active => lookup(video, { ...ctx, signal: active }, row))
      .then((payload) => {
        signal.throwIfAborted()
        row.resolved = payload
        return toGalleryResult(payload)
      })
      .catch((cause: unknown) => {
        signal.throwIfAborted()
        row.failure = toSourceError(cause)
        return toGalleryResult(filterAvailablePayload(row.mergeState.local ?? { stills: [], portraits: [] }, ctx.bad), row.failure, row.stage)
      })
      .finally(() => {
        if (row.pending?.signal === signal)
          row.pending = undefined
      })
    row.pending = { signal, promise }
    return promise
  }

  return { resolve, pause: clock.pause, dispose }
}
