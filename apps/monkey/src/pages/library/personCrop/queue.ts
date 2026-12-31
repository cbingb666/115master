import { IMAGE_CACHE_NAMESPACES, imageCache } from '@/utils/cache'
import Detector from './detector.worker?worker&inline'

export interface CoverMeta {
  revision?: string
  crop?: { version: number, position: number }
}

export interface CoverImage {
  key: string
  blob: Blob
  meta?: CoverMeta
}

interface Job extends CoverImage {
  aspect: number
  listeners: Set<(position: number) => void>
  position?: number
  preview?: number
}

const version = 5
const pending = new Map<string, Job>()
let worker: Worker | undefined
let running: Job | undefined
let timer: ReturnType<typeof setTimeout> | undefined
let idle: number | undefined
let releaseWorker: ReturnType<typeof setTimeout> | undefined
let deadline: ReturnType<typeof setTimeout> | undefined
let retryAt = 0
let listening = false

function validPosition(value: number) {
  return Number.isInteger(value) && value >= 0 && value <= 100
}

function cancelStart() {
  clearTimeout(timer)
  timer = undefined
  if (idle !== undefined)
    cancelIdleCallback(idle)
  idle = undefined
}

export function resetPersonCrops() {
  pending.clear()
  running = undefined
  cancelStart()
  clearTimeout(releaseWorker)
  clearTimeout(deadline)
  worker?.terminate()
  worker = undefined
}

function unavailable() {
  retryAt = Date.now() + 5 * 60_000
  resetPersonCrops()
}

function schedule(delay: number) {
  if (running || timer !== undefined || idle !== undefined || !pending.size)
    return
  timer = setTimeout(() => {
    timer = undefined
    if (typeof requestIdleCallback === 'function')
      idle = requestIdleCallback(start)
    else
      start()
  }, delay)
}

function start() {
  idle = undefined
  if (document.hidden)
    return resetPersonCrops()
  const job = pending.values().next().value
  if (!job)
    return
  pending.delete(job.key)
  running = job
  clearTimeout(releaseWorker)
  const started = performance.now()
  try {
    worker ??= new Detector()
    worker.onerror = worker.onmessageerror = () => {
      if (running === job)
        unavailable()
    }
    worker.onmessage = async ({ data }: MessageEvent<number | { preview: number } | 'unreadable' | 'unavailable'>) => {
      if (running !== job)
        return
      if (data && typeof data === 'object' && validPosition(data.preview)) {
        job.preview = data.preview
        for (const listener of job.listeners)
          listener(data.preview)
        return
      }
      if (data === 'unavailable')
        return unavailable()
      if (typeof data === 'number' && validPosition(data)) {
        job.position = data
        for (const listener of job.listeners)
          listener(data)
        job.listeners.clear()
        await imageCache.updateMeta<CoverMeta>(IMAGE_CACHE_NAMESPACES.remote, job.key, (meta) => {
          if (running !== job || meta?.revision !== job.meta?.revision)
            return
          return { ...meta, crop: { version, position: data } }
        }).catch(() => {})
      }
      if (running !== job)
        return
      clearTimeout(deadline)
      running = undefined
      releaseWorker = setTimeout(() => {
        worker?.terminate()
        worker = undefined
      }, 15_000)
      // 慢设备按实际耗时延长间隔，首个任务可能包含下载权重的时间。
      schedule(Math.max(160, Math.min(1000, (performance.now() - started) * 8)))
    }
    deadline = setTimeout(unavailable, 10_000)
    worker.postMessage({ blob: job.blob, aspect: job.aspect })
  }
  catch {
    unavailable()
  }
}

/** 返回已有裁切位置，后台检测完成后通知仍可见的封面。 */
export function getPersonCrop(
  image: CoverImage,
  aspect: number,
  onPosition: (position: number) => void,
  onCleanup: (release: () => void) => void,
) {
  const crop = image.meta?.crop
  const valid = crop && validPosition(crop.position)
  if (valid && crop.version === version)
    return crop.position
  /** 版本 4 已为人脸选过位置，重算期间沿用它，避免短暂跳回右裁。 */
  const initial = valid && crop.version === 4 ? crop.position : 100
  // 本地模拟页没有准备权重时保持离线，不启动 Worker。
  if (import.meta.env.DEV && import.meta.env.VITE_LOCAL_FACE_MODEL === '')
    return initial
  if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function' || document.hidden || Date.now() < retryAt)
    return initial
  if (!listening) {
    listening = true
    imageCache.onClear(resetPersonCrops)
    document.addEventListener('visibilitychange', () => {
      if (document.hidden)
        resetPersonCrops()
    })
  }
  const { key } = image
  let job = running?.key === key && running.meta?.revision === image.meta?.revision ? running : pending.get(key)
  if (!job || job.meta?.revision !== image.meta?.revision) {
    const bytes = [...pending.values()].reduce((total, entry) => total + entry.blob.size, image.blob.size)
    if (pending.size >= 24 || bytes > 12 * 1024 * 1024)
      return initial
    job = { ...image, listeners: new Set(), aspect }
    pending.set(key, job)
  }
  if (job.position !== undefined)
    return job.position
  const listener = (position: number) => onPosition(position)
  job.listeners.add(listener)
  onCleanup(() => {
    job.listeners.delete(listener)
    if (!job.listeners.size && pending.get(key) === job) {
      pending.delete(key)
      if (!pending.size)
        cancelStart()
    }
  })
  schedule(300)
  return job.preview ?? initial
}
