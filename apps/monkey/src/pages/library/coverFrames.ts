import type { LibraryVersion } from './model'
import type { GalleryRead } from '@/gallery/media/read'
import { image } from '@115master/utils'
import { openFrames } from '@/gallery/media/frames'
import { GalleryPool, GalleryReadError } from '@/gallery/media/read'
import { calculateVideoCoverTimes, getVideoCoversFromCache } from '@/hooks/useVideoCover/cache'
import { classifyDrive115Error } from '@/mediaLibrary/driveAdapter'
import { hlsSourceRequests } from '@/pages/video/data/videoSourceRequests'
import { drive115 } from '@/utils/drive115Instance'
import { createScheduler } from '@/utils/scheduler'

const pool = new GalleryPool()
const scheduleRead = createScheduler(1)
const minimumInterval = 1000
const minimumCooldown = 45 * 60_000
let nextRead = 0
let cooldownUntil = 0
let blockedSession: AbortSignal | undefined

function waitForRead(delay: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel)
      resolve()
    }, delay)
    function cancel() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', cancel, { once: true })
  })
}

function gatedRead<T>(load: () => Promise<T>, signal: AbortSignal, session: AbortSignal) {
  return scheduleRead(async () => {
    signal.throwIfAborted()
    const now = Date.now()
    if (blockedSession === session || now < cooldownUntil)
      throw new Error('封面截帧暂停')
    const sinceCooldown = cooldownUntil ? now - cooldownUntil : Infinity
    const recovery = sinceCooldown < 30 * 60_000 ? 4 : sinceCooldown < 60 * 60_000 ? 2 : 1
    const delay = nextRead - now
    if (delay > 0)
      await waitForRead(delay, signal)
    signal.throwIfAborted()
    nextRead = Date.now() + minimumInterval * recovery
    try {
      return await load()
    }
    catch (error) {
      const classified = classifyDrive115Error(error)
      const response = error as { status?: number, statusCode?: number, code?: number, errNo?: number, retryAfterMs?: number } | undefined
      if (classified.kind === 'auth' || classified.kind === 'captcha')
        blockedSession = session
      const retryAfter = error instanceof GalleryReadError ? error.retryAfter : undefined
      if (classified.rateLimited || [418, 429, 405].includes(Number(response?.statusCode ?? response?.status))
        || Number(response?.code ?? response?.errNo) === 770004) {
        const raw = response?.retryAfterMs
        const delay = retryAfter && /^\d+$/.test(retryAfter)
          ? Number(retryAfter) * 1000
          : Date.parse(retryAfter ?? '') - Date.now()
        cooldownUntil = Date.now() + Math.max(minimumCooldown, raw ?? 0, delay || 0)
      }
      throw error
    }
  }, signal)
}

export async function isUsableCoverFrame(blob: Blob) {
  const bitmap = await createImageBitmap(blob, { resizeWidth: 96, resizeHeight: 64, resizeQuality: 'high' })
  try {
    if (await image.isBlackFrame(bitmap))
      return false

    const width = 96
    const height = 64
    const canvas = new OffscreenCanvas(width, height)
    const ctx = canvas.getContext('2d')
    if (!ctx)
      return false
    ctx.drawImage(bitmap, 0, 0)
    const pixels = ctx.getImageData(0, 0, width, height).data
    const luma = new Float32Array(width * height)
    for (let i = 0; i < luma.length; i++)
      luma[i] = 0.2126 * pixels[i * 4]! + 0.7152 * pixels[i * 4 + 1]! + 0.0722 * pixels[i * 4 + 2]!

    let centralEdges = 0
    for (let y = 12; y < height - 12; y++) {
      for (let x = 10; x < width - 10; x++) {
        const i = y * width + x
        const laplacian = 4 * luma[i]! - luma[i - 1]! - luma[i + 1]! - luma[i - width]! - luma[i + width]!
        if (Math.abs(laplacian) >= 16)
          centralEdges++
      }
    }
    return centralEdges >= 60
  }
  finally {
    bitmap.close()
  }
}

export async function captureLibraryCover(
  version: LibraryVersion & { pickCode: string },
  signal: AbortSignal,
  session: AbortSignal,
): Promise<Blob | undefined> {
  if (typeof createImageBitmap === 'undefined' || typeof OffscreenCanvas === 'undefined')
    return
  const { pickCode, sha1, durationSec } = version
  if (sha1 && durationSec) {
    const times = calculateVideoCoverTimes(durationSec, 1)
    const cached = (await getVideoCoversFromCache(sha1, times)).get(times[0]!)
    signal.throwIfAborted()
    if (cached && await isUsableCoverFrame(cached.blob).catch(() => false))
      return cached.blob
  }

  if (typeof VideoDecoder === 'undefined')
    return

  const read: GalleryRead = (request) => {
    const active = request.signal ? AbortSignal.any([signal, request.signal]) : signal
    return gatedRead(() => pool.read(request, pickCode, active), active, session)
  }
  const master = new URL(drive115.video.getM3u8Url(pickCode), location.href).href
  const stream = await openFrames(master, read, signal, pickCode, (code, active) =>
    gatedRead(() => hlsSourceRequests.get(code, 'background', AbortSignal.any([active, AbortSignal.timeout(12_000)])), active, session))
  try {
    for (const fraction of [0.2, 0.4, 0.65]) {
      signal.throwIfAborted()
      const frame = await stream.capture(stream.duration * fraction, read, signal)
      if (await isUsableCoverFrame(frame.blob))
        return frame.blob
    }
  }
  finally {
    stream.close()
  }
}
