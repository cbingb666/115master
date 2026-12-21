import type { Ref } from 'vue'
import type { PlayerCoreAdapter } from './driver.js'
import { shallowRef, watch } from 'vue'

interface Observation {
  phase: 'startup' | 'playing' | 'seek'
  started: number
  lastProgress: number
  position: number
  observed: number
  sampledAt: number
  buffered: number
}

function bufferedEnd(adapter: PlayerCoreAdapter, time: number) {
  const video = adapter.getRenderElement()
  if (video && 'buffered' in video) {
    const ranges = video.buffered
    for (let i = 0; i < ranges.length; i++) {
      if (ranges.start(i) <= time && time <= ranges.end(i))
        return ranges.end(i)
    }
  }
  return 0
}

interface BufferingOptions {
  adapter: PlayerCoreAdapter
  enabled?: Readonly<Ref<boolean>>
  scrubbing: Readonly<Ref<boolean>>
  host: Readonly<Ref<HTMLElement | null>>
  signal: AbortSignal
  play: boolean
  startTime: number
  recovering: boolean
  endRecovery: () => void
  onTimeout: (position: number) => void
}

export function observeBuffering(options: BufferingOptions) {
  const { adapter, enabled, signal } = options
  const playing = shallowRef(options.play)
  let target: number | undefined
  const pendingSeek = shallowRef<AbortController>()
  let observation: Observation | undefined
  let recovering = options.recovering
  let started = false

  function begin(now: number): Observation {
    const position = target ?? (started ? adapter.currentTime.value : options.startTime)
    return {
      phase: target !== undefined ? 'seek' : started ? 'playing' : 'startup',
      started: now,
      lastProgress: now,
      position,
      observed: adapter.currentTime.value,
      sampledAt: now,
      buffered: bufferedEnd(adapter, position),
    }
  }

  function sample() {
    const now = performance.now()
    if (options.host.value?.ownerDocument.hidden || (observation && now - observation.sampledAt > 2500)) {
      observation = undefined
      return
    }
    const state = observation ??= begin(now)
    state.sampledAt = now
    /** 提交跳转前，旧位置的时钟和缓存不能给新目标续期。 */
    const time = adapter.currentTime.value
    const moved = time > state.observed + 0.01
    state.observed = time
    if (!pendingSeek.value && !adapter.paused.value && moved && time > state.position + 0.01) {
      started = true
      endRecovery()
      target = undefined
      observation = begin(now)
      return
    }
    const buffered = pendingSeek.value ? state.buffered : bufferedEnd(adapter, state.position)
    if (buffered > state.buffered + 0.25) {
      state.buffered = buffered
      state.lastProgress = now
    }
    const limit = recovering ? 8000 : state.phase === 'startup' ? 15000 : 10000
    const grace = recovering ? 0 : 5000
    if (now - state.lastProgress >= limit || now - state.started >= limit + grace)
      options.onTimeout(target ?? (time > 0 ? time : state.position))
  }

  function setPlaying(value: boolean) {
    playing.value = value
  }

  function stopPlayback() {
    pendingSeek.value?.abort()
    playing.value = false
  }

  function endRecovery() {
    if (recovering) {
      recovering = false
      options.endRecovery()
    }
  }

  function syncPaused(paused: boolean) {
    if (!pendingSeek.value)
      setPlaying(!paused)
  }

  watch(adapter.paused, syncPaused, { flush: 'sync' })
  const stop = watch([
    () => enabled?.value,
    () => !options.scrubbing.value && playing.value && adapter.manualStart.value === 'none'
      && !(adapter.paused.value && adapter.isSuspended.value),
  ], ([allowed, active], _, onCleanup) => {
    if (!allowed)
      endRecovery()
    if (!allowed || !active)
      return
    observation = begin(performance.now())
    const timer = setInterval(sample, 500)
    onCleanup(() => {
      clearInterval(timer)
      observation = undefined
    })
  }, { immediate: true, flush: 'sync' })
  signal.addEventListener('abort', () => {
    stop()
    pendingSeek.value?.abort()
  }, { once: true })

  return {
    setPlaying,
    syncPaused,
    stopPlayback,
    /** 等待临时暂停时，驱动的 paused 是命令执行状态，控件和检测共用用户的最新意图。 */
    get pendingPaused() {
      return pendingSeek.value ? !playing.value : undefined
    },
    prepareSeek(seconds: number, resume = true) {
      pendingSeek.value?.abort()
      const controller = new AbortController()
      pendingSeek.value = controller
      controller.signal.addEventListener('abort', () => {
        if (pendingSeek.value === controller) {
          pendingSeek.value = undefined
          target = undefined
          playing.value = false
        }
      }, { once: true })
      target = seconds
      if (observation)
        observation = begin(performance.now())
      playing.value = resume
      return controller
    },
    seek(seconds: number) {
      if (pendingSeek.value && target === seconds) {
        pendingSeek.value = undefined
        return
      }
      pendingSeek.value?.abort()
      target = seconds
      if (observation)
        observation = begin(performance.now())
    },
  }
}
