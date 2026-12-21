import type { SiteName } from '@/gallery/preferences/order'
import type { JavOrigins } from '@/preferences/jav'
import type { CommentPage, JavInfo } from '@/utils/jav/jav'
import type { StashDBMovie } from '@/utils/stashDBMovie'
import type { ThePornDBMovie } from '@/utils/thePornDBMovie'
import type { TmdbMovie } from '@/utils/tmdb'
import { promise } from '@115master/utils'
import { computed, hasInjectionContext, inject, onScopeDispose, shallowRef, watch } from 'vue'
import { defaultOrder, movieSourceOrderKey, tmdbAccessKey } from '@/gallery/preferences/order'
import { DEFAULT_JAV_ORIGINS } from '@/preferences/jav'
import { getEffectiveStashDBConfig } from '@/preferences/stashDB'
import { getEffectiveThePornDBConfig, readThePornDB, watchThePornDB } from '@/preferences/thePornDB'
import { JavBus, JavDB } from '@/utils/jav'
import { createStashDBClient } from '@/utils/stashDB'
import { calculateStashDBOshash } from '@/utils/stashDBOshash'
import { createThePornDBClient } from '@/utils/thePornDB'
import { findTmdbMovie } from '@/utils/tmdb'
import { tmdbQuery } from '@/utils/tmdbQuery'
import { userSettings } from '@/utils/userSettings'

export type LoadMovieComments = (page: number, signal: AbortSignal) => Promise<CommentPage>

interface MovieFile {
  filename?: string
  tmdbIds?: string[]
  pickCode: string
  size: number
  avNumber?: string
  duration?: number
}

type OnlineMovie = JavInfo | StashDBMovie | ThePornDBMovie | TmdbMovie

interface MovieInfoSource {
  label: SiteName
  info: ReturnType<typeof createMovieInfoState>
  lazy?: boolean
  getSearchUrl?: (avNumber: string) => string
  getCommentLoader?: (movie: OnlineMovie) => LoadMovieComments | undefined
  confirmMissingAvatar?: (url: string, status: number, signal: AbortSignal) => Promise<boolean>
}

function createMovieInfoState(getInfo: (signal: AbortSignal) => Promise<OnlineMovie | undefined>) {
  const state = shallowRef<OnlineMovie | null>()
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
  const javDB = new JavDB(origins.JavDB)
  const javBus = new JavBus(origins.JavBus)
  return [{
    label: javDB.source,
    getSearchUrl: code => javDB.getSearchUrl(code),
    info: createMovieInfoState(() => javDB.getInfo(avNumber)),
    getCommentLoader(movie) {
      const movieId = javDB.getMovieId(movie.provider.detailUrl)
      if (movieId)
        return (page, signal) => javDB.getReviews(movieId, page, signal)
    },
    confirmMissingAvatar: (url, status, signal) => javDB.confirmMissingAvatar(url, status, signal),
  }, {
    label: javBus.source,
    info: createMovieInfoState(() => javBus.getInfo(avNumber)),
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
    const result = calculateStashDBOshash(file, controller.signal)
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
  findMovieByCode: (code: string, signal: AbortSignal, duration?: number) => Promise<OnlineMovie | undefined>
  findMovieByOshash: (hash: string, signal: AbortSignal) => Promise<OnlineMovie | undefined>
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
        if (avNumber) {
          client = createClient(current)
          const movie = await client.findMovieByCode(avNumber, signal, duration)
          signal.throwIfAborted()
          if (movie)
            return movie
        }
        const hash = await oshash.load()
        signal.throwIfAborted()
        return (client ?? createClient(current)).findMovieByOshash(hash, signal)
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

  const avNumber = computed(() => file.value?.avNumber)
  const duration = computed(() => file.value?.duration)
  const javSources = computed(() => avNumber.value ? createJavSources(avNumber.value, origins.value) : [])
  function lookup() {
    return { oshash: fileOshash.value, avNumber: avNumber.value, duration: duration.value }
  }
  const stashDB = useExternalSource('StashDB', () => stashDBConfig.value, lookup, createStashDBClient)
  const thePornDB = useExternalSource('ThePornDB', () => thePornDBConfig.value, lookup, createThePornDBClient)
  const tmdbConfigId = computed(() => tmdbAccess?.())
  const tmdb = computed<MovieInfoSource | undefined>(() => {
    const configId = tmdbConfigId.value
    if (!configId || !file.value?.filename)
      return
    const query = tmdbQuery(file.value.filename, file.value.tmdbIds)
    if (query) {
      return {
        label: 'TMDB',
        lazy: true,
        info: createMovieInfoState(signal => findTmdbMovie(query, configId, signal)),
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
