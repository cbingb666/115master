import type { Ref } from 'vue'
import type { CommentPage, JavInfo } from '@/utils/jav/jav'
import { promise } from '@115master/utils'
import { getCurrentScope, onScopeDispose, shallowRef } from 'vue'
import { JavBus, JavDB } from '@/utils/jav'
import { confirmJavDBAvatarMissing } from '@/utils/jav/javDB'

export type LoadMovieComments = (page: number, signal: AbortSignal) => Promise<CommentPage>

interface MovieInfoState {
  state: Ref<JavInfo | null | undefined>
  isLoading: Ref<boolean>
  isReady: Ref<boolean>
  error: Ref<unknown>
  load: (avNumber: string) => Promise<void>
  clear: () => void
}

interface MovieInfoSource {
  label: string
  info: MovieInfoState
  getSearchUrl: (avNumber: string) => string
  getCommentLoader?: (detailUrl: string) => LoadMovieComments | undefined
  confirmMissingAvatar?: (url: string, status: number, signal: AbortSignal) => Promise<boolean>
}

function createMovieInfoState(getInfo: (avNumber: string) => Promise<JavInfo | undefined>): MovieInfoState {
  const state = shallowRef<JavInfo | null | undefined>(undefined)
  const isLoading = shallowRef(false)
  const isReady = shallowRef(false)
  const error = shallowRef<unknown>(undefined)
  let requestId = 0

  async function load(avNumber: string) {
    const id = ++requestId
    state.value = undefined
    error.value = undefined
    isReady.value = false
    isLoading.value = true
    try {
      const result = await getInfo(avNumber)
      if (id !== requestId)
        return
      state.value = result ?? null
      isReady.value = true
    }
    catch (err) {
      if (id !== requestId)
        return
      error.value = err
    }
    finally {
      if (id === requestId)
        isLoading.value = false
    }
  }

  function clear() {
    requestId++
    state.value = null
    error.value = undefined
    isLoading.value = false
    isReady.value = false
  }

  return { state, isLoading, isReady, error, load, clear }
}

export function useDataMovieInfo() {
  const javDB = new JavDB()
  const javBus = new JavBus()

  const sources: readonly [MovieInfoSource, ...MovieInfoSource[]] = [
    {
      label: javDB.source,
      getSearchUrl: avNumber => javDB.getSearchUrl(avNumber),
      info: createMovieInfoState(async (avNumber) => {
        const info = await javDB.getInfo(avNumber)
        await promise.promiseDelay(1000)
        return info
      }),
      getCommentLoader(detailUrl) {
        const movieId = JavDB.getMovieId(detailUrl)
        if (movieId)
          return (page, signal) => javDB.getReviews(movieId, page, signal)
      },
      confirmMissingAvatar: confirmJavDBAvatarMissing,
    },
    {
      label: javBus.source,
      getSearchUrl: avNumber => javBus.getSearchUrl(avNumber),
      info: createMovieInfoState(avNumber => javBus.getInfo(avNumber)),
    },
  ]

  function load(avNumber: string) {
    for (const { info } of sources)
      void info.load(avNumber)
  }

  function clear() {
    for (const { info } of sources)
      info.clear()
  }

  if (getCurrentScope())
    onScopeDispose(clear)

  return { sources, load, clear }
}
