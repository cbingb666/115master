import type { DriverEnvironment, PlaybackEvent, PlayerCoreAdapter, PlayerCoreType, PreferredPlayerCore, PreparedPlayback, VideoSource } from '../index.js'
import { afterEach, expect, vi } from 'vitest'
import { effectScope, nextTick, ref, shallowRef } from 'vue'
import { usePlaybackSession, usePlayerCoreState } from '../index.js'

export const original: VideoSource = { name: '原画', url: '/original', type: 'auto', extension: 'MP4', quality: 100 }
export const hls: VideoSource = { name: '转码', url: '/hls', type: 'hls', extension: 'm3u8', quality: 80 }

function createAdapter(type: PlayerCoreType) {
  const state = usePlayerCoreState()
  const renderer = document.createElement('video')
  const play = vi.fn(async () => {
    state.paused.value = false
  })
  const pause = vi.fn(async () => {
    state.paused.value = true
  })
  return {
    ...state,
    type,
    play,
    pause,
    togglePlay: async () => state.paused.value ? play() : pause(),
    setVolume: (value: number) => { state.volume.value = value },
    setMute: (value: boolean) => { state.muted.value = value },
    toggleMute: () => { state.muted.value = !state.muted.value },
    setAutoPlay: (value: boolean) => { state.autoPlay.value = value },
    setPlaybackRate: vi.fn((value: number) => { state.playbackRate.value = value }),
    resumeSuspended: async () => {},
    getRenderElement: () => renderer,
    init: vi.fn<PlayerCoreAdapter['init']>(async (host) => { host.append(renderer) }),
    load: vi.fn<PlayerCoreAdapter['load']>(async (_url, time = 0, autoPlay = state.autoPlay.value) => {
      state.currentTime.value = time
      state.paused.value = !autoPlay
      state.canplay.value = true
      state.loaded.value = true
      state.isLoading.value = false
    }),
    seek: vi.fn<PlayerCoreAdapter['seek']>(async () => {}),
    destroy: vi.fn<PlayerCoreAdapter['destroy']>(async () => { renderer.remove() }),
  } satisfies PlayerCoreAdapter
}

interface DriverFixture {
  adapter: ReturnType<typeof createAdapter>
  events: DriverEnvironment['events']
  diagnosticsVisible: DriverEnvironment['isDiagnosticsVisible']
  reducedMp4Buffer: boolean
}

interface TestSessionOptions {
  sources?: VideoSource[]
  fallbackSources?: Promise<VideoSource[]>
  autoPlay?: boolean
  preparedPlayback?: PreparedPlayback<ReturnType<typeof createAdapter>>
  isDiagnosticsVisible?: () => boolean
  preferredCore?: PreferredPlayerCore
  quality?: number
  support?: { mp4?: boolean, hls?: boolean, nativeHls?: boolean }
}

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  try {
    await Promise.all(cleanups.splice(0).map(cleanup => cleanup()))
  }
  finally {
    vi.useRealTimers()
  }
})

export function setup({
  sources: initialSources = [original, hls],
  fallbackSources: initialFallbackSources,
  autoPlay = false,
  preparedPlayback,
  isDiagnosticsVisible,
  preferredCore = 'auto',
  quality,
  support = {},
}: TestSessionOptions = {}) {
  const sources = ref(initialSources)
  const fallbackSources = shallowRef(initialFallbackSources)
  const mediaId = ref('episode-1')
  const sourceError = shallowRef<Error>()
  const preferred = ref(preferredCore)
  const preferences = { autoSwitchOnBuffering: ref(true), autoPlay: ref(autoPlay), muted: ref(false), playbackRate: ref(1), volume: ref(50), quality: ref(quality) }
  const drivers: DriverFixture[] = []
  const configureNextDriver = vi.fn<(driver: DriverFixture) => void>()
  const onEvent = vi.fn<(event: PlaybackEvent) => void>()
  const scope = effectScope()
  const host = document.createElement('div')
  const session = scope.run(() => usePlaybackSession({
    mediaId: () => mediaId.value,
    sources: () => sources.value,
    fallbackSources: () => fallbackSources.value,
    sourceError: () => sourceError.value,
    startTime: () => 5,
    preferredCore: () => preferred.value,
    playerElement: shallowRef(host),
    preparedPlayback: () => preparedPlayback,
    isDiagnosticsVisible,
    preferences,
    support: {
      supportsHls: () => support.hls ?? true,
      supportsMp4: () => support.mp4 ?? true,
      supportsNativeHls: () => support.nativeHls ?? false,
    },
    createDriver(type, { events, isDiagnosticsVisible: diagnosticsVisible }, { reducedMp4Buffer }) {
      const driver = { adapter: createAdapter(type), events, diagnosticsVisible, reducedMp4Buffer }
      drivers.push(driver)
      configureNextDriver(driver)
      return driver.adapter
    },
    onEvent,
  }))!
  cleanups.push(async () => {
    scope.stop()
    await session.dispose()
  })
  return { session, scope, host, drivers, sources, fallbackSources, mediaId, sourceError, preferred, preferences, configureNextDriver, onEvent }
}

export async function loaded(drivers: DriverFixture[], count: number) {
  await vi.waitFor(() => {
    expect(drivers).toHaveLength(count)
    expect(drivers[count - 1].adapter.load).toHaveBeenCalledOnce()
  }, { interval: 1 })
  await nextTick()
  return drivers[count - 1]
}

export function deferred<T = void>() {
  let resolve!: (value: T) => void
  let reject!: (cause: Error) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}
