import type { MediaIdentity } from '@115master/movie-code'
import type { MovieSourceResult } from '@115master/movie-source'
import type { LoadMovieComments, SingleLookupPlanEntry } from '@115master/movie-source/service'
import type { SiteName } from '@/gallery/preferences/order'
import type { JavOrigins } from '@/preferences/jav'
import { prepareFileOshash } from '@115master/movie-source/service'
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
import { DEFAULT_JAV_ORIGINS } from '@/preferences/jav'
import { getEffectiveStashDBConfig } from '@/preferences/stashDB'
import { getEffectiveThePornDBConfig, readThePornDB, watchThePornDB } from '@/preferences/thePornDB'
import { userSettings } from '@/utils/userSettings'

export type { LoadMovieComments }

interface MovieFile {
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

function createMovieInfoState(getInfo: (signal: AbortSignal) => Promise<MovieSourceResult | undefined>) {
  const state = shallowRef<MovieSourceResult | null>()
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

function toMovieInfoSource(entry: SingleLookupPlanEntry): MovieInfoSource {
  return {
    label: entry.label,
    lazy: entry.lazy || undefined,
    imageReferer: entry.imageReferer,
    info: createMovieInfoState(entry.load),
    getSearchUrl: entry.getSearchUrl,
    getCommentLoader: entry.getCommentLoader,
    confirmMissingAvatar: entry.confirmMissingAvatar,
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
  return plan.sources.map(toMovieInfoSource)
}

export function useDataMovieInfo(current: () => MovieFile | undefined) {
  const getOrder = hasInjectionContext() ? inject(movieSourceOrderKey, undefined) : undefined
  const getCategoryOrders = hasInjectionContext() ? inject(movieCategoryOrdersKey, undefined) : undefined
  const getEnabledSources = hasInjectionContext() ? inject(movieEnabledSourcesKey, undefined) : undefined
  const tmdbAccess = hasInjectionContext() ? inject(tmdbAccessKey, undefined) : undefined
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

  let cachedByRevision = new Map<string, MovieInfoSource>()
  const sources = computed<MovieInfoSource[]>(() => {
    const currentFile = file.value
    if (!currentFile) {
      cachedByRevision = new Map()
      return []
    }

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

  let disposed = false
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
