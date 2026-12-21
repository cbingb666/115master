import type { GalleryRead, GalleryResponse } from './read'
import type { GallerySources } from './types'
import type { HlsOpenOptions } from '@/utils/clipper/io/HlsIO'
import { Api, Core } from '@115master/drive115'
import { calculateVideoCoverTimes } from '@/hooks/useVideoCover/cache'
import { encodeVideoCover, generateVideoCoverRaw } from '@/hooks/useVideoCover/encode'
import { DecoderFlowError } from '@/utils/clipper/DecoderFlowError'
import { HlsIO } from '@/utils/clipper/io/HlsIO'
import { M3U8ClipperNew } from '@/utils/clipper/m3u8Clipper'
import { GalleryReadError } from './read'

function percentages(missing: number) {
  const fractions = [[], [20], [20, 80], [20, 40, 80], [20, 40, 60, 80], [20, 35, 50, 65, 80]]
  return fractions[missing]
}

export function frameTargets(duration: number, missing: number) {
  return percentages(missing).map(percent => duration * percent / 100)
}

/** 文件时长决定缓存键，清单时长决定解码位置。仅首帧沿用卡片的整秒键。 */
export function frameRequests(duration: number, missing: number) {
  return percentages(missing).map(percent => ({
    percent,
    seekTime: percent === 20 ? calculateVideoCoverTimes(duration, 1)[0] : duration * percent / 100,
  }))
}

export class NoTranscode extends Error {}

function playbackUrl(value: string, base: string) {
  const url = new URL(value, base)
  if (import.meta.env.DEV && url.hostname === '127.0.0.1' && url.origin === globalThis.location?.origin)
    return url.href
  if (url.protocol !== 'https:' || url.username || url.password || url.port
    || !/^(?:(?:[\w-]+\.)*115vod\.com|(?:cpats01\.)?115\.com|v\.anxia\.com)$/.test(url.hostname)) {
    throw new GalleryReadError('unsafe')
  }
  return url.href
}

async function transcode(master: string, read: GalleryRead, signal: AbortSignal, code: string, sources?: GallerySources) {
  const url = playbackUrl(master, master)
  async function load(active: AbortSignal) {
    try {
      const { bytes, headers, status } = await read({
        url,
        kind: 'source',
        signal: active,
        init: { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' } },
      })
      return Api.VideoApi.parseM3u8Response(new Response(bytes, { headers, status }), url, active)
    }
    catch (error) {
      if (!(error instanceof GalleryReadError && error.status && [401, 405, 429].includes(error.status)))
        throw error
      const headers = new Headers()
      if (error.retryAfter)
        headers.set('Retry-After', error.retryAfter)
      return Api.VideoApi.parseM3u8Response(new Response(null, { status: error.status, headers }), url, active)
    }
  }
  const variants = await (sources ? sources(code, signal, load) : load(signal)).catch((error) => {
    if (error instanceof Core.Drive115Error && error.code === Core.Drive115ErrorCode.DecodeError)
      throw new NoTranscode()
    throw error
  })
  const quality = (item: Api.VideoApi.Model.M3u8Item) => {
    const name = item.name.toUpperCase()
    if (name === '4K')
      return 2160
    if (/^(?:360|480|720|1080)P$/.test(name))
      return Number.parseInt(name)
    return item.quality
  }
  const lowest = variants.filter(item => quality(item) > 0 && quality(item) < 9999)
    .sort((a, b) => quality(a) - quality(b))[0]
    ?? variants.find(item => item.quality === 9999 && /\.m3u8$/i.test(new URL(item.url, url).pathname))
  if (!lowest)
    throw new NoTranscode()
  return playbackUrl(lowest.url, url)
}

/** 分片只在可见行的取样期间复用。交给解复用器的副本可能被转移。 */
class GalleryHlsIO extends HlsIO {
  private lengths = new Map<string, number>()
  private ranges = new Map<string, Promise<GalleryResponse>>()

  constructor(public read: GalleryRead) {
    super()
  }

  override async fetchBufferRange(url: string, start: number, end?: number, signal?: AbortSignal) {
    signal?.throwIfAborted()
    if (end === undefined || !this.info)
      throw new GalleryReadError('range')
    const total = this.lengths.get(url)
    if (total !== undefined)
      end = Math.min(end, total - 1)
    const key = JSON.stringify([url, start])
    let pending = this.ranges.get(key)
    if (!pending) {
      /** 解码器拿到目标帧会取消预读。只撤掉还在读的块，保留已完成的响应和 HTTP 错误。 */
      const discard = () => this.ranges.delete(key)
      pending = this.read({ url: playbackUrl(url, this.info.url), signal, range: { start, end }, kind: 'segment' })
        .finally(() => signal?.removeEventListener('abort', discard))
      signal?.addEventListener('abort', discard, { once: true })
      this.ranges.set(key, pending)
    }
    const result = await pending
    signal?.throwIfAborted()
    const contentRange = result.headers.get('content-range')
    if (contentRange !== null) {
      const length = Number(contentRange.split('/')[1])
      if (total !== undefined && total !== length)
        throw new GalleryReadError('range')
      this.lengths.set(url, length)
    }
    else if (total !== undefined && result.bytes.byteLength !== end - start + 1) {
      throw new GalleryReadError('range')
    }
    return new Response(result.bytes, { status: result.status, headers: result.headers })
  }

  override destroy() {
    super.destroy()
    this.ranges.clear()
    this.lengths.clear()
  }

  protected override async readPlaylist({ url }: HlsOpenOptions, signal: AbortSignal) {
    const { bytes } = await this.read({ url, signal, kind: 'playlist' })
    return new TextDecoder().decode(bytes)
  }
}

/** 长片直接读目标分片首帧。短片的多个时点落在同一分片时再精确定位。 */
async function captureAt(clipper: M3U8ClipperNew, time: number, signal: AbortSignal, firstFrame: boolean) {
  const io = clipper.hlsIo
  if (firstFrame)
    return generateVideoCoverRaw(clipper, time, signal)
  try {
    await io.calibrateSegment(time, signal)
  }
  catch (error) {
    signal.throwIfAborted()
    if (error instanceof GalleryReadError && (error.code !== 'http' || [401, 403, 429].includes(error.status ?? 0)))
      throw error
    return generateVideoCoverRaw(clipper, time, signal)
  }
  signal.throwIfAborted()
  let result = await clipper.seek(time, false, 0, undefined, signal)
  const boundary = io.readSegment(time).endTime
  if (!result && boundary < io.duration) {
    await io.calibrateSegment(boundary, signal)
    result = await clipper.seek(boundary, false, 0, undefined, signal)
  }
  if (!result)
    throw new Error('未取得视频帧')
  return encodeVideoCover(result, time, signal, 720)
}

export type FrameRequest = ReturnType<typeof frameRequests>[number]

export async function fingerprint(blob: Blob) {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return new Uint8Array(digest).join('.')
}

export async function openFrames(master: string, read: GalleryRead, signal: AbortSignal, code = '', sources?: GallerySources) {
  const url = await transcode(master, read, signal, code, sources)
  signal.throwIfAborted()
  const io = new GalleryHlsIO(read)
  const clipper = new M3U8ClipperNew({ url, timelineMode: 'segment' }, io)
  try {
    await clipper.open(signal)
    if (!(io.duration > 0) || !Number.isFinite(io.duration)
      || io.segments.some(segment => segment.key || segment.map || segment.byterange)) {
      throw new NoTranscode()
    }
    const targets = frameTargets(io.duration, 5)
    const firstFrame = new Set(targets.map(time => io.readSegment(time))).size === targets.length
    return {
      duration: io.duration,
      async capture(time: number, next: GalleryRead, active: AbortSignal) {
        active.throwIfAborted()
        io.read = next
        try {
          return await captureAt(clipper, time, active, firstFrame)
        }
        catch (error) {
          throw error instanceof DecoderFlowError.DataRead ? error.originalError : error
        }
      },
      close: () => clipper.destroy(),
    }
  }
  catch (error) {
    clipper.destroy()
    throw error
  }
}
