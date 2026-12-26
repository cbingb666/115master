import type { MediaRecordRow } from '@115master/media-library'
import type { ConfiguredMovieSource } from '@115master/movie-source/service'
import type { GalleryPicture } from '@/components/FileItem/gallery'
import { filterTrustedImageOriginUrl, getMovieSourceMeta, normalizeArtworkId } from '@115master/movie-source'
import { resolveConfiguredSources } from '@115master/movie-source/service'
import { computed, shallowReactive, shallowRef, watch } from 'vue'
import { getEffectiveHostMovieConfigSnapshot } from '@/adapters/movieSource/service'
import { GalleryPool } from '@/gallery/media/read'
import { historySessionSignal } from '@/pages/video/data/historyAccount'

interface StillCandidate {
  id: string
  url: string
  referer?: string
  online: boolean
}

type StillRecord = Pick<MediaRecordRow, 'poster' | 'backdrop' | 'stills' | 'sources'>

const pool = new GalleryPool()
const DRIVE_HOST = /(?:^|\.)(?:115\.com|115cdn\.net|115vod\.com|anxia\.com)\.?$/i

function imageIdentity(raw: string, base: string) {
  if (!URL.canParse(raw, base))
    return raw
  const url = new URL(raw, base)
  url.hash = ''
  return normalizeArtworkId(url.href)
}

export function stillCandidates(record: StillRecord | undefined, sources: readonly ConfiguredMovieSource[], base: string, demo: boolean): StillCandidate[] {
  const seen = new Set([record?.poster?.url, record?.backdrop?.url]
    .filter(url => url !== undefined)
    .map(url => imageIdentity(url, base)))
  function trustedStill(raw: string, sourceName: string) {
    if (!URL.canParse(raw, base))
      return
    const target = new URL(raw, base)
    if (DRIVE_HOST.test(target.hostname))
      return
    const local = demo && target.origin === base && target.pathname.startsWith('/mock-assets/')
    const matching = sources.filter(source => source.allowedImageOrigins.includes(target.origin))
    const named = (source: ConfiguredMovieSource, name: string) =>
      source.id === name || getMovieSourceMeta(source.id).name === name
    const source = matching.find(source => named(source, sourceName))
      ?? matching.find(source => record?.sources.some(name => named(source, name)))
    const url = local ? target.href : source && filterTrustedImageOriginUrl(raw, source.allowedImageOrigins)
    if (url)
      return { url, source, local }
  }

  return (record?.stills ?? []).flatMap((still) => {
    // AniList 把站点横幅放在 fanart 中，没有独立的剧照。
    if (still.source === 'AniList')
      return []
    const original = imageIdentity(still.url, base)
    const preview = still.previewUrl && imageIdentity(still.previewUrl, base)
    if (seen.has(original) || (preview && seen.has(preview)))
      return []
    const trusted = trustedStill(still.url, still.source)
      ?? (still.previewUrl ? trustedStill(still.previewUrl, still.source) : undefined)
    if (!trusted || trusted.source?.id === 'AniList')
      return []

    const { url, source, local } = trusted
    const stored = still.referer && URL.canParse(still.referer) ? new URL(still.referer) : undefined
    const fallback = source?.id === 'JavDB' || source?.id === 'JavBus'
      ? `${source.origin}/`
      : source && getMovieSourceMeta(source.id).imageReferer
    const referer = source && stored?.origin === source.origin && !stored.username && !stored.password
      ? stored.href
      : fallback
    seen.add(original)
    if (preview)
      seen.add(preview)
    return [{ id: imageIdentity(url, base), url, referer, online: !local }]
  })
}

async function loadStill(candidate: StillCandidate, signal: AbortSignal) {
  const { id, url, referer, online } = candidate
  const { bytes, headers } = await pool.read({ url, referer, online, kind: 'still' }, id, signal)
  signal.throwIfAborted()

  const src = URL.createObjectURL(new Blob([bytes], { type: headers.get('content-type') ?? '' }))
  const image = new Image()
  const release = () => URL.revokeObjectURL(src)
  signal.addEventListener('abort', release, { once: true })
  try {
    image.src = src
    await image.decode()
    signal.throwIfAborted()
    const ratio = image.naturalWidth / image.naturalHeight
    if (ratio >= 1 && ratio <= 3)
      return src
  }
  catch {
    signal.throwIfAborted()
  }
  finally {
    image.removeAttribute('src')
  }
  signal.removeEventListener('abort', release)
  release()
}

export function useLibraryStills(record: () => MediaRecordRow | undefined) {
  const candidates = computed(() => stillCandidates(
    record(),
    resolveConfiguredSources(getEffectiveHostMovieConfigSnapshot()),
    location.origin,
    import.meta.env.DEV && location.hostname === '127.0.0.1',
  ))
  const settled = shallowRef(false)
  const ready = shallowReactive(new Map<string, GalleryPicture>())
  /** 详情的进度、文件版本等更新不会重读剧照。 */
  watch([() => JSON.stringify(candidates.value), historySessionSignal], (_, __, onCleanup) => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, historySessionSignal.value])
    onCleanup(() => controller.abort())
    settled.value = false
    ready.clear()
    void (async () => {
      for (const candidate of candidates.value) {
        try {
          const src = await loadStill(candidate, signal)
          signal.throwIfAborted()
          if (src)
            ready.set(candidate.id, { id: candidate.id, src })
        }
        catch {
          if (signal.aborted)
            return
        }
      }
      if (!signal.aborted)
        settled.value = true
    })()
  }, { immediate: true })
  return { pictures: computed(() => [...ready.values()]), signal: historySessionSignal, settled }
}
