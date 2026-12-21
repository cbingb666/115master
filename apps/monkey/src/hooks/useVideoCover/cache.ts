import type { VideoCoverRaw } from '.'
import { videoCoverCache } from '@/utils/cache'
import { getCoverCacheGeneration } from './memory'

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
    const entry = await videoCoverCache.get(cacheKey(sha1, time)).catch(() => undefined)
    const cover = entry?.value
    if (cover?.seekTime === time && cover.blob instanceof Blob && cover.blob.size
      && Number.isFinite(cover.frameTime) && cover.frameTime >= 0
      && Number.isSafeInteger(cover.width) && cover.width > 0 && Number.isSafeInteger(cover.height) && cover.height > 0) {
      cached.set(time, cover)
    }
  }))
  return cached
}

export function saveVideoCover(sha1: string | undefined, cover: VideoCoverRaw, generation: number) {
  if (sha1 && generation === getCoverCacheGeneration())
    void videoCoverCache.set(cacheKey(sha1, cover.seekTime), cover).catch(() => {})
}
