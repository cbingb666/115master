import type { JavOrigins } from '@/preferences/jav'
import type { StashDBConfig } from '@/preferences/stashDB'
import type { CommentPage, JavInfo } from '@/utils/jav/jav'
import type { StashDBMovie } from '@/utils/stashDBMovie'
import { promise } from '@115master/utils'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { DEFAULT_JAV_ORIGINS } from '@/preferences/jav'
import { JavBus, JavDB } from '@/utils/jav'
import { createStashDBClient } from '@/utils/stashDB'
import { calculateStashDBOshash } from '@/utils/stashDBOshash'
import { userSettings } from '@/utils/userSettings'

export type LoadMovieComments = (page: number, signal: AbortSignal) => Promise<CommentPage>

interface MovieFile {
  pickCode: string
  size: number
  avNumber?: string
}

type OnlineMovie = JavInfo | StashDBMovie

interface MovieInfoSource {
  label: string
  info: ReturnType<typeof createMovieInfoState>
  lazy?: boolean
  prepareOshash?: () => Promise<string>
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

  return { state, isLoading, error, load, signal: controller.signal, abort: () => controller.abort() }
}

export function createMovieSources(
  { avNumber, pickCode, size }: MovieFile,
  config: Readonly<StashDBConfig>,
  origins: Readonly<JavOrigins> = DEFAULT_JAV_ORIGINS,
) {
  const sources: MovieInfoSource[] = []
  if (avNumber) {
    const javDB = new JavDB(origins.JavDB)
    const javBus = new JavBus(origins.JavBus)
    sources.push({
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
    })
  }
  if (config.apiKey) {
    let oshash: Promise<string> | undefined
    function getOshash(signal: AbortSignal) {
      return oshash ??= calculateStashDBOshash({ pickCode, size }, signal).catch((error) => {
        oshash = undefined
        throw error
      })
    }
    const info = createMovieInfoState(async (signal) => {
      const hash = await getOshash(signal)
      signal.throwIfAborted()
      return createStashDBClient(config).findMovieByOshash(hash, signal)
    })
    sources.push({
      label: 'StashDB',
      lazy: true,
      info,
      prepareOshash: () => getOshash(info.signal),
    })
  }
  return sources
}

export function useDataMovieInfo(current: () => MovieFile | undefined) {
  const config = shallowRef(userSettings.value.stashDB)
  onScopeDispose(userSettings.watch('stashDB', (_, next) => {
    config.value = next
  }))
  const origins = shallowRef(userSettings.value.javOrigins)
  onScopeDispose(userSettings.watch('javOrigins', (_, next) => {
    origins.value = next
  }))
  const sources = computed(() => {
    const file = current()
    return file ? createMovieSources(file, config.value, origins.value) : []
  })
  watch(sources, (list, _, onCleanup) => {
    onCleanup(() => list.forEach(source => source.info.abort()))
    for (const source of list) {
      if (!source.lazy)
        void source.info.load()
    }
  }, { immediate: true, flush: 'sync' })

  async function prepareOshash(fileInfo: Promise<unknown>, active: () => boolean) {
    const initialConfig = config.value
    if (!initialConfig.apiKey || !active())
      return

    let waiting = true
    try {
      await promise.promiseWithTimeout(async () => {
        await fileInfo
        if (waiting && active() && config.value === initialConfig)
          await sources.value.find(source => source.prepareOshash)?.prepareOshash?.()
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
