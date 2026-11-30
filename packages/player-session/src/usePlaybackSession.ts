import type { Logger } from '@115master/shared'
import type { Ref } from 'vue'
import type { DriverSupport, PlayerCandidate } from './candidates.js'
import type { PreferredPlayerCore } from './coreType.js'
import type { ActivePlayerCore } from './coreView.js'
import type { DriverEnvironment, PlayerCoreAdapter } from './driver.js'
import type { MediaEvents, PlaybackEvent } from './events.js'
import type { VideoSource } from './videoSource.js'
import { syncRef, useDebounceFn } from '@vueuse/core'
import { computed, effectScope, nextTick, onScopeDispose, shallowRef, watch } from 'vue'
import { getPlayerCandidates } from './candidates.js'
import { PlayerCoreType } from './coreType.js'
import { createCoreView } from './coreView.js'
import { VIDEO_CATCH_ERROES } from './driver.js'
import { EventMitt } from './eventMitt.js'
import { EVENTS } from './events.js'
import { xPlayerLogger } from './logger.js'

interface PlaybackPreferences {
  autoPlay: Ref<boolean>
  muted: Ref<boolean>
  playbackRate: Ref<number>
  volume: Ref<number>
  quality: Ref<number | undefined>
}

interface PlaybackSessionOptions<T extends PlayerCoreAdapter> {
  mediaId: () => string
  sources: () => VideoSource[]
  sourceError: () => Error | undefined
  startTime: () => number
  preferredCore: () => PreferredPlayerCore | undefined
  playerElement: Readonly<Ref<HTMLDivElement | null>>
  preferences: PlaybackPreferences
  support: DriverSupport
  createDriver: (type: PlayerCoreType, environment: DriverEnvironment, options: { reducedMp4Buffer: boolean }) => T
  onEvent?: (event: PlaybackEvent) => void
  logger?: Logger
}

type RecoveryReason = 'video-track-loss' | 'dropped-frames' | 'playback-failed' | 'source-unavailable' | 'buffer-full'

type SourceRecovery
  = | { kind: 'switching', reason: RecoveryReason, cause: unknown }
    | { kind: 'recovered', reason: RecoveryReason, cause: unknown }
    | { kind: 'degraded', reason: 'dropped-frames' | 'source-unavailable', cause: unknown }

interface Selection {
  source: VideoSource
  playerCoreType?: PlayerCoreType
  lastTime: number
  paused?: boolean
  expectVideoTrack?: boolean
}

function isMp4BufferFull(error: unknown) {
  // xgplayer 会将原始 DOMException 包在 originError 中。
  for (let depth = 0; depth < 3 && error && typeof error === 'object'; depth++) {
    const { name, message, originError } = error as { name?: unknown, message?: unknown, originError?: unknown }
    if (name === 'QuotaExceededError' || (typeof message === 'string' && message.includes('SourceBuffer is full')))
      return true
    error = originError
  }
  return false
}

function findClosestSourceByQuality(sources: VideoSource[], quality: number): VideoSource | undefined {
  let nearest: VideoSource | undefined
  for (const source of sources) {
    if (!nearest || Math.abs(source.quality - quality) < Math.abs(nearest.quality - quality))
      nearest = source
  }
  return nearest
}

export function usePlaybackSession<T extends PlayerCoreAdapter>(options: PlaybackSessionOptions<T>) {
  const logger = (options.logger ?? xPlayerLogger).sub('session')
  const events = new EventMitt<MediaEvents>()
  const list = computed(options.sources)
  const selectionSource = shallowRef<VideoSource | null>(null)
  const active = shallowRef<CoreBinding>()
  const playerCore = computed(() => active.value?.view)
  const current = computed(() => active.value?.source ?? selectionSource.value)
  const feedback = shallowRef<SourceRecovery | { kind: 'fatal', cause: unknown }>()
  const fatalError = computed(() => {
    if (feedback.value?.kind === 'fatal')
      return feedback.value.cause
    if (!list.value.length)
      return options.sourceError()
  })
  const canRetry = computed(() => feedback.value?.kind === 'fatal')
  const recovery = computed(() => feedback.value?.kind === 'fatal' ? undefined : feedback.value)
  const temporaryRate = shallowRef<number>()
  const effectiveRate = computed(() => temporaryRate.value ?? options.preferences.playbackRate.value)

  type Core = ActivePlayerCore<T>
  interface CoreBinding {
    source: VideoSource
    adapter: T
    view: Core
    controller: AbortController
    events: EventMitt<MediaEvents>
    stop: () => void
    initialized: boolean
  }

  let revision = 0
  let switching = Promise.resolve()
  let disposed = false
  let selection: Selection | undefined
  interface Attempt {
    request: number
    mediaId: string
    candidates: PlayerCandidate[]
    index: number
    lastTime: number
    paused?: boolean
    expectVideoTrack?: boolean
    reducedMp4Buffer?: boolean
    core?: CoreBinding
    loaded: boolean
    failed: boolean
    fallback?: Promise<void>
  }
  let activeAttempt: Attempt | undefined
  const isInterrupt = shallowRef(false)
  const isSwitching = shallowRef(false)

  function setTemporaryPlaybackRate(rate?: number) {
    temporaryRate.value = rate
  }

  watch(effectiveRate, (rate) => {
    const binding = active.value
    if (!binding || binding.controller.signal.aborted)
      return
    if (binding.initialized)
      binding.adapter.setPlaybackRate(rate)
    else
      binding.adapter.playbackRate.value = rate
  }, { flush: 'sync' })

  function bindCore(attempt: Attempt, candidate: PlayerCandidate): CoreBinding {
    const driverEvents = new EventMitt<MediaEvents>()
    const controller = new AbortController()
    const scope = effectScope(true)
    const stop = () => {
      controller.abort()
      scope.stop()
      driverEvents.emitter.all.clear()
    }

    try {
      const binding = scope.run(() => {
        const environment: DriverEnvironment = { events: driverEvents, logger }
        if (candidate.type === PlayerCoreType.Native && attempt.expectVideoTrack)
          environment.expectVideoTrack = true
        const adapter = options.createDriver(candidate.type, environment, {
          reducedMp4Buffer: attempt.reducedMp4Buffer ?? false,
        })
        const { muted, volume, autoPlay, playbackRate } = options.preferences
        syncRef(muted, adapter.muted)
        syncRef(volume, adapter.volume)
        syncRef(autoPlay, adapter.autoPlay)
        adapter.playbackRate.value = effectiveRate.value
        const view = createCoreView({
          adapter,
          signal: controller.signal,
          playbackRate,
          onSeekError: cause => logger.warn('跳转失败', cause),
        })
        return { source: candidate.source, adapter, view, controller, events: driverEvents, stop, initialized: false }
      })
      if (!binding)
        throw new Error('播放器内核作用域已停止')

      driverEvents.emitter.on('*', (event, payload) => {
        if (event === EVENTS.RENDER_HOST_CHANGE || !isActive(attempt) || active.value !== binding)
          return
        events.emit(event, payload)
        const data = { mediaId: attempt.mediaId, seconds: binding.view.currentTime }
        if (event === EVENTS.ERROR) {
          options.onEvent?.({ ...data, kind: event, cause: payload })
          void failAttempt(attempt, payload)
          return
        }
        options.onEvent?.({ ...data, kind: event })
        if (event === EVENTS.CANPLAY)
          markRecovered(attempt)
      })
      return binding
    }
    catch (cause) {
      stop()
      throw cause
    }
  }

  function renderHostChanged(host: Window) {
    active.value?.events.emit(EVENTS.RENDER_HOST_CHANGE, host)
  }
  events.on(EVENTS.RENDER_HOST_CHANGE, renderHostChanged)

  function transition(request: number, attempt?: Attempt) {
    active.value?.controller.abort()
    const task = switching.then(async () => {
      if (request !== revision)
        return
      const previous = active.value
      active.value = undefined
      if (previous) {
        previous.stop()
        await previous.adapter.destroy()
      }
      await nextTick()
      if (!attempt || !isActive(attempt))
        return
      const candidate = attempt.candidates[attempt.index]!
      const binding = bindCore(attempt, candidate)
      attempt.core = binding
      active.value = binding
      return binding
    })
    switching = task.then(() => {}, () => {})
    return task
  }

  function markRecovered(attempt: Attempt) {
    const status = feedback.value
    if (status?.kind !== 'switching' || !attempt.loaded || !isActive(attempt) || attempt.core !== active.value)
      return
    if (attempt.core && hasPlayableMedia(attempt.core.view))
      feedback.value = { ...status, kind: 'recovered' }
  }

  function isActive(attempt: Attempt) {
    return !disposed && !attempt.failed && attempt.request === revision && activeAttempt === attempt
      && attempt.mediaId === options.mediaId()
  }

  function playbackTime() {
    if (activeAttempt && !activeAttempt.loaded)
      return activeAttempt.lastTime
    return playerCore.value?.currentTime ?? 0
  }

  function playbackPaused() {
    if (activeAttempt && !activeAttempt.loaded && activeAttempt.paused !== undefined)
      return activeAttempt.paused
    return playerCore.value?.paused ?? true
  }

  function hasPlayableMedia(core: Core) {
    /** Native/MSE 的 load 可能只等到元数据。AVPlayer 已加载时也可能被浏览器拦截自动播放。 */
    return core.canplay || core.manualStart === 'ready' || (core.type === PlayerCoreType.AvPlayer && core.loaded)
  }

  /** 事件和 load 拒绝共享失败入口。MP4 配额耗尽时允许缩短缓冲重试一次。 */
  function failAttempt(attempt: Attempt, error: unknown): Promise<void> {
    if (error instanceof DOMException && ['AbortError', 'NotAllowedError'].includes(error.name))
      return Promise.resolve()
    if (attempt.failed && !disposed && attempt.request === revision)
      return attempt.fallback ?? Promise.resolve()
    if (!isActive(attempt))
      return Promise.resolve()
    if (attempt.core && attempt.core !== active.value)
      return Promise.resolve()

    const core = attempt.core?.view
    const retryMp4 = core?.type === PlayerCoreType.Mp4 && !attempt.reducedMp4Buffer && isMp4BufferFull(error)
    const nextIndex = retryMp4 ? attempt.index : attempt.index + 1
    if (nextIndex >= attempt.candidates.length && attempt.loaded && error === VIDEO_CATCH_ERROES.VIDEO_FRAMED_DROPPED) {
      // 丢帧来自视频帧回调，当前核心仍在提交画面。
      feedback.value = { kind: 'degraded', reason: 'dropped-frames', cause: error }
      return Promise.resolve()
    }

    attempt.failed = true
    attempt.core?.controller.abort()
    if (nextIndex >= attempt.candidates.length) {
      feedback.value = { kind: 'fatal', cause: error ?? new Error('当前视频无法播放') }
      if (attempt.core)
        attempt.core.adapter.isLoading.value = false
      return Promise.resolve()
    }

    let reason: RecoveryReason = 'playback-failed'
    if (retryMp4)
      reason = 'buffer-full'
    else if (error === VIDEO_CATCH_ERROES.VIDEO_TRACK_LOSS)
      reason = 'video-track-loss'
    else if (error === VIDEO_CATCH_ERROES.VIDEO_FRAMED_DROPPED)
      reason = 'dropped-frames'
    feedback.value = { kind: 'switching', reason, cause: error }
    logger.warn(retryMp4 ? 'MP4 播放缓冲区已满，缩短缓冲后重试当前视频源' : '当前视频源播放失败，尝试下一个播放器核心或视频源')

    const lastTime = attempt.loaded ? core?.currentTime ?? attempt.lastTime : attempt.lastTime
    const paused = attempt.loaded
      ? core?.paused ?? true
      : attempt.paused ?? !options.preferences.autoPlay.value
    attempt.fallback = runAttempt({
      request: attempt.request,
      mediaId: attempt.mediaId,
      candidates: attempt.candidates,
      index: nextIndex,
      lastTime,
      paused,
      expectVideoTrack: attempt.expectVideoTrack,
      reducedMp4Buffer: retryMp4,
      loaded: false,
      failed: false,
    })
    return attempt.fallback
  }

  async function runAttempt(attempt: Attempt): Promise<void> {
    if (disposed || attempt.request !== revision)
      return
    activeAttempt = attempt
    const candidate = attempt.candidates[attempt.index]!
    selectionSource.value = candidate.source

    try {
      const binding = await transition(attempt.request, attempt)
      if (!binding || !isActive(attempt))
        return
      const element = options.playerElement.value
      if (!element)
        throw new Error('找不到视频渲染容器')

      const core = binding.adapter
      await core.init(element)
      if (!isActive(attempt) || binding !== active.value) {
        await attempt.fallback
        return
      }
      binding.initialized = true
      const load = attempt.paused === undefined
        ? core.load(candidate.source.url, attempt.lastTime)
        : core.load(candidate.source.url, attempt.lastTime, !attempt.paused)
      await load.catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === 'NotAllowedError'))
          throw error
      })
      if (!isActive(attempt) || binding !== active.value) {
        await attempt.fallback
        return
      }
      attempt.loaded = true
      markRecovered(attempt)
    }
    catch (error) {
      await failAttempt(attempt, error)
    }
  }

  /** 新的主动选择重新建立候选链，允许重试默认核心。 */
  const initializeVideo = async (next: Selection, keepPlayingIfUnavailable = false) => {
    if (disposed)
      return false
    const { source, playerCoreType, lastTime, paused, expectVideoTrack } = next
    const hls = list.value.find(item => item.type === 'hls')
    const preferredCore = options.preferredCore()
    const candidates = getPlayerCandidates(options.support, source, hls, preferredCore, playerCoreType)
    const unavailable = new Error('当前浏览器没有可用的播放核心')
    const core = playerCore.value
    if (!candidates.length && keepPlayingIfUnavailable && core && activeAttempt?.loaded
      && !activeAttempt.failed && isActive(activeAttempt) && activeAttempt.core === active.value && hasPlayableMedia(core)) {
      feedback.value = { kind: 'degraded', reason: 'source-unavailable', cause: unavailable }
      return false
    }

    const request = ++revision
    selection = next
    feedback.value = undefined
    if (source.type === 'hls') {
      const otherSource = findClosestSourceByQuality(list.value.filter(item => item.type !== 'hls'), source.quality)
      if (otherSource) {
        const originalCandidates = getPlayerCandidates(options.support, otherSource, undefined, preferredCore, playerCoreType)
        if (!candidates.length && originalCandidates.length)
          feedback.value = { kind: 'switching', reason: 'source-unavailable', cause: unavailable }
        candidates.push(...originalCandidates)
      }
    }
    if (!candidates.length) {
      activeAttempt = undefined
      selectionSource.value = source
      let error: unknown = unavailable
      try {
        await transition(request)
      }
      catch (cause) {
        error = cause
      }
      if (disposed || request !== revision)
        return false
      feedback.value = { kind: 'fatal', cause: error ?? unavailable }
      return true
    }

    await runAttempt({ request, mediaId: options.mediaId(), candidates, index: 0, lastTime, paused, expectVideoTrack, loaded: false, failed: false })
    return true
  }

  const retry = async () => {
    if (feedback.value?.kind !== 'fatal' || !selection)
      return
    const { lastTime, paused } = selection
    const time = activeAttempt ? playbackTime() : lastTime
    const wasPaused = activeAttempt?.loaded ? playbackPaused() : activeAttempt?.paused ?? paused
    await initializeVideo({ ...selection, lastTime: time, paused: wasPaused })
  }

  const changeQuality = async (source: VideoSource) => {
    if (!playerCore.value && !activeAttempt && !current.value) {
      throw new Error('player is not found')
    }
    const currentTime = playbackTime()
    const paused = playbackPaused()
    const core = playerCore.value
    const hasVideoDimensions = core && core.videoWidth > 0 && core.videoHeight > 0
    const expectVideoTrack = paused && activeAttempt && isActive(activeAttempt)
      && (activeAttempt.expectVideoTrack || (activeAttempt.core === active.value && hasVideoDimensions))
    const initializing = initializeVideo({ source, lastTime: currentTime, paused, expectVideoTrack }, true)
    const request = revision

    const accepted = await initializing
    if (!accepted || request !== revision)
      return

    options.preferences.quality.value = source.quality
  }

  async function cycleQuality(direction: 1 | -1): Promise<void> {
    const selected = current.value
    const sources = list.value
    if (!selected || sources.length <= 1)
      return

    const currentIndex = sources.findIndex(item => item.quality === selected.quality)
    if (currentIndex === -1)
      return

    const nextIndex = (currentIndex + direction + sources.length) % sources.length
    await changeQuality(sources[nextIndex])
  }

  const cycleQualityUp = async () => {
    await cycleQuality(1)
  }

  const cycleQualityDown = async () => {
    await cycleQuality(-1)
  }

  /** 中断源 */
  const interruptSource = () => {
    isInterrupt.value = true
    feedback.value = undefined
    void transition(++revision).catch(() => logger.error('销毁播放器失败'))
  }

  /** 恢复源 */
  const resumeSource = () => {
    isInterrupt.value = false
    if (current.value)
      void initializeVideo({ source: current.value, lastTime: 0 })
  }

  /** 切换播放器核心的实际实现 */
  const switchPlayerCoreImpl = async (type: PlayerCoreType) => {
    if (disposed)
      return
    if (isSwitching.value) {
      logger.warn('正在切换播放器核心，忽略此次操作')
      return
    }

    if (!current.value) {
      throw new Error('当前没有视频源')
    }

    isSwitching.value = true

    try {
      const currentTime = playbackTime()
      const wasPaused = playbackPaused()
      const request = revision

      if (playerCore.value && !playerCore.value.paused)
        await playerCore.value.pause()
      if (request !== revision || disposed)
        return

      await initializeVideo({ source: current.value, playerCoreType: type, lastTime: currentTime, paused: wasPaused })
    }
    finally {
      isSwitching.value = false
    }
  }

  /** 使用防抖的切换播放器核心方法 */
  const switchPlayerCore = useDebounceFn(switchPlayerCoreImpl, 300)

  const stopSources = watch([list, options.mediaId], ([sources, mediaId], previous) => {
    if (mediaId !== previous?.[1])
      setTemporaryPlaybackRate()
    isInterrupt.value = false
    const preferredQuality = options.preferences.quality.value
    const targetSource = preferredQuality ? findClosestSourceByQuality(sources, preferredQuality) : sources[0]
    if (targetSource) {
      void initializeVideo({ source: targetSource, lastTime: options.startTime() })
      return
    }
    selectionSource.value = null
    selection = undefined
    activeAttempt = undefined
    feedback.value = undefined
    void transition(++revision).catch(error => logger.error('清理播放器失败', error))
  }, { immediate: true, deep: true })

  let disposal: Promise<void> | undefined
  function dispose() {
    if (disposal)
      return disposal
    disposed = true
    stopSources()
    events.off(EVENTS.RENDER_HOST_CHANGE, renderHostChanged)
    const request = ++revision
    disposal = transition(request).then(() => {})
    return disposal
  }

  onScopeDispose(() => {
    void dispose().catch(error => logger.error('销毁播放器失败', error))
  })

  return {
    playerCore,
    events,
    dispose,
    setTemporaryPlaybackRate,
    list,
    current,
    fatalError,
    recovery,
    canRetry,
    retry,
    changeQuality,
    cycleQualityUp,
    cycleQualityDown,
    interruptSource,
    resumeSource,
    isInterrupt,
    isSwitching,
    switchPlayerCore,
  }
}
