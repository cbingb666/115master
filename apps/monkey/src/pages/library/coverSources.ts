import type { LibraryFilm, LibraryVersion } from './model'
import { watch } from 'vue'
import { historySessionSignal } from '@/pages/video/data/historyAccount'
import { createScheduler } from '@/utils/scheduler'

type CoverVersion = LibraryVersion & { pickCode: string }

export function coverVersion(film: LibraryFilm): CoverVersion | undefined {
  const canCapture = (version: LibraryVersion | undefined): version is CoverVersion =>
    version?.presence === 'present' && !!version.pickCode
  return canCapture(film.defaultVersion) ? film.defaultVersion : film.versions.find(canCapture)
}

export function coverFrameKey(mediaKey: string, version: CoverVersion) {
  return JSON.stringify([
    mediaKey,
    version.fileUid,
    version.pickCode,
    version.sha1,
    version.sizeBytes,
    version.modifiedAtMs,
  ])
}

const frameJobs = new Map<string, {
  controller: AbortController
  result: Promise<Blob | undefined>
  users: number
}>()
const scheduleCapture = createScheduler(1)
const frames = new Map<string, Blob>()
const failedFrames = new Set<string>()

watch(historySessionSignal, () => {
  for (const job of frameJobs.values())
    job.controller.abort()
  frameJobs.clear()
  frames.clear()
  failedFrames.clear()
}, { flush: 'sync' })

export function acquireCoverFrame(key: string, version: CoverVersion) {
  const cached = frames.get(key)
  if (cached) {
    frames.delete(key)
    frames.set(key, cached)
    return { result: Promise.resolve(cached), release() {} }
  }
  if (failedFrames.has(key))
    return { result: Promise.resolve(undefined), release() {} }

  let job = frameJobs.get(key)
  if (!job) {
    const controller = new AbortController()
    const session = historySessionSignal.value
    const signal = AbortSignal.any([controller.signal, session])
    const result = scheduleCapture(async () => {
      const { captureLibraryCover } = await import('./coverFrames')
      signal.throwIfAborted()
      return captureLibraryCover(version, signal, session)
    }, signal).catch(() => undefined).then((blob) => {
      if (signal.aborted)
        return
      if (blob) {
        frames.set(key, blob)
        if (frames.size > 48)
          frames.delete(frames.keys().next().value!)
      }
      else {
        failedFrames.add(key)
        if (failedFrames.size > 512)
          failedFrames.delete(failedFrames.values().next().value!)
      }
      return blob
    }).finally(() => {
      if (frameJobs.get(key)?.controller === controller)
        frameJobs.delete(key)
    })
    job = { controller, result, users: 0 }
    frameJobs.set(key, job)
  }

  const active = job
  active.users++
  return {
    result: active.result,
    release() {
      if (--active.users === 0 && frameJobs.get(key) === active) {
        frameJobs.delete(key)
        active.controller.abort()
      }
    },
  }
}
