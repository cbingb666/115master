import type { Events } from '../events'
import type { PlayerCandidate } from './playerCore/candidates'
import type { PlayerContext } from './usePlayerProvide'
import type { VideoSource } from '@/components/XPlayer/types'
import { useDebounceFn } from '@vueuse/core'
import { minBy } from 'lodash'
import { computed, onScopeDispose, ref, shallowRef, toValue, watch } from 'vue'
import { EVENTS } from '@/components/XPlayer/events'
import { getPlayerCandidates } from './playerCore/candidates'
import { PlayerCoreType } from './playerCore/types'
import { VIDEO_CATCH_ERROES } from './playerCore/useCatchVideo'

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

function getRecentSource(sources: VideoSource[], quality: number) {
  return minBy(sources, item => Math.abs(item.quality - quality))
}

/**
 * 视频源
 */
export function useSources(ctx: PlayerContext) {
  /** 日志 */
  const logger = ctx.logger.sub('useSources')
  /** 视频元素 */
  const playerElementRef = ctx.refs.playerElementRef
  /** 播放器 */
  const playerCore = ctx?.playerCore
  /** 视频源列表 */
  const list = ctx.rootProps.sources
  /** 当前视频源 */
  const current = ref<VideoSource | null>(null)
  const feedback = shallowRef<SourceRecovery | { kind: 'fatal', cause: unknown }>()
  const fatalError = computed(() => {
    if (feedback.value?.kind === 'fatal')
      return feedback.value.cause
    if (!list.value.length)
      return ctx.rootProps.sourceError
  })
  const canRetry = computed(() => feedback.value?.kind === 'fatal')
  const recovery = computed(() => feedback.value?.kind === 'fatal' ? undefined : feedback.value)
  type Core = NonNullable<PlayerContext['playerCore']['value']>

  let revision = 0
  let switching = Promise.resolve()
  let disposed = false
  let selection: Selection | undefined
  interface Attempt {
    request: number
    candidates: PlayerCandidate[]
    index: number
    lastTime: number
    paused?: boolean
    reducedMp4Buffer?: boolean
    core?: Core
    loaded: boolean
    failed: boolean
    fallback?: Promise<void>
  }
  let activeAttempt: Attempt | undefined
  let stopAttemptListeners: (() => void) | undefined

  function clearAttemptListeners() {
    stopAttemptListeners?.()
    stopAttemptListeners = undefined
  }
  /** 是否中断 */
  const isInterrupt = shallowRef(false)
  /** 是否正在切换播放器核心 */
  const isSwitching = shallowRef(false)
  /** 获取 hls 视频源 */
  const getHlsSource = () => {
    return list.value.find(item => item.type === 'hls')
  }

  /** 内核切换和销毁串行执行，避免正在切换的驱动丢掉最新一次请求。 */
  function transition(request: number, type?: PlayerCoreType, reducedMp4Buffer?: boolean) {
    const task = switching.then(async () => {
      if (request !== revision || (disposed && type))
        return
      if (type) {
        return reducedMp4Buffer
          ? ctx.driver?.switchDriver(type, { reducedMp4Buffer })
          : ctx.driver?.switchDriver(type)
      }
      await playerCore.value?.destroy()
    })
    switching = task.catch(() => {})
    return task
  }

  function isActive(attempt: Attempt) {
    return !disposed && attempt.request === revision && activeAttempt === attempt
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
    if (attempt.core && attempt.core !== playerCore.value)
      return Promise.resolve()

    const core = attempt.core
    const retryMp4 = core?.type === PlayerCoreType.Mp4 && !attempt.reducedMp4Buffer && isMp4BufferFull(error)
    const nextIndex = retryMp4 ? attempt.index : attempt.index + 1
    if (nextIndex >= attempt.candidates.length && attempt.loaded && error === VIDEO_CATCH_ERROES.VIDEO_FRAMED_DROPPED) {
      // 丢帧来自视频帧回调，当前核心仍在提交画面。
      feedback.value = { kind: 'degraded', reason: 'dropped-frames', cause: error }
      return Promise.resolve()
    }

    attempt.failed = true
    clearAttemptListeners()
    if (nextIndex >= attempt.candidates.length) {
      feedback.value = { kind: 'fatal', cause: error ?? new Error('当前视频无法播放') }
      const failedCore = core ?? playerCore.value
      if (failedCore)
        failedCore.isLoading = false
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
      : attempt.paused ?? (ctx.rootPropsVm.autoPlay ? !ctx.rootPropsVm.autoPlay.value : core?.paused ?? true)
    attempt.fallback = runAttempt({
      request: attempt.request,
      candidates: attempt.candidates,
      index: nextIndex,
      lastTime,
      paused,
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
    clearAttemptListeners()
    const candidate = attempt.candidates[attempt.index]
    current.value = candidate.source

    try {
      await transition(attempt.request, candidate.type, attempt.reducedMp4Buffer)
      if (!isActive(attempt))
        return
      const core = playerCore.value
      if (!core)
        throw new Error('player is not found')
      attempt.core = core
      if (!playerElementRef.value)
        throw new Error('playerElementRef is not found')

      /** ERROR 没有源标识，因此每次尝试绑定自己的 revision 和核心实例。 */
      const handleError = ([_, error]: Events[typeof EVENTS.ERROR]) => {
        if (!isActive(attempt) || core !== playerCore.value)
          return
        void failAttempt(attempt, error)
      }
      const markRecovered = () => {
        const status = feedback.value
        if (status?.kind !== 'switching' || !attempt.loaded || !isActive(attempt) || core !== playerCore.value)
          return
        if (hasPlayableMedia(core))
          feedback.value = { ...status, kind: 'recovered' }
      }
      ctx.eventMitt.on(EVENTS.ERROR, handleError)
      ctx.eventMitt.on(EVENTS.CANPLAY, markRecovered)
      stopAttemptListeners = () => {
        ctx.eventMitt.off(EVENTS.ERROR, handleError)
        ctx.eventMitt.off(EVENTS.CANPLAY, markRecovered)
      }

      await core.init(playerElementRef.value)
      if (attempt.failed || !isActive(attempt) || core !== playerCore.value) {
        await attempt.fallback
        return
      }
      const load = attempt.paused === undefined
        ? core.load(candidate.source.url, attempt.lastTime)
        : core.load(candidate.source.url, attempt.lastTime, !attempt.paused)
      await load.catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === 'NotAllowedError'))
          throw error
      })
      if (attempt.failed || !isActive(attempt) || core !== playerCore.value) {
        await attempt.fallback
        return
      }
      attempt.loaded = true
      markRecovered()
    }
    catch (error) {
      await failAttempt(attempt, error)
    }
  }

  /** 新的主动选择重新建立候选链，允许重试默认核心。 */
  const initializeVideo = async (next: Selection, keepPlayingIfUnavailable = false) => {
    if (disposed)
      return false
    const { source, playerCoreType, lastTime, paused } = next
    const hls = getHlsSource()
    const preferredCore = ctx.rootProps.preferredCore
    const candidates = getPlayerCandidates(source, hls, preferredCore, playerCoreType)
    const unavailable = new Error('当前浏览器没有可用的播放核心')
    const core = playerCore.value
    if (!candidates.length && keepPlayingIfUnavailable && core && activeAttempt?.loaded
      && !activeAttempt.failed && isActive(activeAttempt) && activeAttempt.core === core && hasPlayableMedia(core)) {
      feedback.value = { kind: 'degraded', reason: 'source-unavailable', cause: unavailable }
      return false
    }

    const request = ++revision
    selection = next
    clearAttemptListeners()
    feedback.value = undefined
    if (source.type === 'hls') {
      const otherSource = getRecentSource(list.value.filter(item => item.type !== 'hls'), source.quality)
      if (otherSource) {
        const originalCandidates = getPlayerCandidates(otherSource, undefined, preferredCore, playerCoreType)
        if (!candidates.length && originalCandidates.length)
          feedback.value = { kind: 'switching', reason: 'source-unavailable', cause: unavailable }
        candidates.push(...originalCandidates)
      }
    }
    if (!candidates.length) {
      activeAttempt = undefined
      current.value = source
      let error: unknown = unavailable
      try {
        await transition(request)
      }
      catch (cause) {
        error = cause
      }
      if (disposed || request !== revision)
        return false
      playerCore.value = undefined
      feedback.value = { kind: 'fatal', cause: error ?? unavailable }
      return true
    }

    await runAttempt({ request, candidates, index: 0, lastTime, paused, loaded: false, failed: false })
    return true
  }

  onScopeDispose(() => {
    disposed = true
    void transition(++revision).catch(() => logger.error('销毁播放器失败'))
    clearAttemptListeners()
  })

  const retry = async () => {
    if (feedback.value?.kind !== 'fatal' || !selection)
      return
    const { lastTime, paused } = selection
    const time = activeAttempt ? playbackTime() : lastTime
    const wasPaused = activeAttempt?.loaded ? playbackPaused() : activeAttempt?.paused ?? paused
    await initializeVideo({ ...selection, lastTime: time, paused: wasPaused })
  }

  /** 切换视频源 */
  const changeQuality = async (source: VideoSource) => {
    if (!playerCore.value && !activeAttempt && !current.value) {
      throw new Error('player is not found')
    }
    /** 记住当前播放时间和播放状态 */
    const currentTime = playbackTime()
    const initializing = initializeVideo({ source, lastTime: currentTime, paused: playbackPaused() }, true)
    const request = revision

    const accepted = await initializing
    if (!accepted || request !== revision)
      return

    // 更新偏好设置
    if (ctx.rootPropsVm.quality) {
      ctx.rootPropsVm.quality.value = source.quality
    }
  }

  /**
   * 循环切换画质
   * @param direction 方向 1: 下一个画质 -1: 上一个画质
   */
  const cycleQuality = async (direction: 1 | -1) => {
    if (!current.value || list.value.length <= 1) {
      return
    }

    const currentIndex = list.value.findIndex(
      item => item.quality === current.value!.quality,
    )

    if (currentIndex === -1) {
      return
    }

    const newIndex = direction === 1
      ? (currentIndex + 1) % list.value.length /** 下一个画质 */
      : currentIndex === 0 ? list.value.length - 1 : currentIndex - 1 /** 上一个画质 */

    await changeQuality(list.value[newIndex])
  }

  /** 画质提升（循环切换到下一个更高画质） */
  const cycleQualityUp = async () => {
    await cycleQuality(1)
  }

  /** 画质降低（循环切换到上一个更低画质） */
  const cycleQualityDown = async () => {
    await cycleQuality(-1)
  }

  /** 中断源 */
  const interruptSource = () => {
    isInterrupt.value = true
    feedback.value = undefined
    clearAttemptListeners()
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

  /** 获取首选视频源 */
  function getPreferredSource(sources: VideoSource[]) {
    const preferredQuality = toValue(ctx.rootProps.quality)
    let targetSource = list.value[0]

    if (preferredQuality) {
      const recentSourcesOfQuality = getRecentSource(
        sources,
        preferredQuality,
      )
      if (recentSourcesOfQuality) {
        targetSource = recentSourcesOfQuality
      }
    }
    return targetSource
  }

  /** 监听视频源列表变化 */
  async function watchListCallback() {
    isInterrupt.value = false
    if (list.value.length === 0) {
      current.value = null
      selection = undefined
      activeAttempt = undefined
      feedback.value = undefined
      clearAttemptListeners()
      await transition(++revision)
      return
    }

    const targetSource = getPreferredSource(list.value)

    await initializeVideo({ source: targetSource, lastTime: toValue(ctx.rootProps.lastTime) ?? 0 })
  }

  watch(
    list,
    watchListCallback,
    { immediate: true, deep: true },
  )

  return {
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
