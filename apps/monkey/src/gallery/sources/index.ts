import type { Share } from '@115master/drive115'
import type { Artwork, GalleryResult, Movie, SourceContext, SourceOptions } from './types'
import { getFilesItemParent } from '@/utils/filesItem'
import { tmdbQuery, withoutTmdbId } from '@/utils/tmdbQuery'
import { failureReason } from '../failure'
import { databaseSource } from './database'
import { createDirectory } from './directory'
import { createIO, sourceClock } from './io'
import { localSource } from './local'
import { identify, onlineSource } from './online'
import { SourceError } from './types'

export { createOriginVerificationState } from './types'
export type { GalleryImage, GalleryMeta, GalleryRead, GalleryRequest, GalleryResult, OriginVerificationState, SourceContext, SourceOptions } from './types'

interface Row {
  stage?: string
  deadline: number
  resolved?: Artwork
  local?: Artwork
  online: Map<string, Artwork>
  failure?: SourceError
  pending?: { signal: AbortSignal, promise: Promise<GalleryResult> }
}

function merge(local?: Movie, remote?: Movie): Movie | undefined {
  if (!local || !remote)
    return local ?? remote
  return {
    source: `NFO · ${remote.source}`,
    actors: local.actors?.length ? local.actors : remote.actors,
    title: local.title ?? remote.title,
    year: local.year ?? remote.year,
    genres: local.genres ?? remote.genres,
    rating: local.rating ?? remote.rating,
    plot: local.plot ?? remote.plot,
  }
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

function result(art: Artwork, failure?: SourceError, stage = 'NFO'): GalleryResult {
  const status = failure?.status ?? 'ready'
  return {
    meta: { status, detail: failure ? `${stage} · ${failureDetail(stage, failure)}` : undefined, movie: art.movie, stills: art.stills, retryAt: failure?.retryAt },
    portraits: art.movie?.actors?.flatMap(actor => actor.portrait ?? []),
    confirmed: !failure,
    status: failure ? 'unavailable' : undefined,
    stills: art.stills,
    poster: art.poster,
  }
}

function available(art: Artwork, bad?: ReadonlySet<string>): Artwork {
  if (!bad?.size)
    return art
  return {
    movie: art.movie,
    poster: art.poster && !bad.has(art.poster.id) ? art.poster : undefined,
    stills: art.stills.filter(image => !bad.has(image.id)),
  }
}

export function createGallerySources(options: SourceOptions) {
  const { permission, cid } = options
  const { preferences } = permission
  const lifetime = new AbortController()
  const clock = sourceClock()
  const io = createIO(lifetime.signal, clock, permission.invalidate, options.verification)
  const directory = createDirectory(options, io, clock)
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

  async function lookup(video: Share.Entity.FileItem, ctx: SourceContext, row: Row) {
    if (preferences.nfo && !row.local) {
      row.stage = 'NFO'
      const files = await directory.get(ctx)
      ctx.signal.throwIfAborted()
      /** 播放历史缺少文件更新时间。只接受父目录中标识与播放码都吻合的当前文件。 */
      const current = options.history
        ? files.find(file => file.fid === video.fid && file.pc === video.pc && file.n === video.n && (!video.sha || video.sha === file.sha))
        : video
      if (!current)
        throw new SourceError('incomplete')
      const art = await localSource(current, files, ctx, io)
      ctx.signal.throwIfAborted()
      row.local = art
    }
    const local = available(row.local ?? { stills: [] }, ctx.bad)
    if (local.stills.length || !preferences.online)
      return local
    row.stage = '文件名'
    let code: string | undefined
    let codeFailure: unknown
    try {
      code = identify(withoutTmdbId(video.n))
    }
    catch (error) {
      codeFailure = error
    }
    let first: Artwork | undefined
    let blocked: { stage: string, error: SourceError } | undefined
    for (const site of preferences.sites) {
      ctx.signal.throwIfAborted()
      const query = site.name === 'TMDB' ? tmdbQuery(video.n, local.movie?.tmdbIds) : code
      if (!query)
        continue
      row.stage = site.name
      let cached = row.online.get(site.name)
      if (!cached) {
        try {
          cached = typeof query === 'string' && (site.name === 'JavDB' || site.name === 'JavBus')
            ? await onlineSource(site, query, ctx, io)
            : await databaseSource(site, query, video.play_long, ctx, io)
        }
        catch (error) {
          ctx.signal.throwIfAborted()
          if (site.name === 'TMDB') {
            blocked ??= { stage: site.name, error: error instanceof SourceError ? error : new SourceError('unavailable', undefined, 'TMDB 查询失败') }
            continue
          }
          if (error instanceof SourceError && error.kind === 'verification') {
            blocked ??= { stage: site.name, error }
            continue
          }
          throw error
        }
        ctx.signal.throwIfAborted()
        row.online.set(site.name, cached)
      }
      const art = available(cached, ctx.bad)
      const combined = { movie: merge(local.movie, art.movie), poster: local.poster ?? art.poster, stills: art.stills }
      if (art.stills.length || (art.movie && (site.name !== 'JavDB' || !ctx.bad?.size)))
        return combined
      if (!first && art.movie)
        first = combined
    }
    if (first)
      return first
    if (blocked) {
      row.stage = blocked.stage
      throw blocked.error
    }
    if (codeFailure)
      throw codeFailure
    return local
  }

  async function resolve(video: Share.Entity.FileItem, context: SourceContext, overrides?: Pick<SourceContext, 'retry' | 'bad'>): Promise<GalleryResult> {
    const signal = AbortSignal.any([lifetime.signal, context.signal])
    signal.throwIfAborted()
    if (!permission.uid || video.iv !== 1 || getFilesItemParent(video) !== cid)
      return result({ stills: [] }, new SourceError('incomplete'))
    const ctx = overrides ? { ...context, ...overrides } : context
    const key = JSON.stringify([video.fid, video.n, video.sha, video.tu, video.s, video.play_long])
    const row: Row = rows.get(key) ?? { deadline: clock.now() + 10000, online: new Map() }
    rows.set(key, row)
    if (row.pending && !row.pending.signal.aborted)
      return row.pending.promise
    if (row.resolved && !ctx.bad?.size && !row.failure)
      return result(row.resolved)
    if (ctx.retry && !row.pending && (!row.failure?.retryAt || row.failure.retryAt <= Date.now())) {
      row.deadline = clock.now() + 10000
      row.failure = undefined
    }
    if (row.failure)
      return result(available(row.local ?? { stills: [] }, ctx.bad), row.failure, row.stage)
    const promise = clock.within(row.deadline, signal, active => lookup(video, { ...ctx, signal: active }, row))
      .then((art) => {
        signal.throwIfAborted()
        row.resolved = art
        return result(art)
      })
      .catch((cause: unknown) => {
        signal.throwIfAborted()
        row.failure = cause instanceof SourceError ? cause : new SourceError('unavailable', undefined, failureReason(cause))
        return result(available(row.local ?? { stills: [] }, ctx.bad), row.failure, row.stage)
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
