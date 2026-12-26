import type { MediaRecordArtwork } from '@115master/media-library'
import type { LibraryFilm } from './model'
import { filterTrustedImageOriginUrl } from '@115master/movie-source'
import { resolveConfiguredSources } from '@115master/movie-source/service'
import { shallowRef, watch } from 'vue'
import { getEffectiveHostMovieConfigSnapshot } from '@/adapters/movieSource/service'
import { GalleryReadError, onlineArtworkPool } from '@/gallery/media/read'
import { historySessionSignal } from '@/pages/video/data/historyAccount'
import { IMAGE_CACHE_NAMESPACES, IMAGE_CACHE_TTL_MS, imageCache } from '@/utils/cache'

export type ArtworkKind = 'poster' | 'backdrop'

export interface ArtworkCandidate extends MediaRecordArtwork {
  mediaKey: string
  code?: string
  kind: ArtworkKind
}

export function trustedArtwork(film: LibraryFilm, kind: ArtworkKind, artwork: MediaRecordArtwork): ArtworkCandidate | undefined {
  const source = resolveConfiguredSources(getEffectiveHostMovieConfigSnapshot()).find(source => source.id === artwork.source)
  const url = source && filterTrustedImageOriginUrl(artwork.url, source.allowedImageOrigins)
  if (!source || !url)
    return
  const stored = artwork.referer && URL.canParse(artwork.referer) ? new URL(artwork.referer) : undefined
  const defaultReferer = source.id === 'JavDB' || source.id === 'JavBus' ? `${source.origin}/` : undefined
  const referer = stored?.origin === source.origin && !stored.username && !stored.password
    ? stored.href
    : defaultReferer
  return { mediaKey: film.mediaKey, code: film.code, kind, source: source.id, url, referer }
}

type ArtworkResult = { kind: 'ready', blob: Blob } | { kind: 'missing' | 'unavailable' }

const jobs = new Map<string, {
  controller: AbortController
  users: number
  result: Promise<ArtworkResult>
}>()
const failures = new Map<string, { until: number, result: ArtworkResult }>()

function rememberFailure(key: string, result: ArtworkResult, until: number) {
  failures.delete(key)
  failures.set(key, { until, result })
  if (failures.size > 512)
    failures.delete(failures.keys().next().value!)
  return result
}

async function loadArtwork(candidate: ArtworkCandidate, key: string, interactive: boolean, signal: AbortSignal): Promise<ArtworkResult> {
  try {
    const hit = await imageCache.get(IMAGE_CACHE_NAMESPACES.remote, key)
    signal.throwIfAborted()
    if (hit)
      return { kind: 'ready', blob: hit.blob }
    const failure = failures.get(key)
    if (failure && failure.until > Date.now())
      return failure.result

    const { bytes, headers } = await onlineArtworkPool.read({
      url: candidate.url,
      referer: candidate.referer,
      online: true,
      kind: 'poster',
      interactive,
    }, candidate.mediaKey, signal)
    const blob = new Blob([bytes], { type: headers.get('content-type') ?? '' })
    if (typeof createImageBitmap !== 'function')
      return { kind: 'unavailable' }
    const decoded = await onlineArtworkPool.decode(signal, async () => {
      try {
        const bitmap = await createImageBitmap(blob)
        bitmap.close()
        return true
      }
      catch (error) {
        if (error instanceof DOMException && error.name === 'InvalidStateError')
          return false
        throw error
      }
    })
    signal.throwIfAborted()
    if (!decoded)
      return rememberFailure(key, { kind: 'missing' }, Date.now() + 30 * 60_000)
    await imageCache.set(IMAGE_CACHE_NAMESPACES.remote, key, blob, { ttlMs: IMAGE_CACHE_TTL_MS })
    return { kind: 'ready', blob }
  }
  catch (error) {
    signal.throwIfAborted()
    if (error instanceof GalleryReadError) {
      if (error.status === 404 || error.status === 410)
        return rememberFailure(key, { kind: 'missing' }, Date.now() + 30 * 60_000)
      if (error.retryAt)
        return rememberFailure(key, { kind: 'unavailable' }, error.retryAt)
    }
    return rememberFailure(key, { kind: 'unavailable' }, Date.now() + 30_000)
  }
}

export function acquireArtwork(candidate: ArtworkCandidate, interactive: boolean) {
  const key = `movie-artwork:${JSON.stringify([candidate.url, candidate.referer])}`
  let job = jobs.get(key)
  if (!job) {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, historySessionSignal.value])
    const result = loadArtwork(candidate, key, interactive, signal).finally(() => {
      if (jobs.get(key)?.controller === controller)
        jobs.delete(key)
    })
    job = { controller, result, users: 0 }
    jobs.set(key, job)
  }
  const active = job
  active.users++
  return {
    result: active.result,
    release() {
      if (--active.users === 0 && jobs.get(key) === active) {
        jobs.delete(key)
        active.controller.abort()
      }
    },
  }
}

export function useLibraryArtwork(
  film: () => LibraryFilm | undefined,
  kind: ArtworkKind,
  visible: () => boolean,
  interactive = false,
) {
  const src = shallowRef<string>()
  const pending = shallowRef(false)
  const canFallback = shallowRef(false)
  const key = () => {
    const current = film()
    if (!current)
      return
    // 非番号片继续沿用现有图片来源。
    if (current.mediaType !== 'jav')
      return JSON.stringify([current.mediaKey, kind === 'backdrop' ? current.backdropUrl || current.posterUrl : current.posterUrl])
    const record = current.record
    const artwork = kind === 'backdrop' ? record?.backdrop ?? record?.poster : record?.poster
    return JSON.stringify([current.mediaKey, undefined, artwork && trustedArtwork(current, kind, artwork)])
  }
  watch([key, visible, historySessionSignal], ([identity, inView], _, onCleanup) => {
    pending.value = false
    canFallback.value = false
    const [, direct, candidate] = identity
      ? JSON.parse(identity) as [string, string | null, ArtworkCandidate | undefined]
      : []
    if (direct) {
      src.value = direct
      return
    }
    src.value = undefined
    if (!identity)
      return
    if (!candidate) {
      canFallback.value = true
      return
    }
    if (!inView)
      return
    pending.value = true
    const request = acquireArtwork(candidate, interactive)
    let active = true
    let url: string | undefined
    onCleanup(() => {
      active = false
      request.release()
      if (url)
        URL.revokeObjectURL(url)
    })
    void request.result.then((result) => {
      if (!active)
        return
      if (result.kind === 'ready')
        src.value = url = URL.createObjectURL(result.blob)
      canFallback.value = result.kind === 'missing'
      pending.value = false
    }, () => {
      if (active)
        pending.value = false
    })
  }, { immediate: true, flush: 'sync' })
  return { src, pending, canFallback }
}
