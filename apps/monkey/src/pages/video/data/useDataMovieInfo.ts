import type { CommentPage, JavInfo } from '@/utils/jav/jav'
import { promise } from '@115master/utils'
import { useAsyncState } from '@vueuse/core'
import { JavBus, JavDB } from '@/utils/jav'
import { confirmJavDBAvatarMissing } from '@/utils/jav/javDB'

export type LoadMovieComments = (page: number, signal: AbortSignal) => Promise<CommentPage>

interface MovieInfoSource {
  label: string
  info: ReturnType<typeof useMovieInfoState>
  getSearchUrl: (avNumber: string) => string
  getCommentLoader?: (detailUrl: string) => LoadMovieComments | undefined
  confirmMissingAvatar?: (url: string, status: number, signal: AbortSignal) => Promise<boolean>
}

function useMovieInfoState(getInfo: (avNumber: string) => Promise<JavInfo | undefined>) {
  return useAsyncState<JavInfo | null | undefined, [avNumber: string]>(
    getInfo,
    undefined,
    { immediate: false },
  )
}

export function useDataMovieInfo() {
  const javDB = new JavDB()
  const javBus = new JavBus()

  const sources: readonly [MovieInfoSource, ...MovieInfoSource[]] = [
    {
      label: javDB.source,
      getSearchUrl: avNumber => javDB.getSearchUrl(avNumber),
      info: useMovieInfoState(async (avNumber) => {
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
      info: useMovieInfoState(avNumber => javBus.getInfo(avNumber)),
    },
  ]

  function load(avNumber: string) {
    for (const { info } of sources)
      void info.execute(0, avNumber)
  }

  function clear() {
    for (const { info } of sources)
      info.state.value = null
  }

  return { sources, load, clear }
}
