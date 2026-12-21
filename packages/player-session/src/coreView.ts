import type { Ref, UnwrapNestedRefs } from 'vue'
import type { observeBuffering } from './buffering.js'
import type { AvPlayerRuntimeInfo } from './diagnostics.js'
import type { PlayerCoreAdapter } from './driver.js'
import { toReactive } from '@vueuse/core'
import { computed, shallowRef } from 'vue'

export type SeekResult = 'completed' | 'cancelled'

interface Commands {
  prepareSeek: (seconds: number, resume?: boolean) => AbortController
  seekRequested: Ref<boolean>
  seek: (seconds: number) => Promise<SeekResult>
  adjustVolume: (delta: number) => void
  skip: (value: number, isPercent?: boolean) => void
}

type AdapterView<T> = Omit<T, 'init' | 'load' | 'seek' | 'destroy' | 'reset'>

export type ActivePlayerCore<T extends PlayerCoreAdapter> = T extends PlayerCoreAdapter
  ? Readonly<UnwrapNestedRefs<AdapterView<T> & Commands>>
  : never

export type PlaybackCore = ActivePlayerCore<PlayerCoreAdapter> & {
  readonly displayAspectRatio?: number
  readonly runtimeInfo?: AvPlayerRuntimeInfo
  readonly getRenderTime?: () => number
}

interface CoreViewOptions<T extends PlayerCoreAdapter> {
  adapter: T
  signal: AbortSignal
  playbackRate: Ref<number>
  monitor: ReturnType<typeof observeBuffering>
  onSeekError: (cause: unknown) => void
}

export function createCoreView<T extends PlayerCoreAdapter>({
  adapter,
  signal,
  playbackRate,
  onSeekError,
  monitor,
}: CoreViewOptions<T>): ActivePlayerCore<T> {
  const { init: _init, load: _load, seek, destroy: _destroy, reset: _reset, ...state } = adapter

  let cancelPendingSeek: (() => void) | undefined
  const seekRequested = shallowRef(false)

  async function seekTo(seconds: number): Promise<SeekResult> {
    if (signal.aborted)
      return 'cancelled'

    monitor.seek(seconds)
    seekRequested.value = true
    cancelPendingSeek?.()
    const attempt = { cancelled: false }
    const cancelled = new Promise<SeekResult>((resolve) => {
      cancelPendingSeek = () => {
        attempt.cancelled = true
        resolve('cancelled')
      }
    })
    const cancel = cancelPendingSeek!
    signal.addEventListener('abort', cancel, { once: true })

    try {
      const seeking = seek(seconds).then((): SeekResult => 'completed')
      const result = await Promise.race([seeking, cancelled])
      return attempt.cancelled ? 'cancelled' : result
    }
    catch (cause) {
      if (attempt.cancelled)
        return 'cancelled'
      throw cause
    }
    finally {
      signal.removeEventListener('abort', cancel)
      if (cancelPendingSeek === cancel)
        cancelPendingSeek = undefined
    }
  }

  const commands: Commands = {
    prepareSeek: monitor.prepareSeek,
    seekRequested,
    seek: seekTo,
    adjustVolume(delta) {
      adapter.setVolume(Math.min(Math.max(0, adapter.volume.value + delta), 100))
    },
    skip(value, isPercent = false) {
      const duration = adapter.duration.value
      const time = isPercent ? value * duration : adapter.currentTime.value + value
      void seekTo(Math.min(Math.max(0, time), duration)).catch(onSeekError)
    },
  }

  const view = toReactive({
    ...state,
    ...commands,
    paused: computed(() => monitor.pendingPaused ?? adapter.paused.value),
    togglePlay() {
      const paused = monitor.pendingPaused
      if (paused === undefined)
        return adapter.togglePlay()
      monitor.setPlaying(paused)
      return Promise.resolve()
    },
    pause() {
      monitor.setPlaying(false)
      if (monitor.pendingPaused !== undefined)
        return Promise.resolve()
      return adapter.pause()
    },
    play(): Promise<void> {
      monitor.setPlaying(true)
      if (monitor.pendingPaused !== undefined)
        return Promise.resolve()
      return adapter.play().catch((cause) => {
        if (adapter.paused.value)
          monitor.syncPaused(true)
        throw cause
      })
    },
    setPlaybackRate(rate: number): void {
      if (signal.aborted)
        return
      adapter.setPlaybackRate(rate)
      playbackRate.value = adapter.playbackRate.value
    },
  })
  return view as ActivePlayerCore<T>
}
