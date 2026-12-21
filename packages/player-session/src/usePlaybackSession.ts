import type { Logger } from '@115master/shared'
import type { WildcardHandler } from 'mitt'
import type { Ref, ShallowRef } from 'vue'
import type { BufferingStep, DriverSupport, PlayerCandidate } from './candidates.js'
import type { PreferredPlayerCore } from './coreType.js'
import type { ActivePlayerCore } from './coreView.js'
import type { DriverEnvironment, PlayerCoreAdapter } from './driver.js'
import type { MediaEvents, PlaybackEvent } from './events.js'
import type { VideoSource } from './videoSource.js'
import { syncRef, useDebounceFn } from '@vueuse/core'
import { computed, effectScope, nextTick, onScopeDispose, shallowReactive, shallowRef, watch } from 'vue'
import { observeBuffering } from './buffering.js'
import { bufferingSteps, getPlayerCandidates } from './candidates.js'
import { PlayerCoreType } from './coreType.js'
import { createCoreView } from './coreView.js'
import { VIDEO_CATCH_ERROES } from './driver.js'
import { EventMitt } from './eventMitt.js'
import { EVENTS } from './events.js'
import { xPlayerLogger } from './logger.js'
import { findClosestSourceByQuality, selectInitialVideoSource } from './videoSource.js'

interface PlaybackPreferences {
  autoPlay: Ref<boolean>
  autoSwitchOnBuffering?: Readonly<Ref<boolean>>
  muted: Ref<boolean>
  playbackRate: Ref<number>
  volume: Ref<number>
  quality: Ref<number | undefined>
}

interface PlaybackSessionOptions<T extends PlayerCoreAdapter> {
  mediaId: () => string
  sources: () => VideoSource[]
  fallbackSources?: () => Promise<VideoSource[]> | undefined
  sourceError: () => Error | undefined
  startTime: () => number
  preferredCore: () => PreferredPlayerCore | undefined
  playerElement: Readonly<Ref<HTMLElement | null>>
  preferences: PlaybackPreferences
  preparedPlayback?: () => PreparedPlayback<T> | undefined
  isDiagnosticsVisible?: () => boolean
  support: DriverSupport
  createDriver: (
    type: PlayerCoreType,
    environment: DriverEnvironment,
    options: { mediaId: string, source: VideoSource, reducedMp4Buffer: boolean },
  ) => T
  onEvent?: (event: PlaybackEvent) => void
  logger?: Logger
}

type RecoveryReason = 'video-track-loss' | 'dropped-frames' | 'playback-failed' | 'source-unavailable' | 'buffer-full' | 'buffering'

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

interface DriverPlayback<T extends PlayerCoreAdapter> {
  adapter: T
  events: EventMitt<MediaEvents>
  diagnosticsVisible: ShallowRef<(() => boolean) | undefined>
  destroy: () => Promise<void>
}

interface ReadyPlayback<T extends PlayerCoreAdapter> {
  driver: DriverPlayback<T>
  renderer: Element
  selection: Selection
  candidates: PlayerCandidate[]
  index: number
  preferredCore?: PreferredPlayerCore
  reducedMp4Buffer?: boolean
  recovery?: SourceRecovery
}

interface FallbackSources {
  ready: Promise<void>
  sources?: VideoSource[]
}

export interface PreparedPlayback<T extends PlayerCoreAdapter> {
  take: (mediaId: string, sources: VideoSource[]) => ReadyPlayback<T> | undefined
  dispose: () => void
}

function sameSource(source: VideoSource, target: VideoSource) {
  return source.url === target.url && source.type === target.type
    && source.quality === target.quality && source.extension === target.extension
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

export function usePlaybackSession<T extends PlayerCoreAdapter>(options: PlaybackSessionOptions<T>) {
  const logger = (options.logger ?? xPlayerLogger).sub('session')
  const events = new EventMitt<MediaEvents>()
  const primarySources = computed(options.sources)
  const fallbackSources = shallowRef<FallbackSources>()
  const list = computed(() => {
    const sources = primarySources.value
    const additional = fallbackSources.value?.sources
    if (!sources.length || !additional?.length)
      return sources
    return [...sources, ...additional].sort((left, right) => Number(left.type === 'hls') - Number(right.type === 'hls'))
  })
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
    driver: DriverPlayback<T>
    unbind: () => void
    initialized: boolean
    setPlaying: (value: boolean) => void
  }

  let revision = 0
  let switching = Promise.resolve()
  let disposed = false
  let selection: Selection | undefined
  let fallbackWait: { promise: Promise<void>, finish: () => void } | undefined
  interface Attempt {
    request: number
    mediaId: string
    candidates: PlayerCandidate[]
    preferredCore?: PreferredPlayerCore
    fallbackSources?: FallbackSources
    index: number
    lastTime: number
    paused?: boolean
    expectVideoTrack?: boolean
    reducedMp4Buffer?: boolean
    core?: CoreBinding
    loaded: boolean
    failed: boolean
    buffering?: { cause: Error, remaining: BufferingStep[] }
    fallback?: Promise<void>
  }
  let activeAttempt: Attempt | undefined
  const isInterrupt = shallowRef(false)
  const isSwitching = shallowRef(false)
  const scrubbing = shallowRef(false)

  function nextRequest() {
    fallbackWait?.finish()
    fallbackWait = undefined
    return ++revision
  }

  function isCurrentRequest(request: number, mediaId: string) {
    return !disposed && request === revision && mediaId === options.mediaId()
  }

  function waitForFallback({ ready }: FallbackSources) {
    if (fallbackWait)
      return fallbackWait.promise
    let finish = () => {}
    const promise = new Promise<void>((resolve) => {
      finish = resolve
    })
    fallbackWait = { promise, finish }
    void ready.then(() => {
      if (fallbackWait?.promise === promise)
        fallbackWait = undefined
      finish()
    })
    return promise
  }

  function setTemporaryPlaybackRate(rate?: number) {
    temporaryRate.value = rate
  }

  watch(effectiveRate, (rate) => {
    const binding = active.value
    if (!binding || binding.controller.signal.aborted || binding.adapter.playbackRate.value === rate)
      return
    if (binding.initialized)
      binding.adapter.setPlaybackRate(rate)
    else
      binding.adapter.playbackRate.value = rate
  }, { flush: 'sync' })

  function createDriver(attempt: Attempt, candidate: PlayerCandidate): DriverPlayback<T> {
    const driverEvents = new EventMitt<MediaEvents>()
    const diagnosticsVisible = shallowRef(options.isDiagnosticsVisible)
    const scope = effectScope(true)
    try {
      const adapter = scope.run(() => {
        const environment: DriverEnvironment = {
          events: driverEvents,
          logger,
          isDiagnosticsVisible: () => diagnosticsVisible.value?.() ?? false,
          expectVideoTrack: candidate.type === PlayerCoreType.Native && attempt.expectVideoTrack,
        }
        return options.createDriver(candidate.type, environment, {
          mediaId: attempt.mediaId,
          source: candidate.source,
          reducedMp4Buffer: attempt.reducedMp4Buffer ?? false,
        })
      })
      if (!adapter)
        throw new Error('播放器内核作用域已停止')
      return {
        adapter,
        events: driverEvents,
        diagnosticsVisible,
        async destroy() {
          try {
            await adapter.destroy()
          }
          finally {
            scope.stop()
            driverEvents.emitter.all.clear()
          }
        },
      }
    }
    catch (cause) {
      scope.stop()
      driverEvents.emitter.all.clear()
      throw cause
    }
  }

  function bindCore(attempt: Attempt, driver: DriverPlayback<T>, initialized = false): CoreBinding {
    const { adapter, events: driverEvents } = driver
    const controller = new AbortController()
    const scope = effectScope(true)
    const { muted, volume, autoPlay, playbackRate } = options.preferences
    driver.diagnosticsVisible.value = options.isDiagnosticsVisible
    scope.run(() => {
      syncRef(muted, adapter.muted)
      syncRef(volume, adapter.volume)
      syncRef(autoPlay, adapter.autoPlay)
    })
    if (!initialized)
      adapter.playbackRate.value = effectiveRate.value
    const monitor = scope.run(() => observeBuffering({
      adapter,
      enabled: options.preferences.autoSwitchOnBuffering,
      scrubbing,
      signal: controller.signal,
      host: options.playerElement,
      play: attempt.paused === undefined ? autoPlay.value : !attempt.paused,
      startTime: attempt.lastTime,
      recovering: !!attempt.buffering,
      endRecovery() {
        attempt.buffering = undefined
      },
      onTimeout(position) {
        if (!isActive(attempt))
          return
        attempt.buffering ??= {
          cause: new Error('视频缓冲超时，请重试'),
          remaining: bufferingSteps(options.support, attempt.candidates, attempt.index, list.value),
        }
        attempt.loaded = false
        attempt.lastTime = position
        attempt.paused = false
        void failAttempt(attempt, attempt.buffering.cause)
      },
    }))!
    const view = createCoreView({
      onSeek: monitor.seek,
      setPlaying: monitor.setPlaying,
      adapter,
      signal: controller.signal,
      playbackRate,
      onSeekError: cause => logger.warn('跳转失败', cause),
    })
    const binding: CoreBinding = {
      source: attempt.candidates[attempt.index]!.source,
      adapter,
      view,
      controller,
      driver,
      initialized,
      setPlaying: monitor.setPlaying,
      unbind() {
        controller.abort()
        scope.stop()
        unbindEvents()
        driver.diagnosticsVisible.value = undefined
      },
    }

    const handleEvent: WildcardHandler<MediaEvents> = (event, payload) => {
      if (event === EVENTS.RENDER_HOST_CHANGE || !isActive(attempt) || active.value !== binding)
        return
      if (event === EVENTS.PAUSED || event === EVENTS.ENDED)
        monitor.setPlaying(false)
      else if (event === EVENTS.PLAY || event === EVENTS.PLAYING)
        monitor.setPlaying(true)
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
    }
    function unbindEvents() {
      driverEvents.emitter.off('*', handleEvent)
    }

    driverEvents.emitter.on('*', handleEvent)
    return binding
  }

  function renderHostChanged(host: Window) {
    active.value?.driver.events.emit(EVENTS.RENDER_HOST_CHANGE, host)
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
        previous.unbind()
        await previous.driver.destroy()
      }
      await nextTick()
      if (!attempt || !isActive(attempt))
        return
      const candidate = attempt.candidates[attempt.index]!
      const binding = bindCore(attempt, createDriver(attempt, candidate))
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
    return !attempt.failed && activeAttempt === attempt && isCurrentRequest(attempt.request, attempt.mediaId)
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

  function appendAlternateCandidates(
    candidates: PlayerCandidate[],
    target: Selection,
    preferredCore: PreferredPlayerCore | undefined,
    sources: VideoSource[],
  ) {
    const alternate = target.source.type === 'hls'
      ? findClosestSourceByQuality(sources.filter(item => item.type !== 'hls'), target.source.quality)
      : sources.find(item => item.type === 'hls')
    if (!alternate)
      return
    for (const candidate of getPlayerCandidates(options.support, alternate, undefined, preferredCore, target.playerCoreType)) {
      if (!candidates.some(item => item.source.url === candidate.source.url && item.source.type === candidate.source.type && item.type === candidate.type))
        candidates.push(candidate)
    }
  }

  /** 事件和 load 拒绝共享失败入口。MP4 配额耗尽时允许缩短缓冲重试一次。 */
  function failAttempt(attempt: Attempt, error: unknown, pausedOverride?: boolean): Promise<void> {
    if (error instanceof DOMException && ['AbortError', 'NotAllowedError'].includes(error.name))
      return Promise.resolve()
    if (attempt.failed && isCurrentRequest(attempt.request, attempt.mediaId))
      return attempt.fallback ?? Promise.resolve()
    if (!isActive(attempt))
      return Promise.resolve()
    if (attempt.core && attempt.core !== active.value)
      return Promise.resolve()

    const core = attempt.core?.view
    const source = attempt.candidates[attempt.index]!.source
    const recoveringHls = source.type === 'hls' ? attempt.buffering : undefined
    const exhaustedHls = recoveringHls && attempt.candidates[attempt.index + 1]?.source.url !== source.url
    const buffering = attempt.buffering?.cause === error || exhaustedHls ? attempt.buffering : undefined
    const retryMp4 = core?.type === PlayerCoreType.Mp4 && !attempt.reducedMp4Buffer && isMp4BufferFull(error)
    const next = buffering?.remaining.shift()
    const lower = next?.kind === 'lower-quality'
    const candidates = lower ? next.candidates : attempt.candidates
    const nextIndex = lower ? 0 : retryMp4 ? attempt.index : attempt.index + 1
    const target = selection
    const alternate = !buffering && nextIndex >= candidates.length ? attempt.fallbackSources : undefined
    function extendCandidates() {
      if (alternate?.sources && target) {
        appendAlternateCandidates(candidates, target, attempt.preferredCore, alternate.sources)
        attempt.fallbackSources = undefined
      }
    }
    extendCandidates()

    if (nextIndex >= candidates.length && attempt.loaded && error === VIDEO_CATCH_ERROES.VIDEO_FRAMED_DROPPED) {
      // 丢帧来自视频帧回调，当前核心仍在提交画面。
      feedback.value = { kind: 'degraded', reason: 'dropped-frames', cause: error }
      if (alternate && !alternate.sources) {
        attempt.fallback ??= waitForFallback(alternate).then(() => {
          if (!isActive(attempt) || !alternate.sources)
            return
          attempt.fallback = undefined
          return failAttempt(attempt, error)
        })
      }
      return attempt.fallback ?? Promise.resolve()
    }

    attempt.failed = true
    attempt.core?.controller.abort()
    let reason: RecoveryReason = 'playback-failed'
    if (buffering)
      reason = 'buffering'
    else if (retryMp4)
      reason = 'buffer-full'
    else if (error === VIDEO_CATCH_ERROES.VIDEO_TRACK_LOSS)
      reason = 'video-track-loss'
    else if (error === VIDEO_CATCH_ERROES.VIDEO_FRAMED_DROPPED)
      reason = 'dropped-frames'
    const lastTime = attempt.loaded ? core?.currentTime ?? attempt.lastTime : attempt.lastTime
    const paused = pausedOverride ?? (attempt.loaded
      ? core?.paused ?? true
      : attempt.paused ?? !options.preferences.autoPlay.value)
    async function recover() {
      if ((buffering && !next) || nextIndex >= candidates.length) {
        feedback.value = { kind: 'fatal', cause: error ?? new Error('当前视频无法播放') }
        if (attempt.core)
          attempt.core.adapter.isLoading.value = false
        if (buffering) {
          attempt.lastTime = lastTime
          attempt.paused = paused
          attempt.loaded = false
          await transition(attempt.request).catch(cause => logger.error('销毁播放器失败', cause))
        }
        return
      }
      feedback.value = { kind: 'switching', reason, cause: error }
      logger.warn(retryMp4 ? 'MP4 播放缓冲区已满，缩短缓冲后重试当前视频源' : '当前视频源播放失败，尝试下一个播放器核心或视频源')
      await runAttempt({
        request: attempt.request,
        mediaId: attempt.mediaId,
        candidates,
        preferredCore: attempt.preferredCore,
        fallbackSources: lower ? undefined : attempt.fallbackSources,
        index: nextIndex,
        lastTime,
        paused,
        expectVideoTrack: attempt.expectVideoTrack,
        reducedMp4Buffer: retryMp4,
        buffering: buffering ?? recoveringHls,
        loaded: false,
        failed: false,
      })
    }

    if (alternate && !alternate.sources) {
      feedback.value = { kind: 'switching', reason, cause: error }
      attempt.fallback = waitForFallback(alternate).then(() => {
        if (!isCurrentRequest(attempt.request, attempt.mediaId) || !alternate.sources)
          return
        extendCandidates()
        return recover()
      })
    }
    else {
      attempt.fallback = recover()
    }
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
      const aborted = new Promise<void>(resolve => binding.controller.signal.addEventListener('abort', () => resolve(), { once: true }))
      await Promise.race([core.init(element), aborted])
      if (!isActive(attempt) || binding !== active.value) {
        await attempt.fallback
        return
      }
      binding.initialized = true
      const load = attempt.paused === undefined
        ? core.load(candidate.source.url, attempt.lastTime)
        : core.load(candidate.source.url, attempt.lastTime, !attempt.paused)
      await Promise.race([load, aborted]).catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === 'NotAllowedError'))
          throw error
        binding.setPlaying(false)
        attempt.buffering = undefined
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

    const request = nextRequest()
    const mediaId = options.mediaId()
    const alternate = fallbackSources.value
    selection = next
    feedback.value = undefined
    if (source.type === 'hls') {
      const hasPrimary = candidates.length > 0
      appendAlternateCandidates(candidates, next, preferredCore, list.value)
      if (!hasPrimary && candidates.length)
        feedback.value = { kind: 'switching', reason: 'source-unavailable', cause: unavailable }
    }
    if (!candidates.length) {
      activeAttempt = undefined
      selectionSource.value = source
      if (alternate && !alternate.sources)
        feedback.value = { kind: 'switching', reason: 'source-unavailable', cause: unavailable }
      let error: unknown = unavailable
      try {
        await transition(request)
        if (isCurrentRequest(request, mediaId) && alternate && !alternate.sources)
          await waitForFallback(alternate)
      }
      catch (cause) {
        error = cause
      }
      if (!isCurrentRequest(request, mediaId))
        return false
      if (alternate?.sources)
        appendAlternateCandidates(candidates, next, preferredCore, alternate.sources)
      if (!candidates.length) {
        feedback.value = { kind: 'fatal', cause: error ?? unavailable }
        return true
      }
    }

    await runAttempt({
      request,
      mediaId,
      candidates,
      preferredCore,
      fallbackSources: alternate?.sources ? undefined : alternate,
      index: 0,
      lastTime,
      paused,
      expectVideoTrack,
      loaded: false,
      failed: false,
    })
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
    void transition(nextRequest()).catch(() => logger.error('销毁播放器失败'))
  }

  /** 恢复源 */
  const resumeSource = () => {
    isInterrupt.value = false
    if (current.value)
      void initializeVideo({ source: current.value, lastTime: 0 })
  }

  /** 切换播放器核心的实际实现 */
  const switchPlayerCoreImpl = async (type: PlayerCoreType, scheduledRequest: number) => {
    if (disposed || scheduledRequest !== revision)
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
  const scheduleSwitch = useDebounceFn(switchPlayerCoreImpl, 300)
  function switchPlayerCore(type: PlayerCoreType) {
    active.value?.setPlaying(false)
    return scheduleSwitch(type, revision)
  }

  function releasePlayback(): PreparedPlayback<T> | undefined {
    const binding = active.value
    const attempt = activeAttempt
    if (!binding || !attempt?.loaded || !selection || !isActive(attempt)
      || !hasPlayableMedia(binding.view)) {
      return
    }
    const host = options.playerElement.value
    let renderer: Element | null = binding.adapter.getRenderElement()
    while (renderer && renderer.parentElement !== host)
      renderer = renderer.parentElement
    if (!host || !renderer)
      return

    let prepared: ReadyPlayback<T> | undefined = {
      driver: binding.driver,
      renderer,
      selection,
      candidates: attempt.candidates,
      index: attempt.index,
      preferredCore: attempt.preferredCore,
      reducedMp4Buffer: attempt.reducedMp4Buffer,
      recovery: recovery.value,
    }
    const mediaId = attempt.mediaId
    nextRequest()
    activeAttempt = undefined
    active.value = undefined
    binding.unbind()

    function dispose() {
      const playback = prepared
      prepared = undefined
      void playback?.driver.destroy().catch(error => logger.error('销毁播放器失败', error))
    }

    return {
      take(targetId, sources) {
        const playback = prepared
        if (playback && targetId === mediaId && !playback.driver.adapter.loadError.value
          && playback.candidates.every(({ source }) => sources.some(target => sameSource(source, target)))) {
          prepared = undefined
          return playback
        }
        dispose()
      },
      dispose,
    }
  }

  async function adoptPlayback(prepared: PreparedPlayback<T>, target: Selection, mediaId: string) {
    const request = nextRequest()
    await transition(request)
    if (!isCurrentRequest(request, mediaId))
      return

    const element = options.playerElement.value
    const ready = element && prepared.take(mediaId, list.value)
    if (!element || !ready) {
      prepared.dispose()
      await initializeVideo(target)
      return
    }

    const { driver, renderer, candidates, index, preferredCore, reducedMp4Buffer } = ready
    const attempt: Attempt = {
      request,
      mediaId,
      candidates,
      preferredCore,
      fallbackSources: fallbackSources.value,
      index,
      reducedMp4Buffer,
      lastTime: driver.adapter.currentTime.value,
      loaded: true,
      failed: false,
    }
    selection = ready.selection
    feedback.value = ready.recovery
    activeAttempt = attempt
    const binding = bindCore(attempt, driver, true)
    attempt.core = binding
    selectionSource.value = binding.source
    active.value = binding
    try {
      element.append(renderer)
      const adapter = binding.adapter
      const autoPlay = options.preferences.autoPlay.value
      adapter.promotePlayback?.(autoPlay)
      adapter.setAutoPlay(autoPlay)
      adapter.setVolume(options.preferences.volume.value)
      adapter.setMute(options.preferences.muted.value)
      adapter.setPlaybackRate(effectiveRate.value)
      const ownerWindow = element.ownerDocument.defaultView
      if (ownerWindow)
        renderHostChanged(ownerWindow)

      if (autoPlay) {
        // 移动视频节点后浏览器可能在微任务中暂停，驱动的 pause 事件还会更晚。
        await nextTick()
        if (!isActive(attempt) || active.value !== binding)
          return
        const video = adapter.getRenderElement()
        if (adapter.paused.value || (video && 'paused' in video && video.paused))
          await adapter.play()
      }
      else {
        await adapter.pause()
      }
    }
    catch (error) {
      await failAttempt(attempt, error, !options.preferences.autoPlay.value)
    }
  }

  function observeFallbackSources(sources: VideoSource[], mediaId: string): FallbackSources | undefined {
    const pending = options.fallbackSources?.()
    if (!pending)
      return
    const result = shallowReactive<FallbackSources>({
      ready: pending.then(publish, () => {
        if (isCurrent())
          logger.warn('获取后备片源失败')
        publish([])
      }),
    })
    function isCurrent() {
      return !disposed && result === fallbackSources.value && mediaId === options.mediaId() && sources === primarySources.value
    }
    function publish(available: VideoSource[]) {
      if (isCurrent())
        result.sources = available
    }
    return result
  }

  const stopSources = watch([primarySources, options.mediaId], ([sources, mediaId], previous) => {
    if (mediaId !== previous?.[1])
      setTemporaryPlaybackRate()
    isInterrupt.value = false
    fallbackSources.value = observeFallbackSources(sources, mediaId)
    const targetSource = selectInitialVideoSource(sources, options.preferences.quality.value)
    if (targetSource) {
      const target = { source: targetSource, lastTime: options.startTime() }
      const prepared = options.preparedPlayback?.()
      if (prepared)
        void adoptPlayback(prepared, target, mediaId).catch(error => logger.error('接管播放器失败', error))
      else
        void initializeVideo(target)
      return
    }
    selectionSource.value = null
    selection = undefined
    activeAttempt = undefined
    feedback.value = undefined
    void transition(nextRequest()).catch(error => logger.error('清理播放器失败', error))
  }, { immediate: true, deep: true })

  let disposal: Promise<void> | undefined
  function dispose() {
    if (disposal)
      return disposal
    disposed = true
    stopSources()
    events.off(EVENTS.RENDER_HOST_CHANGE, renderHostChanged)
    const request = nextRequest()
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
    releasePlayback,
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
    scrubbing,
    switchPlayerCore,
  }
}
