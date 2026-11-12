import type { Events } from '../events'
import type { PlayerCandidate } from './playerCore/candidates'
import type { PlayerCoreType } from './playerCore/types'
import type { PlayerContext } from './usePlayerProvide'
import type { VideoSource } from '@/components/XPlayer/types'
import { useDebounceFn } from '@vueuse/core'
import { minBy } from 'lodash'
import { onScopeDispose, ref, shallowRef, toValue, watch } from 'vue'
import { EVENTS } from '@/components/XPlayer/events'
import { getPlayerCandidates } from './playerCore/candidates'
import { isUnsupportedMp4Audio } from './playerCore/mp4Errors'
import { VIDEO_CATCH_ERROES } from './playerCore/useCatchVideo'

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
  /** 自动降级提示，由用户主动查看 */
  const warning = shallowRef('')
  /** 无可用核心或驱动创建失败时，也能通过现有错误区域反馈。 */
  const loadError = shallowRef<unknown>()
  let revision = 0
  let switching = Promise.resolve()
  let disposed = false
  type Core = NonNullable<PlayerContext['playerCore']['value']>
  interface Attempt {
    request: number
    candidates: PlayerCandidate[]
    index: number
    lastTime: number
    paused?: boolean
    core?: Core
    loaded: boolean
    failed: boolean
    fallback?: Promise<void>
  }
  let activeAttempt: Attempt | undefined
  let stopErrorListener: (() => void) | undefined

  function clearErrorListener() {
    stopErrorListener?.()
    stopErrorListener = undefined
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
  function transition(request: number, type?: PlayerCoreType) {
    const task = switching.then(async () => {
      if (request !== revision || (disposed && type))
        return
      if (type) {
        await ctx.driver?.switchDriver(type)
        return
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

  /** 一次用户选择内，每个候选只尝试一次。事件和 load 拒绝共享同一失败入口。 */
  function failAttempt(attempt: Attempt, error: unknown): Promise<void> {
    if (error instanceof DOMException && ['AbortError', 'NotAllowedError'].includes(error.name))
      return Promise.resolve()
    if (attempt.failed && !disposed && attempt.request === revision)
      return attempt.fallback ?? Promise.resolve()
    if (!isActive(attempt))
      return Promise.resolve()
    if (attempt.core && attempt.core !== playerCore.value)
      return Promise.resolve()

    attempt.failed = true
    clearErrorListener()
    const core = attempt.core
    /** 原生播放可能只保留画面而丢弃 PCM 音轨，直接尝试转码源。 */
    const unsupportedAudio = isUnsupportedMp4Audio(error)
    const nextIndex = unsupportedAudio
      ? attempt.candidates.findIndex((candidate, index) => index > attempt.index && candidate.source.type === 'hls')
      : attempt.index + 1
    if (nextIndex < 0 || nextIndex >= attempt.candidates.length) {
      if (unsupportedAudio)
        error = Object.assign(new Error('当前原画音频不受支持，请选择转码画质'), { cause: error })
      warning.value = ''
      loadError.value = error
      const failedCore = core ?? playerCore.value
      if (failedCore) {
        failedCore.loadError = error
        failedCore.isLoading = false
      }
      return Promise.resolve()
    }

    const reason = error === VIDEO_CATCH_ERROES.VIDEO_TRACK_LOSS
      ? '视频轨道丢失'
      : error === VIDEO_CATCH_ERROES.VIDEO_FRAMED_DROPPED ? '视频严重丢帧' : undefined
    warning.value = reason ? `检测到${reason}` : '当前播放方式不可用'
    logger.warn('当前视频源播放失败，尝试下一个播放器核心或视频源')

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
      loaded: false,
      failed: false,
    })
    return attempt.fallback
  }

  async function runAttempt(attempt: Attempt): Promise<void> {
    if (disposed || attempt.request !== revision)
      return
    activeAttempt = attempt
    clearErrorListener()
    const candidate = attempt.candidates[attempt.index]
    current.value = candidate.source

    try {
      await transition(attempt.request, candidate.type)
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
      ctx.eventMitt.on(EVENTS.ERROR, handleError)
      stopErrorListener = () => ctx.eventMitt.off(EVENTS.ERROR, handleError)

      await core.init(playerElementRef.value)
      if (!isActive(attempt) || core !== playerCore.value) {
        await attempt.fallback
        return
      }
      if (attempt.paused === undefined)
        await core.load(candidate.source.url, attempt.lastTime)
      else
        await core.load(candidate.source.url, attempt.lastTime, !attempt.paused)
      if (!isActive(attempt) || core !== playerCore.value) {
        await attempt.fallback
        return
      }
      attempt.loaded = true
    }
    catch (error) {
      await failAttempt(attempt, error)
    }
  }

  /** 新的主动选择重新建立候选链，允许重试默认核心。 */
  const initializeVideo = async (
    source: VideoSource,
    playerCoreType?: PlayerCoreType,
    lastTime = 0,
    paused?: boolean,
  ) => {
    if (disposed)
      return
    const request = ++revision
    clearErrorListener()
    loadError.value = undefined
    const candidates = getPlayerCandidates(source, getHlsSource(), ctx.rootProps.preferredCore, playerCoreType)
    if (!candidates.length) {
      activeAttempt = undefined
      current.value = source
      let error: unknown = new Error('当前浏览器没有可用的播放核心')
      try {
        await transition(request)
      }
      catch (cause) {
        error = cause
      }
      if (disposed || request !== revision)
        return
      playerCore.value = undefined
      loadError.value = error
      return
    }

    await runAttempt({ request, candidates, index: 0, lastTime, paused, loaded: false, failed: false })
  }

  onScopeDispose(() => {
    disposed = true
    void transition(++revision).catch(() => logger.error('销毁播放器失败'))
    clearErrorListener()
  })

  /** 切换视频源 */
  const changeQuality = async (source: VideoSource) => {
    if (!playerCore.value && !activeAttempt && !current.value) {
      throw new Error('player is not found')
    }
    warning.value = ''
    /** 记住当前播放时间和播放状态 */
    const currentTime = playbackTime()
    const initializing = initializeVideo(source, undefined, currentTime, playbackPaused())
    const request = revision

    // 初始化新视频驱动
    await initializing
    if (request !== revision)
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
    clearErrorListener()
    void transition(++revision).catch(() => logger.error('销毁播放器失败'))
  }

  /** 恢复源 */
  const resumeSource = () => {
    isInterrupt.value = false
    initializeVideo(current.value!)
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

      await initializeVideo(current.value, type, currentTime, wasPaused)
    }
    finally {
      isSwitching.value = false
    }
  }

  /** 使用防抖的切换播放器核心方法 */
  const switchPlayerCore = useDebounceFn(switchPlayerCoreImpl, 300)

  /** 获取指定质量的最近视频源 */
  const getRecentSource = (sources: VideoSource[], quality: number) => {
    const recentSourcesOfQuality = minBy(sources, item =>
      Math.abs(item.quality - quality))

    return recentSourcesOfQuality
  }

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
    warning.value = ''
    loadError.value = undefined
    if (list.value.length === 0) {
      current.value = null
      clearErrorListener()
      await transition(++revision)
      return
    }

    const targetSource = getPreferredSource(list.value)

    await initializeVideo(
      targetSource,
      undefined,
      toValue(ctx.rootProps.lastTime),
    )
  }

  watch(
    list,
    watchListCallback,
    { immediate: true, deep: true },
  )

  return {
    list,
    current,
    warning,
    loadError,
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
