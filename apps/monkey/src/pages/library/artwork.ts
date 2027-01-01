import type { MediaRecordArtwork } from '@115master/media-library'
import type { MovieSourceResult } from '@115master/movie-source'
import type { LibraryFilm } from './model'
import type { CoverImage, CoverMeta } from './personCrop/queue'
import { normalizeMovieCodeKey } from '@115master/movie-code'
import { filterTrustedImageOriginUrl, isScraperError, untilAbort } from '@115master/movie-source'
import { resolveConfiguredSources } from '@115master/movie-source/service'
import { shallowRef, watch } from 'vue'
import { getEffectiveHostMovieConfigSnapshot, isExternalArtworkUrl } from '@/adapters/movieSource/service'
import { GalleryReadError, onlineArtworkPool } from '@/gallery/media/read'
import { historySessionSignal } from '@/pages/video/data/historyAccount'
import { IMAGE_CACHE_NAMESPACES, IMAGE_CACHE_TTL_MS, imageCache } from '@/utils/cache'
import { randomUUID } from '@/utils/randomUUID'
import { getPersonCrop, resetPersonCrops } from './personCrop/queue'

export type ArtworkKind = 'poster' | 'backdrop'

export interface ArtworkCandidate extends MediaRecordArtwork {
  mediaKey: string
  code?: string
  kind: ArtworkKind
  localDemo?: true
}

export function trustedArtwork(film: Pick<LibraryFilm, 'mediaKey' | 'code'>, kind: ArtworkKind, artwork: MediaRecordArtwork): ArtworkCandidate | undefined {
  const identity = { mediaKey: film.mediaKey, code: film.code, kind }
  if (import.meta.env.DEV && location.hostname === '127.0.0.1' && URL.canParse(artwork.url, location.href)) {
    const demo = new URL(artwork.url, location.href)
    if (demo.origin === location.origin && demo.pathname.startsWith('/mock-assets/'))
      return { ...identity, url: demo.href, source: artwork.source, localDemo: true }
  }
  const source = resolveConfiguredSources(getEffectiveHostMovieConfigSnapshot()).find(source => source.id === artwork.source)
  const url = source && filterTrustedImageOriginUrl(artwork.url, source.allowedImageOrigins)
  if (!source || !url || !isExternalArtworkUrl(url))
    return
  const stored = artwork.referer && URL.canParse(artwork.referer) ? new URL(artwork.referer) : undefined
  const defaultReferer = source.id === 'JavDB' || source.id === 'JavBus' ? `${source.origin}/` : undefined
  const referer = stored?.origin === source.origin && !stored.username && !stored.password
    ? stored.href
    : defaultReferer
  return { ...identity, source: source.id, url, referer }
}

type ArtworkResult = ({ kind: 'ready' } & CoverImage) | { kind: 'missing' | 'unavailable' }

interface ArtworkJob<T> {
  controller: AbortController
  users: Set<() => boolean>
  result: Promise<T>
}

const jobs = new Map<string, ArtworkJob<ArtworkResult>>()
const repairs = new Map<string, ArtworkJob<ArtworkResult>>()
const lookups = new Map<string, ArtworkJob<MovieSourceResult | undefined>>()
const lookupAttempts = new Map<string, { until: number, result?: MovieSourceResult, pendingOrFailed?: boolean }>()
const failures = new Map<string, { until: number, result: ArtworkResult }>()

watch(historySessionSignal, () => {
  resetPersonCrops()
  failures.clear()
  lookupAttempts.clear()
}, { flush: 'sync' })

function remember<T>(entries: Map<string, T>, key: string, value: T) {
  entries.delete(key)
  entries.set(key, value)
  if (entries.size > 512)
    entries.delete(entries.keys().next().value!)
}

function rememberFailure(key: string, result: ArtworkResult, until: number) {
  remember(failures, key, { until, result })
  return result
}

async function loadArtwork(candidate: ArtworkCandidate, key: string, interactive: () => boolean, signal: AbortSignal): Promise<ArtworkResult> {
  try {
    const hit = await imageCache.get<CoverMeta>(IMAGE_CACHE_NAMESPACES.remote, key)
    signal.throwIfAborted()
    if (hit)
      return { kind: 'ready', key, blob: hit.blob, meta: hit.meta }
    const failure = failures.get(key)
    if (failure && failure.until > Date.now())
      return failure.result

    const { bytes, headers } = await onlineArtworkPool.read({
      url: candidate.url,
      referer: candidate.referer,
      online: !candidate.localDemo,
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
    const meta: CoverMeta = { revision: randomUUID() }
    await imageCache.set(IMAGE_CACHE_NAMESPACES.remote, key, blob, { ttlMs: IMAGE_CACHE_TTL_MS, meta })
    return { kind: 'ready', key, blob, meta }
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

function acquire<T>(
  entries: Map<string, ArtworkJob<T>>,
  key: string,
  interactive: () => boolean,
  load: (signal: AbortSignal, interactive: () => boolean) => Promise<T>,
) {
  let job = entries.get(key)
  if (!job || job.controller.signal.aborted) {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, historySessionSignal.value])
    const active: ArtworkJob<T> = {
      controller,
      users: new Set(),
      result: Promise.resolve().then(() => {
        signal.throwIfAborted()
        return load(signal, () => [...active.users].some(isInteractive => isInteractive()))
      }).finally(() => {
        if (entries.get(key) === active)
          entries.delete(key)
      }),
    }
    job = active
    entries.set(key, job)
    const cancel = () => {
      if (entries.get(key) === active)
        entries.delete(key)
    }
    signal.addEventListener('abort', cancel, { once: true })
    void active.result.finally(() => signal.removeEventListener('abort', cancel)).catch(() => {})
  }
  const active = job
  const subscriber = () => interactive()
  active.users.add(subscriber)
  return {
    result: active.result,
    release() {
      active.users.delete(subscriber)
      if (!active.users.size && entries.get(key) === active)
        active.controller.abort()
    },
  }
}

function artworkKey(candidate: ArtworkCandidate) {
  return `movie-artwork:${JSON.stringify([candidate.url, candidate.referer])}`
}

/** 候选尚未入库，仅读取当前来源的海报，不触发影片资料修复或补抓。 */
export async function readCandidatePoster(record: NonNullable<LibraryFilm['record']>, signal: AbortSignal) {
  const candidate = record.poster && trustedArtwork({ mediaKey: record.mediaKey, code: record.ids.javCode }, 'poster', record.poster)
  if (!candidate)
    return
  const result = await loadArtwork(candidate, artworkKey(candidate), () => true, signal)
  if (result.kind === 'ready')
    return result.blob
}

export function matchesArtworkIdentity(film: LibraryFilm, info: MovieSourceResult, code: string) {
  const record = film.record
  const resultCode = info.movie.uniqueIds?.find(id => id.type.toLowerCase() === 'jav')?.value
  if (!record || !resultCode || normalizeMovieCodeKey(resultCode) !== code)
    return false
  if (record.year && info.movie.year && Number(info.movie.year) !== record.year)
    return false
  if (record.sources[0] === info.provider.id && record.detailUrl && info.provider.detailUrl
    && URL.canParse(record.detailUrl) && URL.canParse(info.provider.detailUrl)) {
    const prior = new URL(record.detailUrl)
    const next = new URL(info.provider.detailUrl)
    if (prior.origin === next.origin && prior.pathname.replace(/\/$/, '') !== next.pathname.replace(/\/$/, ''))
      return false
  }
  return true
}

async function loadFilmArtwork(
  film: LibraryFilm,
  kind: ArtworkKind,
  signal: AbortSignal,
  interactive: () => boolean,
): Promise<ArtworkResult> {
  const record = film.record
  if (!record)
    return { kind: 'missing' }
  const tried = new Set<string>()
  async function tryCandidate(candidate: ArtworkCandidate): Promise<ArtworkResult> {
    const key = artworkKey(candidate)
    if (tried.has(key))
      return { kind: 'missing' }
    tried.add(key)
    const job = acquire(jobs, key, interactive, (active, priority) => loadArtwork(candidate, key, priority, active))
    try {
      return await untilAbort(job.result, signal)
    }
    finally {
      job.release()
    }
  }

  const primary = record[kind] && trustedArtwork(film, kind, record[kind])
  if (primary) {
    const result = await tryCandidate(primary)
    if (result.kind !== 'missing')
      return result
  }

  const code = normalizeMovieCodeKey(record.ids.javCode)
  const eligible = code && record.mediaType === 'jav' && record.mediaKey === film.mediaKey && normalizeMovieCodeKey(film.code) === code
  const sourceId = film.versions.find(version => version.presence === 'present')?.sourceId
  const alternate = kind === 'poster' ? 'backdrop' : 'poster'
  const other = record[alternate] && trustedArtwork(film, alternate, record[alternate])
  const existing = other && await tryCandidate(other)
  const replacePoster = existing?.kind === 'ready' && kind === 'poster'
  if (existing && existing.kind !== 'missing' && !replacePoster)
    return existing
  if (!eligible || !sourceId)
    return existing ?? { kind: 'missing' }

  const { useMediaLibraryStore } = await import('@/mediaLibrary')
  signal.throwIfAborted()
  const store = useMediaLibraryStore()
  const repair = store.javArtworkRepair(record, sourceId, signal)
  if (!repair)
    return existing ?? { kind: 'missing' }
  if (replacePoster && other) {
    const { url, referer, source } = other
    await repair.commit(kind, { url, referer, source }, record.fieldSources?.find(entry => entry.fields.includes(alternate))).catch(() => false)
    return existing
  }

  const lookupKey = JSON.stringify([record.mediaKey, record.scrapedAtMs, store.snapshot.policyVersion])
  const lookup = acquire(lookups, lookupKey, interactive, async (active, priority) => {
    const prior = lookupAttempts.get(lookupKey)
    if (prior && prior.until > Date.now()) {
      if (prior.pendingOrFailed)
        throw new GalleryReadError('http', 503)
      return prior.result
    }
    const lookupPort = store.javArtworkRepair(record, sourceId, active)
    if (!lookupPort)
      return
    remember(lookupAttempts, lookupKey, { until: Date.now() + 30_000, pendingOrFailed: true })
    const found = await Promise.resolve(lookupPort.lookup(record.ids.javCode!, priority())).catch((error) => {
      if (!isScraperError(error, 'not_found'))
        throw error
      return undefined
    })
    active.throwIfAborted()
    remember(lookupAttempts, lookupKey, { until: Date.now() + 30 * 60_000, result: found })
    return found
  })
  let info: MovieSourceResult | undefined
  try {
    info = await untilAbort(lookup.result, signal)
  }
  catch (error) {
    signal.throwIfAborted()
    return { kind: isScraperError(error, 'not_found') ? 'missing' : 'unavailable' }
  }
  finally {
    lookup.release()
  }
  if (!info || !matchesArtworkIdentity(film, info, code))
    return { kind: 'missing' }

  for (const candidateKind of [kind, alternate] as const) {
    const artwork = candidateKind === 'poster' ? info.movie.art?.poster : info.movie.art?.landscape
    if (!artwork?.url)
      continue
    const candidate = trustedArtwork(film, candidateKind, { url: artwork.url, referer: artwork.referer, source: info.provider.id })
    if (!candidate)
      continue
    const result = await tryCandidate(candidate)
    if (result.kind === 'missing')
      continue
    if (result.kind === 'ready' && (candidateKind === kind || kind === 'poster')) {
      const { url, referer, source } = candidate
      await repair.commit(kind, { url, referer, source }, info.provider).catch(() => false)
    }
    return result
  }
  return { kind: 'missing' }
}

export function useLibraryArtwork(
  film: () => LibraryFilm | undefined,
  kind: ArtworkKind,
  visible: () => boolean,
  interactive: boolean | (() => boolean) = false,
) {
  const src = shallowRef<string>()
  let poster: CoverImage | undefined
  let release: (() => void) | undefined
  function landscapePosition(aspect: number, onPosition: (position: number) => void) {
    if (!poster)
      return 100
    release?.()
    release = undefined
    return getPersonCrop(poster, aspect, onPosition, (cleanup) => {
      release = cleanup
    })
  }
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
    return JSON.stringify([
      current.mediaKey,
      current.code,
      current.versions.find(version => version.presence === 'present')?.sourceId,
      record?.ids.javCode,
      record?.scrapedAtMs,
      record?.updatedAtMs,
      record?.detailUrl,
      record?.sources[0],
      record?.poster,
      record?.backdrop,
    ])
  }
  watch([key, visible, historySessionSignal], ([identity, inView], _, onCleanup) => {
    pending.value = false
    canFallback.value = false
    const current = film()
    if (current && current.mediaType !== 'jav') {
      src.value = kind === 'backdrop' ? current.backdropUrl || current.posterUrl : current.posterUrl
      canFallback.value = !src.value
      return
    }
    src.value = undefined
    if (!identity || !current)
      return
    if (!current.record) {
      canFallback.value = true
      return
    }
    if (!inView)
      return
    pending.value = true
    const request = acquire(repairs, JSON.stringify([identity, kind]), typeof interactive === 'function' ? interactive : () => interactive, (signal, priority) =>
      loadFilmArtwork(current, kind, signal, priority))
    let active = true
    let url: string | undefined
    onCleanup(() => {
      active = false
      poster = undefined
      release?.()
      release = undefined
      request.release()
      if (url)
        URL.revokeObjectURL(url)
    })
    void request.result.then((result) => {
      if (!active)
        return
      if (result.kind === 'ready') {
        if (kind === 'poster')
          poster = result
        src.value = url = URL.createObjectURL(result.blob)
      }
      canFallback.value = result.kind === 'missing'
      pending.value = false
    }, () => {
      if (active)
        pending.value = false
    })
  }, { immediate: true, flush: 'sync' })
  return { src, pending, canFallback, landscapePosition }
}
