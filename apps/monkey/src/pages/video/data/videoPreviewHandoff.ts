import type { PlayerDriver } from '@115master/player-drivers'
import type { PreparedPlayback, VideoSource } from '@115master/player-session'
import type { RouteLocationRaw, Router } from 'vue-router'
import { randomUUID } from '@/utils/randomUUID'

const STATE_KEY = 'previewNavigation'
const HANDOFF_TIMEOUT_MS = 10_000

export interface PreviewPlayback {
  pickCode: string
  seconds: number
  positionChosen: boolean
  sources: VideoSource[]
  playback: PreparedPlayback<PlayerDriver>
}

interface PreviewHandoff extends Pick<PreviewPlayback, 'seconds' | 'sources' | 'playback'> {
  dispose: () => void
}

let pending: { matches: (router: Router, pickCode: string) => boolean, claim: () => PreviewHandoff, dispose: () => void } | undefined

export function openVideoFromPreview(router: Router, { pickCode, seconds, positionChosen, sources, playback }: PreviewPlayback) {
  pending?.dispose()
  let prepared: PreparedPlayback<PlayerDriver> | undefined = playback
  const token = randomUUID()
  const from = router.currentRoute.value
  const lifetime = new AbortController()
  const destination = {
    name: 'video',
    params: { pickCode },
    query: positionChosen ? { t: Math.floor(seconds) } : {},
    state: { [STATE_KEY]: token },
  } satisfies RouteLocationRaw
  const targetPath = router.resolve(destination).fullPath
  const stopNavigationWatch = router.afterEach((to, previous, failure) => {
    if (!failure && (to.redirectedFrom || previous !== from || !matches(router, pickCode)))
      dispose()
  })
  const timeout = setTimeout(dispose, HANDOFF_TIMEOUT_MS)
  const handoff: PreviewHandoff = {
    seconds,
    sources,
    playback: {
      take: (mediaId, sources) => release()?.take(mediaId, sources),
      dispose,
    },
    dispose,
  }
  const entry = { matches, claim, dispose }

  function matches(currentRouter: Router, currentPickCode: string) {
    const route = currentRouter.currentRoute.value
    return currentRouter === router
      && currentPickCode === pickCode
      && route.name === 'video'
      && route.params.pickCode === pickCode
      && route.fullPath === targetPath
      && !route.redirectedFrom
      && router.options.history.state[STATE_KEY] === token
  }

  function clearPending() {
    if (pending === entry)
      pending = undefined
    clearTimeout(timeout)
    stopNavigationWatch()
  }

  function release() {
    lifetime.abort()
    const current = prepared
    prepared = undefined
    return current
  }

  function claim() {
    clearPending()
    return handoff
  }

  function dispose() {
    clearPending()
    release()?.dispose()
  }

  pending = entry
  window.addEventListener('pagehide', dispose, { signal: lifetime.signal })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden)
      dispose()
  }, { signal: lifetime.signal })
  return router.push(destination).then((failure) => {
    if (failure)
      dispose()
  }, dispose)
}

export function takeVideoPreviewHandoff(router: Router, pickCode: string) {
  if (pending?.matches(router, pickCode))
    return pending.claim()
}
