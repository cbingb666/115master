import type { MediaRecordRow } from '@115master/media-library'
import type { MediaIdentity } from '@115master/movie-code'
import type { MovieSourceResult } from '@115master/movie-source'
import type { LoadMovieComments, SingleLookupPlanEntry } from '@115master/movie-source/service'
import type { SiteName } from '@/gallery/preferences/order'
import type { JavOrigins } from '@/preferences/jav'
import { mediaRecordToNfoMovie } from '@115master/media-library'
import { getMovieSourceMeta, isMovieSourceId, MOVIE_SOURCE_REGISTRY } from '@115master/movie-source'
import { prepareFileOshash } from '@115master/movie-source/service'
import { getActivePinia } from 'pinia'
import { computed, hasInjectionContext, inject, onScopeDispose, shallowRef, watch } from 'vue'
import {
  getEffectiveHostMovieConfigSnapshot,
  hostMovieService,
} from '@/adapters/movieSource'
import {
  defaultOrder,
  movieCategoryOrdersKey,
  movieEnabledSourcesKey,
  movieSourceOrderKey,
  tmdbAccessKey,
} from '@/gallery/preferences/order'
import {
  hasAnyStoredMediaLibraryEnabledHint,
  hasStoredMediaLibraryEnabledHint,
  useMediaLibraryStore,
} from '@/mediaLibrary'
import { DEFAULT_JAV_ORIGINS } from '@/preferences/jav'
import { getEffectiveStashDBConfig } from '@/preferences/stashDB'
import { getEffectiveThePornDBConfig, readThePornDB, watchThePornDB } from '@/preferences/thePornDB'
import { userSettings } from '@/utils/userSettings'
import { historyAccount } from './historyAccount'

export type { LoadMovieComments }

interface MovieFile {
  fid?: string
  pickCode: string
  size: number
  identity?: MediaIdentity
  duration?: number
}

interface MovieInfoSource {
  label: SiteName
  info: ReturnType<typeof createMovieInfoState>
  lazy?: boolean
  imageReferer?: string
  getSearchUrl?: (avNumber: string) => string
  getCommentLoader?: (result: MovieSourceResult) => LoadMovieComments | undefined
  confirmMissingAvatar?: (url: string, status: number, signal: AbortSignal) => Promise<boolean>
}

type LocalRecordLookupState
  = | { status: 'idle' }
    | { status: 'checking', fid: string }
    | { status: 'hit', fid: string, record: MediaRecordRow }
    | { status: 'miss', fid: string }

function resolveRecordSourceId(record: MediaRecordRow, fallback?: SiteName): SiteName {
  for (const raw of record.sources) {
    const trimmed = raw.trim()
    if (!trimmed)
      continue
    if (isMovieSourceId(trimmed))
      return trimmed
    for (const meta of MOVIE_SOURCE_REGISTRY) {
      if (meta.name === trimmed)
        return meta.id
    }
  }
  return fallback ?? 'Douban'
}

function mediaRecordToMovieSourceResult(record: MediaRecordRow, sourceId: SiteName): MovieSourceResult {
  const meta = getMovieSourceMeta(sourceId)
  const primaryName = record.sources[0]?.trim() || meta.name
  return {
    movie: mediaRecordToNfoMovie(record),
    provider: {
      id: sourceId,
      name: primaryName,
      ...(record.detailUrl ? { detailUrl: record.detailUrl } : {}),
    },
    sources: record.sources.length ? record.sources : [primaryName],
  }
}

function createMovieInfoState(
  getInfo: (signal: AbortSignal) => Promise<MovieSourceResult | undefined>,
  initialResult?: MovieSourceResult,
) {
  const state = shallowRef<MovieSourceResult | null | undefined>(initialResult)
  const isLoading = shallowRef(false)
  const error = shallowRef<unknown>()
  const controller = new AbortController()

  async function load() {
    const { signal } = controller
    if (signal.aborted || isLoading.value || state.value !== undefined)
      return
    error.value = undefined
    isLoading.value = true
    try {
      const result = await getInfo(signal)
      if (!signal.aborted)
        state.value = result ?? null
    }
    catch (err) {
      if (!signal.aborted)
        error.value = err
    }
    finally {
      isLoading.value = false
    }
  }

  return { state, isLoading, error, load, abort: () => controller.abort() }
}

function toMovieInfoSource(entry: SingleLookupPlanEntry, options?: { forceLazy?: boolean }): MovieInfoSource {
  return {
    label: entry.label,
    lazy: (options?.forceLazy ? true : entry.lazy) || undefined,
    imageReferer: entry.imageReferer,
    info: createMovieInfoState(entry.load),
    getSearchUrl: entry.getSearchUrl,
    getCommentLoader: entry.getCommentLoader,
    confirmMissingAvatar: entry.confirmMissingAvatar,
  }
}

function toLocalMovieInfoSource(
  record: MediaRecordRow,
  matchedEntry: SingleLookupPlanEntry | undefined,
  fallbackLabel: SiteName | undefined,
): MovieInfoSource {
  const label = matchedEntry?.label ?? resolveRecordSourceId(record, fallbackLabel)
  const localResult = mediaRecordToMovieSourceResult(record, label)
  const meta = getMovieSourceMeta(label)
  return {
    label,
    lazy: undefined,
    imageReferer: matchedEntry?.imageReferer ?? record.poster?.referer ?? meta.imageReferer,
    info: createMovieInfoState(async () => localResult, localResult),
    getSearchUrl: matchedEntry?.getSearchUrl,
    getCommentLoader: matchedEntry?.getCommentLoader,
    confirmMissingAvatar: matchedEntry?.confirmMissingAvatar,
  }
}

export function createJavSources(
  avNumber: string,
  origins: Readonly<JavOrigins> = DEFAULT_JAV_ORIGINS,
): MovieInfoSource[] {
  const plan = hostMovieService.planSingleLookup(
    { identity: { ...hostMovieService.identify({ filename: avNumber }), code: avNumber } },
    {
      includeSources: ['JavDB', 'JavBus'],
      sourceOrder: ['JavDB', 'JavBus'],
      configSnapshot: getEffectiveHostMovieConfigSnapshot({ javOrigins: origins }),
    },
  )
  return plan.sources.map(entry => toMovieInfoSource(entry))
}

export function useDataMovieInfo(current: () => MovieFile | undefined) {
  const getOrder = hasInjectionContext() ? inject(movieSourceOrderKey, undefined) : undefined
  const getCategoryOrders = hasInjectionContext() ? inject(movieCategoryOrdersKey, undefined) : undefined
  const getEnabledSources = hasInjectionContext() ? inject(movieEnabledSourcesKey, undefined) : undefined
  const tmdbAccess = hasInjectionContext() ? inject(tmdbAccessKey, undefined) : undefined
  const activePinia = getActivePinia()
  const existingMediaLibrary = activePinia && '_s' in activePinia && (activePinia as { _s?: Map<string, unknown> })._s?.has('mediaLibrary')
    ? useMediaLibraryStore(activePinia)
    : undefined
  const mediaLibraryRef = shallowRef<ReturnType<typeof useMediaLibraryStore> | undefined>(existingMediaLibrary)
  function resolveMediaLibraryStore(fid: string | undefined): ReturnType<typeof useMediaLibraryStore> | undefined {
    if (mediaLibraryRef.value)
      return mediaLibraryRef.value
    const pinia = activePinia ?? getActivePinia()
    if (!fid || !pinia)
      return undefined
    /** 避免直达视频页在未开启影库且未展示影片信息时提前触发 useUserAqStore 网络请求 */
    const uid = historyAccount.value?.uid
    if (!hasStoredMediaLibraryEnabledHint(uid) && !hasAnyStoredMediaLibraryEnabledHint())
      return undefined
    mediaLibraryRef.value = useMediaLibraryStore(pinia)
    return mediaLibraryRef.value
  }
  const stashDBConfig = shallowRef(getEffectiveStashDBConfig(userSettings.value.stashDB))
  onScopeDispose(userSettings.watch('stashDB', (_, next) => {
    stashDBConfig.value = getEffectiveStashDBConfig(next)
  }))
  const thePornDBConfig = shallowRef(getEffectiveThePornDBConfig(readThePornDB()))
  onScopeDispose(watchThePornDB((next) => {
    thePornDBConfig.value = getEffectiveThePornDBConfig(next)
  }))
  const origins = shallowRef(userSettings.value.javOrigins)
  onScopeDispose(userSettings.watch('javOrigins', (_, next) => {
    origins.value = next
  }))

  const file = computed(current)
  const pickCode = computed(() => file.value?.pickCode)
  const size = computed(() => file.value?.size)
  const fileOshash = computed(() => {
    if (pickCode.value !== undefined && size.value !== undefined)
      return hostMovieService.createFileOshash({ fileKey: pickCode.value, size: size.value })
  })
  watch(fileOshash, (oshash, _, onCleanup) => {
    if (oshash)
      onCleanup(oshash.cancel)
  }, { immediate: true, flush: 'sync' })

  const hasOshashSources = computed(() => !!(stashDBConfig.value.apiKey || thePornDBConfig.value.apiKey))
  watch(hasOshashSources, (enabled) => {
    if (!enabled)
      fileOshash.value?.cancel()
  })

  const avNumber = computed(() => file.value?.identity?.code)
  const tmdbConfigId = computed(() => tmdbAccess?.())

  let disposed = false
  let localLookupGeneration = 0
  const localLookup = shallowRef<LocalRecordLookupState>({ status: 'idle' })

  watch(
    [
      () => file.value?.fid,
      () => historyAccount.value?.uid,
      () => mediaLibraryRef.value?.snapshot.uid,
      () => Boolean(mediaLibraryRef.value?.isEnabled),
      () => mediaLibraryRef.value?.recordRevision ?? 0,
    ],
    ([fid, accountUid]) => {
      localLookupGeneration += 1
      const token = localLookupGeneration
      const store = resolveMediaLibraryStore(fid)
      const mayBeEnabled = Boolean(
        store?.isEnabled
        || hasStoredMediaLibraryEnabledHint(store?.snapshot.uid || accountUid)
        || hasAnyStoredMediaLibraryEnabledHint(),
      )
      if (!fid || !store || !mayBeEnabled) {
        localLookup.value = { status: 'idle' }
        return
      }
      if (localLookup.value.status !== 'hit' || localLookup.value.fid !== fid)
        localLookup.value = { status: 'checking', fid }
      void (async () => {
        let local: { record?: MediaRecordRow } | undefined
        try {
          if (!store.isEnabled)
            await store.whenReady()
          if (disposed || token !== localLookupGeneration)
            return
          if (!store.isEnabled) {
            localLookup.value = { status: 'miss', fid }
            return
          }
          local = await store.getLocalRecordForFile(fid)
        }
        catch {
          if (disposed || token !== localLookupGeneration)
            return
          localLookup.value = { status: 'miss', fid }
          return
        }
        if (disposed || token !== localLookupGeneration)
          return
        if (local?.record)
          localLookup.value = { status: 'hit', fid, record: local.record }
        else
          localLookup.value = { status: 'miss', fid }
      })()
    },
    { immediate: true, flush: 'sync' },
  )

  let cachedByRevision = new Map<string, MovieInfoSource>()
  const sources = computed<MovieInfoSource[]>(() => {
    const currentFile = file.value
    if (!currentFile) {
      cachedByRevision = new Map()
      return []
    }

    const currentFid = currentFile.fid
    const localState = localLookup.value
    const store = mediaLibraryRef.value
    if (currentFid && localState.status === 'checking' && localState.fid === currentFid)
      return []

    const plan = hostMovieService.planSingleLookup({
      fileKey: currentFile.pickCode,
      size: currentFile.size,
      identity: currentFile.identity,
      duration: currentFile.duration,
    }, {
      sourceOrder: getOrder?.() ?? defaultOrder,
      categoryOrders: getCategoryOrders?.(),
      enabledSources: getEnabledSources?.(),
      tmdbConfigId: tmdbConfigId.value,
      oshashController: fileOshash.value,
      configSnapshot: getEffectiveHostMovieConfigSnapshot({
        javOrigins: origins.value,
        stashDB: stashDBConfig.value,
        thePornDB: thePornDBConfig.value,
        tmdbConfigId: tmdbConfigId.value,
      }),
    })

    if (currentFid && store?.isEnabled && localState.status === 'hit' && localState.fid === currentFid) {
      const record = localState.record
      const targetLabel = resolveRecordSourceId(record, plan.sources[0]?.label)
      const matchedEntry = plan.sources.find(entry => entry.label === targetLabel)
      const localRevisionKey = `local:${currentFid}:${record.mediaKey}:${record.updatedAtMs}:${targetLabel}`
      const nextCache = new Map<string, MovieInfoSource>()
      const localSource = cachedByRevision.get(localRevisionKey)
        ?? toLocalMovieInfoSource(record, matchedEntry, plan.sources[0]?.label)
      nextCache.set(localRevisionKey, localSource)

      const list: MovieInfoSource[] = [localSource]
      for (const entry of plan.sources) {
        if (entry.label === localSource.label)
          continue
        const fallbackKey = `fallback:${entry.revisionKey}`
        const existing = cachedByRevision.get(fallbackKey)
        const source = existing ?? toMovieInfoSource(entry, { forceLazy: true })
        nextCache.set(fallbackKey, source)
        list.push(source)
      }
      cachedByRevision = nextCache
      return list
    }

    const nextCache = new Map<string, MovieInfoSource>()
    const list = plan.sources.map((entry) => {
      const existing = cachedByRevision.get(entry.revisionKey)
      const source = existing ?? toMovieInfoSource(entry)
      nextCache.set(entry.revisionKey, source)
      return source
    })
    cachedByRevision = nextCache
    return list
  })

  watch(sources, (list, previous) => {
    for (const source of previous ?? []) {
      if (!list.includes(source))
        source.info.abort()
    }
    for (const source of list) {
      if (!source.lazy && !previous?.includes(source))
        void source.info.load()
    }
  }, { immediate: true, flush: 'sync' })

  onScopeDispose(() => {
    disposed = true
    sources.value.forEach(source => source.info.abort())
  })

  async function prepareOshash(fileInfo: Promise<unknown>, active: () => boolean) {
    const shouldPrepare = () => !disposed && hasOshashSources.value && active() && !avNumber.value
    await prepareFileOshash(fileInfo, () => fileOshash.value, shouldPrepare)
  }

  return {
    get sources() {
      return sources.value
    },
    prepareOshash,
  }
}
