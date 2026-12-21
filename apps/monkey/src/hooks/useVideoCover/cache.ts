import type { VideoCoverRaw } from '.'
import { IMAGE_CACHE_NAMESPACES, imageCache, VIDEO_COVER_CACHE_TTL_MS } from '@/utils/cache'
import { getCoverCacheGeneration } from './memory'

interface VideoCoverMeta {
  width: number
  height: number
  frameTime: number
  seekTime: number
}

function cacheKey(sha1: string, time: number) {
  return `${sha1}_${time}`
}

export function calculateVideoCoverTimes(duration: number, count: number) {
  const offset = duration / 5
  const range = duration - offset - offset
  return Array.from({ length: count }, (_, i) => Math.floor(offset + (range / count) * i))
}

export async function getVideoCoversFromCache(sha1: string | undefined, times: number[]) {
  const cached = new Map<number, VideoCoverRaw>()
  if (!sha1)
    return cached

  await Promise.all(Array.from(new Set(times), async (time) => {
    const entry = await imageCache.get<VideoCoverMeta>(IMAGE_CACHE_NAMESPACES.videoCover, cacheKey(sha1, time)).catch(() => undefined)
    const meta = entry?.meta
    if (entry && meta?.seekTime === time && entry.blob instanceof Blob && entry.blob.size
      && Number.isFinite(meta.frameTime) && meta.frameTime >= 0
      && Number.isSafeInteger(meta.width) && meta.width > 0 && Number.isSafeInteger(meta.height) && meta.height > 0) {
      cached.set(time, {
        blob: entry.blob,
        width: meta.width,
        height: meta.height,
        frameTime: meta.frameTime,
        seekTime: meta.seekTime,
      })
    }
  }))
  return cached
}

export function saveVideoCover(sha1: string | undefined, cover: VideoCoverRaw, generation: number) {
  if (sha1 && generation === getCoverCacheGeneration()) {
    const { blob, width, height, frameTime, seekTime } = cover
    void imageCache.set<VideoCoverMeta>(
      IMAGE_CACHE_NAMESPACES.videoCover,
      cacheKey(sha1, seekTime),
      blob,
      { ttlMs: VIDEO_COVER_CACHE_TTL_MS, meta: { width, height, frameTime, seekTime } },
    ).catch(() => {})
  }
}
