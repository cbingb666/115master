import type { Share } from '@115master/drive115'
import type { MediaRecordRow } from '@115master/media-library/legacy'
import type { ArtworkHandle } from '@115master/movie-source'
import type {
  BatchSessionItem,
  BatchSessionResult,
  MoviePermissionPort,
} from '@115master/movie-source/service'
import type { GalleryPermission } from '../preferences'
import type { SourceIO } from './io'
import type { GalleryImage, GalleryResult, SourceContext, SourceOptions } from './types'
import { loadStrictLocalNfo } from '@115master/movie-source'
import { formatMovieFailureDetail } from '@115master/movie-source/service'
import {
  createGalleryApiTransport,
  createGalleryHtmlTransport,
  hostMovieService,
  toDriveNfoFile,
} from '@/adapters/movieSource'
import { mediaRecordToGalleryResult } from '@/mediaLibrary/galleryBridge'
import { getFilesItemParent } from '@/utils/filesItem'
import { toConfiguredSource, toGallerySite } from '../preferences'
import { createDirectory } from './directory'
import { createIO, sourceClock } from './io'
import { galleryPortraitLimit, SourceError } from './types'

export { createOriginVerificationState } from './types'
export type { GalleryImage, GalleryMeta, GalleryRead, GalleryRequest, GalleryResult, OriginVerificationState, SourceContext, SourceOptions } from './types'

interface GalleryVideoItem extends BatchSessionItem {
  video: Share.Entity.FileItem
}

function toGalleryImage(handle: ArtworkHandle<SourceContext>): GalleryImage {
  return {
    id: handle.id,
    source: handle.source,
    online: handle.online,
    load: ctx => handle.load ? handle.load(ctx) as Promise<Blob | null> : Promise.resolve(null),
  }
}

function toPermissionPort(permission: GalleryPermission): MoviePermissionPort {
  return {
    uid: permission.uid,
    revision: permission.revision,
    signal: permission.signal,
    revoked: permission.revoked,
    invalidateOrigin: permission.invalidate,
    preferences: {
      nfo: permission.preferences.nfo,
      online: permission.preferences.online,
      sources: permission.preferences.sites.map(toConfiguredSource),
      categoryOrders: permission.preferences.categoryOrders,
      sourcePolicyVersion: permission.preferences.sourcePolicyVersion,
    },
  }
}

function toGalleryResult(result: BatchSessionResult<SourceContext>): GalleryResult {
  const { payload, failure, status, detail, retryAt, confirmed, category } = result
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
      category,
      detail,
      movie: payload.result?.movie,
      source: sources?.length ? sources.join(' · ') : undefined,
      sources,
      actorPortraits: actorPortraits.size ? actorPortraits : undefined,
      stills,
      retryAt,
    },
    portraits,
    confirmed,
    status: failure ? 'unavailable' : undefined,
    stills,
    poster,
  }
}

/** Space 长廊 115 目录/文件 IO 壳：所有批量刮削编排委托给 `@115master/movie-source/service`。 */
export function createGallerySources(options: SourceOptions) {
  const { permission, cid } = options
  const clock = sourceClock()
  let io!: SourceIO
  let directory!: ReturnType<typeof createDirectory>

  const session = hostMovieService.createBatchSession<SourceContext, GalleryVideoItem>({
    permission: toPermissionPort(permission),
    clock,
    verification: options.verification,
    rateLimiter: options.rateLimiter,
    circuitBreaker: options.circuitBreaker,
    portraitLimit: galleryPortraitLimit,
    isLocalFast: () => directory.isComplete(),
    localNfoWindowMs: options.localNfoWindowMs,
    onDispose: () => directory?.clear(),
    createHtmlTransport: (_source, ctx) => createGalleryHtmlTransport(ctx, io),
    createApiTransport: (source, ctx, onFailure) => createGalleryApiTransport(toGallerySite(source), ctx, io, onFailure),
    createOnlineArtworkHandle(source, role, id, url, actor, referer) {
      const image = io.image(source.id, id, role === 'fanart' ? 'still' : 'poster', url, referer)
      return {
        id: image.id,
        role,
        actor,
        source: source.id,
        online: true,
        url,
        ...(referer ? { referer } : {}),
        load: image.load,
      }
    },
    async loadLocal({ video }, ctx) {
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
  })

  io = createIO(session.signal, session.clock, permission.invalidate, session.verification)
  directory = createDirectory(options, io, session.clock)

  async function resolve(
    video: Share.Entity.FileItem,
    context: SourceContext,
    overrides?: Pick<SourceContext, 'retry' | 'bad'>,
  ): Promise<GalleryResult> {
    const signal = AbortSignal.any([session.signal, context.signal])
    signal.throwIfAborted()
    if (!permission.uid || video.iv !== 1 || getFilesItemParent(video) !== cid) {
      const failure = new SourceError('incomplete')
      return toGalleryResult({
        payload: { stills: [], portraits: [] },
        status: failure.status,
        confirmed: false,
        stage: 'NFO',
        failure,
        detail: `NFO · ${formatMovieFailureDetail('NFO', failure)}`,
      })
    }

    const item: GalleryVideoItem = {
      key: JSON.stringify([video.fid, video.n, video.sha, video.tu, video.s, video.play_long]),
      filename: video.n,
      ...(options.parentDirNames?.length ? { parentDirNames: options.parentDirNames } : {}),
      duration: video.play_long,
      video,
    }
    const result = await session.resolve(item, context, overrides)
    return toGalleryResult(result)
  }

  function updatePreferences(nextPermission: GalleryPermission) {
    return session.updatePreferences({
      nfo: nextPermission.preferences.nfo,
      online: nextPermission.preferences.online,
      sources: nextPermission.preferences.sites.map(toConfiguredSource),
      categoryOrders: nextPermission.preferences.categoryOrders,
      sourcePolicyVersion: nextPermission.preferences.sourcePolicyVersion,
    })
  }

  function fromMediaRecord(record: MediaRecordRow): GalleryResult {
    return mediaRecordToGalleryResult(record, io)
  }

  return { resolve, fromMediaRecord, updatePreferences, pause: session.pause, dispose: session.dispose }
}
