import type { GalleryRead, GalleryResponse } from './read'
import type { HlsOpenOptions } from '@/utils/clipper/io/HlsIO'
import { image } from '@115master/utils'
import { Parser } from 'm3u8-parser'
import { DecoderFlowError } from '@/utils/clipper/DecoderFlowError'
import { HlsIO } from '@/utils/clipper/io/HlsIO'
import { M3U8ClipperNew } from '@/utils/clipper/m3u8Clipper'
import { GalleryReadError } from './read'

export function frameTargets(duration: number, missing: number) {
  const fractions = [[], [20], [20, 80], [20, 40, 80], [20, 40, 60, 80], [20, 35, 50, 65, 80]]
  return fractions[missing].map(percent => duration * percent / 100)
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

async function transcode(master: string, read: GalleryRead) {
  const response = await read({
    url: playbackUrl(master, master),
    kind: 'source',
    init: { credentials: 'same-origin' },
    limit: 128 * 1024,
  })
  const text = new TextDecoder().decode(response.bytes).trim()
  if (!text.startsWith('#EXTM3U'))
    throw new NoTranscode()
  const parser = new Parser()
  parser.push(text)
  parser.end()
  const qualities = ['3G', '360P', 'SD', '标清', '480P', 'HD', '高清', '720P', 'UD', '超清', '1080P', 'BD', '4K']
  const rank = (name: unknown) => qualities.indexOf(String(name).toUpperCase())
  const variants = (parser.manifest.playlists ?? [])
    .filter(item => rank(item.attributes.NAME) >= 0)
    .sort((a, b) => rank(a.attributes.NAME) - rank(b.attributes.NAME))
  if (!variants.length)
    throw new NoTranscode()
  return playbackUrl(variants[0].uri, master)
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
      pending = this.read({ url: playbackUrl(url, this.info.url), signal, range: { start, end }, kind: 'segment' })
      this.ranges.set(key, pending)
    }
    const result = await pending
    signal?.throwIfAborted()
    const length = Number(result.headers.get('content-range')?.split('/')[1])
    if (total !== undefined && total !== length)
      throw new GalleryReadError('range')
    this.lengths.set(url, length)
    return new Response(result.bytes, { status: result.status, headers: result.headers })
  }

  override destroy() {
    super.destroy()
    this.ranges.clear()
    this.lengths.clear()
  }

  protected override async readPlaylist({ url }: HlsOpenOptions, signal: AbortSignal) {
    const { bytes } = await this.read({ url, signal, kind: 'playlist', limit: 512 * 1024 })
    return new TextDecoder().decode(bytes)
  }
}

export interface GalleryFrame {
  time: number
  blob: Blob
  fingerprint: string
}

async function encode(frame: VideoFrame, time: number, signal: AbortSignal): Promise<GalleryFrame> {
  try {
    signal.throwIfAborted()
    const { width, height } = image.resize(frame.displayWidth, frame.displayHeight, 720, 720)
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d')
    if (!context)
      throw new Error('无法绘制视频帧')
    context.drawImage(frame, 0, 0, width, height)
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.86 })
    const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
    signal.throwIfAborted()
    return { time, blob, fingerprint: new Uint8Array(digest).join('.') }
  }
  finally {
    frame.close()
  }
}

export async function openFrames(master: string, read: GalleryRead, signal: AbortSignal) {
  const url = await transcode(master, read)
  const io = new GalleryHlsIO(read)
  const clipper = new M3U8ClipperNew({ url, timelineMode: 'segment' }, io)
  try {
    await clipper.open(signal)
    if (!(io.duration > 0) || !Number.isFinite(io.duration)
      || io.segments.some(segment => segment.key || segment.map || segment.byterange)) {
      throw new NoTranscode()
    }
    return {
      duration: io.duration,
      async capture(time: number, next: GalleryRead, active: AbortSignal) {
        active.throwIfAborted()
        io.read = next
        await io.calibrateSegment(time, active)
        active.throwIfAborted()
        try {
          let result = await clipper.seek(time, false, 0, undefined, active)
          /** 清单边界可能晚于最后一个 PTS，目标的下一帧已在后一个分片。 */
          const boundary = io.readSegment(time).endTime
          if (!result && boundary < io.duration) {
            await io.calibrateSegment(boundary, active)
            result = await clipper.seek(boundary, false, 0, undefined, active)
          }
          if (!result)
            throw new Error('未取得视频帧')
          return encode(result.videoFrame, result.frameTime, active)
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
