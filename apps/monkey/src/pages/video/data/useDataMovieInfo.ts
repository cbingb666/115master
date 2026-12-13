import type { StashDBConfig } from '@/preferences/stashDB'
import type { CommentPage, JavInfo } from '@/utils/jav/jav'
import type { StashDBMovie } from '@/utils/stashDBMovie'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { JavBus, JavDB } from '@/utils/jav'
import { confirmJavDBAvatarMissing } from '@/utils/jav/javDB'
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

export function createMovieSources({ avNumber, pickCode, size }: MovieFile, config: Readonly<StashDBConfig>) {
  const sources: MovieInfoSource[] = []
  if (avNumber) {
    const javDB = new JavDB()
    const javBus = new JavBus()
    sources.push({
      label: javDB.source,
      getSearchUrl: code => javDB.getSearchUrl(code),
      info: createMovieInfoState(() => javDB.getInfo(avNumber)),
      getCommentLoader(movie) {
        const movieId = JavDB.getMovieId(movie.provider.detailUrl)
        if (movieId)
          return (page, signal) => javDB.getReviews(movieId, page, signal)
      },
      confirmMissingAvatar: confirmJavDBAvatarMissing,
    }, {
      label: javBus.source,
      info: createMovieInfoState(() => javBus.getInfo(avNumber)),
    })
  }
  if (config.apiKey) {
    sources.push({
      label: 'StashDB',
      lazy: true,
      info: createMovieInfoState(async (signal) => {
        const hash = await calculateStashDBOshash({ pickCode, size }, signal)
        signal.throwIfAborted()
        return createStashDBClient(config).findMovieByOshash(hash, signal)
      }),
    })
  }
  return sources
}

export function useDataMovieInfo(current: () => MovieFile | undefined) {
  const config = shallowRef(userSettings.value.stashDB)
  onScopeDispose(userSettings.watch('stashDB', (_, next) => {
    config.value = next
  }))
  const sources = computed(() => {
    const file = current()
    return file ? createMovieSources(file, config.value) : []
  })
  watch(sources, (list, _, onCleanup) => {
    onCleanup(() => list.forEach(source => source.info.abort()))
    for (const source of list) {
      if (!source.lazy)
        void source.info.load()
    }
  }, { immediate: true, flush: 'sync' })

  return {
    get sources() {
      return sources.value
    },
  }
}
