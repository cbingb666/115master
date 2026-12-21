import type { MediaIdentity } from '@115master/movie-code'
import type { MovieCommentPage, MovieSourceResult } from '@115master/movie-source'
import type { SiteName } from '@/gallery/preferences/order'
import type { JavOrigins } from '@/preferences/jav'
import { lookupByCodeOrOshash } from '@115master/movie-source'
import { promise } from '@115master/utils'
import { computed, hasInjectionContext, inject, onScopeDispose, shallowRef, watch } from 'vue'
import {
  calculateDriveOshash,
  createHostJavBusClient,
  createHostJavDBClient,
  createHostStashDBClient,
  createHostThePornDBClient,
  createHostTmdbClient,
} from '@/adapters/movieSource'
import { defaultOrder, movieSourceOrderKey, tmdbAccessKey } from '@/gallery/preferences/order'
import { DEFAULT_JAV_ORIGINS } from '@/preferences/jav'
import { getEffectiveStashDBConfig } from '@/preferences/stashDB'
import { getEffectiveThePornDBConfig, readThePornDB, watchThePornDB } from '@/preferences/thePornDB'
import { userSettings } from '@/utils/userSettings'

export type LoadMovieComments = (page: number, signal: AbortSignal) => Promise<MovieCommentPage>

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

export function createJavSources(
  avNumber: string,
  origins: Readonly<JavOrigins> = DEFAULT_JAV_ORIGINS,
): MovieInfoSource[] {
  const javDB = createHostJavDBClient(origins.JavDB)
  const javBus = createHostJavBusClient(origins.JavBus)
  return [{
    label: 'JavDB',
    getSearchUrl: code => javDB.getSearchUrl(code),
    info: createMovieInfoState(signal => javDB.getInfo(avNumber, signal)),
    getCommentLoader(result) {
      const detailUrl = result.provider.detailUrl
      const movieId = detailUrl ? javDB.getMovieId(detailUrl) : undefined
      if (movieId)
        return (page, signal) => javDB.getReviews(movieId, page, signal)
    },
    confirmMissingAvatar: (url, status, signal) => javDB.confirmMissingAvatar(url, status, signal),
  }, {
    label: 'JavBus',
    info: createMovieInfoState(signal => javBus.getInfo(avNumber, signal)),
  }]
}

function createFileOshash(file: MovieFile) {
  let hash: string | undefined
  let pending: { controller: AbortController, result: Promise<string> } | undefined

  function load() {
    if (hash !== undefined)
      return Promise.resolve(hash)
    if (pending)
      return pending.result

    const controller = new AbortController()
    const result = calculateDriveOshash(file, controller.signal)
      .then((value) => {
        controller.signal.throwIfAborted()
        hash = value
        return value
      })
      .finally(() => {
        if (pending?.controller === controller)
          pending = undefined
      })
    pending = { controller, result }
    return result
  }

  function cancel() {
    const request = pending
    pending = undefined
    request?.controller.abort()
  }

  return { load, cancel }
}

interface ExternalMovieClient {
  findMovieByCode: (code: string, signal: AbortSignal, duration?: number) => Promise<MovieSourceResult | undefined>
  findMovieByOshash: (hash: string, signal: AbortSignal) => Promise<MovieSourceResult | undefined>
}

function useExternalSource<Config extends { apiKey: string }>(
  label: SiteName,
  config: () => Readonly<Config>,
  lookup: () => {
    oshash: ReturnType<typeof createFileOshash> | undefined
    avNumber?: string
    duration?: number
  },
  createClient: (config: Readonly<Config>) => ExternalMovieClient,
) {
  return computed<MovieInfoSource | undefined>(() => {
    const current = config()
    const { oshash, avNumber, duration } = lookup()
    if (!current.apiKey || !oshash)
      return
    return {
      label,
      lazy: true,
      info: createMovieInfoState(async (signal) => {
        let client: ExternalMovieClient | undefined
        const ensureClient = () => {
          client ??= createClient(current)
          return client
        }
        return lookupByCodeOrOshash({
          avNumber,
          duration,
          signal,
          findByCode: (code, active, length) => ensureClient().findMovieByCode(code, active, length),
          findByOshash: (hash, active) => ensureClient().findMovieByOshash(hash, active),
          loadOshash: () => oshash.load(),
        })
      }),
    }
  })
}

export function useDataMovieInfo(current: () => MovieFile | undefined) {
  const getOrder = hasInjectionContext() ? inject(movieSourceOrderKey, undefined) : undefined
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
      return createFileOshash({ pickCode: pickCode.value, size: size.value })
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
  const duration = computed(() => file.value?.duration)
  const javSources = computed(() => avNumber.value ? createJavSources(avNumber.value, origins.value) : [])
  function lookup() {
    return { oshash: fileOshash.value, avNumber: avNumber.value, duration: duration.value }
  }
  const stashDB = useExternalSource('StashDB', () => stashDBConfig.value, lookup, createHostStashDBClient)
  const thePornDB = useExternalSource('ThePornDB', () => thePornDBConfig.value, lookup, createHostThePornDBClient)
  const tmdbConfigId = computed(() => tmdbAccess?.())
  const tmdbQueryKey = computed(() => {
    const query = file.value?.identity?.tmdb
    if (!query)
      return ''
    return 'id' in query
      ? `id:${query.id}`
      : `title:${query.title}\0${query.englishTitle ?? ''}\0${query.year ?? ''}`
  })
  const tmdb = computed<MovieInfoSource | undefined>(() => {
    const configId = tmdbConfigId.value
    if (!configId || !tmdbQueryKey.value)
      return
    const query = file.value?.identity?.tmdb
    if (query) {
      const client = createHostTmdbClient(configId)
      return {
        label: 'TMDB',
        lazy: true,
        info: createMovieInfoState(signal => client.findMovie(query, signal)),
      }
    }
  })
  const sources = computed(() => {
    const available = [...javSources.value, stashDB.value, thePornDB.value, tmdb.value].filter(source => source !== undefined)
    const order = getOrder?.() ?? defaultOrder
    return available.sort((a, b) => order.indexOf(a.label) - order.indexOf(b.label))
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
    if (!shouldPrepare())
      return

    let waiting = true
    try {
      await promise.promiseWithTimeout(async () => {
        await fileInfo
        if (waiting && shouldPrepare())
          await fileOshash.value?.load()
      }, 1000)
    }
    finally {
      waiting = false
    }
  }

  return {
    get sources() {
      return sources.value
    },
    prepareOshash,
  }
}
