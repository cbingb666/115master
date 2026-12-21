import type { PlaybackCore, VideoSource } from '@115master/player-session'
import type { Ref } from 'vue'
import type { ThumbnailPreview } from '../types.js'
import { xPlayerLogger } from '@115master/player-session'
import { useElementSize } from '@vueuse/core'
import { computed, onUnmounted, shallowRef, watch } from 'vue'

type ProgressCore = Pick<PlaybackCore, 'currentTime' | 'duration' | 'paused' | 'pause' | 'play' | 'seek' | 'getRenderElement'>
  & Partial<Pick<PlaybackCore, 'prepareSeek'>>

export interface ProgressBarOptions {
  playerCore: Readonly<Ref<ProgressCore | undefined>>
  sources?: Readonly<Ref<readonly VideoSource[]>>
  getThumbnailPreview: () => ((preview: ThumbnailPreview) => void) | undefined
  setDragging?: (dragging: boolean) => void
  setDisabledHideOnMouseLeave?: (disabled: boolean) => void
  holdSeekPresentation?: () => void
  onDragEnd?: (event: PointerEvent) => void
}

export function useProgressBar(options: ProgressBarOptions) {
  const dragPointerId = shallowRef<number>()
  const isDragging = computed(() => dragPointerId.value !== undefined)
  /** 松手后等待跳转和画面交接 */
  const isSeeking = shallowRef(false)
  /** 是否在进度条内 */
  const isInProgressBar = shallowRef(false)
  /** 拖拽进度 */
  const dragProgress = shallowRef(0)
  /** 原始进度 */
  const originalProgress = shallowRef(0)
  /** 预览时间 */
  const previewTime = shallowRef(0)
  /** 预览进度 */
  const previewProgress = shallowRef(0)
  /** 预览是否可见 */
  const isPreviewVisible = shallowRef(false)
  /** 进度条容器 */
  const progressBarWrapperRef = shallowRef<HTMLElement | null>(null)
  /** 缩略图组件引用 */
  const thumbnailRef = shallowRef<{ getCurrentFrameTime?: () => number | null, videoPreviewVisible?: boolean } | null>(null)
  const isVideoPreviewVisible = computed(() => thumbnailRef.value?.videoPreviewVisible ?? false)
  let pointerFrame: number | undefined
  let pointerEvent: PointerEvent | undefined
  let playback: { core: ProgressCore, resume: boolean, paused: Promise<void>, pending?: AbortController } | undefined
  const pendingSeekTime = shallowRef<number>()
  let presentation: { frame: number, resolve: () => void } | undefined

  function cancelPresentation() {
    if (!presentation)
      return
    cancelAnimationFrame(presentation.frame)
    presentation.resolve()
    presentation = undefined
  }

  function waitForPresentation() {
    return new Promise<void>((resolve) => {
      const pending = { frame: 0, resolve }
      pending.frame = requestAnimationFrame(() => {
        pending.frame = requestAnimationFrame(() => {
          if (presentation === pending)
            presentation = undefined
          resolve()
        })
      })
      presentation = pending
    })
  }

  watch(options.playerCore, () => {
    playback?.pending?.abort()
    playback = undefined
    isSeeking.value = false
    cancelPresentation()
    cancelPointerFrame()
    if (isDragging.value)
      finishDragging()
    options.getThumbnailPreview()?.({ kind: 'leave' })
  })

  if (options.sources) {
    watch(options.sources, () => {
      cancelPointerFrame()
      options.getThumbnailPreview()?.({ kind: 'leave' })
    }, { flush: 'sync' })
  }

  function cancelPointerFrame() {
    if (pointerFrame !== undefined)
      cancelAnimationFrame(pointerFrame)
    pointerFrame = undefined
    pointerEvent = undefined
  }

  /** 进度条宽度 - 使用 useElementSize */
  const { width: progressBarWidth } = useElementSize(progressBarWrapperRef)
  /** 是否悬停 */
  const isHovering = computed(() => isInProgressBar.value || isDragging.value)
  /** 当前播放进度 */
  const progressValue = computed(() => {
    return (
      ((options.playerCore.value?.currentTime ?? 0) / (options.playerCore.value?.duration ?? 1)) * 100
    )
  })
  /** 视频时长 */
  const duration = computed(() => options.playerCore.value?.duration ?? 0)
  const isPositionPending = computed(() => isDragging.value || isSeeking.value)
  const displayedProgress = computed(() => isPositionPending.value ? dragProgress.value : progressValue.value)

  /** 等待拖拽结束 */
  function waitDragEnd(): Promise<boolean> {
    return new Promise((resolve) => {
      const unwatch = watch(isDragging, (value) => {
        if (!value) {
          resolve(true)
          unwatch()
        }
      })
    })
  }

  /** 计算指针位置对应的进度 */
  function calculatePosition(event: PointerEvent, element: HTMLElement) {
    const rect = element.getBoundingClientRect()
    if (rect.width <= 0)
      return 0
    const position = (event.clientX - rect.left) / rect.width
    return Math.min(Math.max(position, 0), 1)
  }

  /** 更新预览位置 */
  function updatePreview(position: number) {
    previewProgress.value = position * 100
    previewTime.value = position * duration.value
    options.getThumbnailPreview()?.({ kind: 'observe', time: previewTime.value, observedAt: performance.now() })
  }

  /** 开始拖拽 */
  function startDragging(position: number, pointerId: number) {
    cancelPointerFrame()
    cancelPresentation()
    isSeeking.value = false
    const core = options.playerCore.value
    const resume = core && (playback?.core === core && !playback.pending ? playback.resume : !core.paused)
    const previousPause = playback?.core === core ? playback?.paused : undefined
    playback?.pending?.abort()
    options.holdSeekPresentation?.()
    const pause = core?.pause().catch(error => xPlayerLogger.warn('拖动时暂停失败', error))
    playback = core
      ? { core, resume: !!resume, paused: Promise.all([previousPause, pause]).then(() => {}) }
      : undefined
    options.setDragging?.(true)
    options.setDisabledHideOnMouseLeave?.(true)
    dragPointerId.value = pointerId
    originalProgress.value = progressValue.value
    dragProgress.value = position * 100
    previewTime.value = position * duration.value
    options.getThumbnailPreview()?.({ kind: 'observe', time: previewTime.value, observedAt: performance.now() })
    document.addEventListener('pointermove', handleGlobalPointerMove)
    document.addEventListener('pointerup', handleGlobalPointerUp)
    document.addEventListener('pointercancel', cancelDrag)
  }

  /** 更新拖拽 */
  function updateDragging(position: number) {
    if (!isDragging.value)
      return
    dragProgress.value = position * 100
    previewTime.value = position * duration.value
  }

  function finishDragging() {
    dragPointerId.value = undefined
    options.setDragging?.(false)
    options.setDisabledHideOnMouseLeave?.(false)
    document.removeEventListener('pointermove', handleGlobalPointerMove)
    document.removeEventListener('pointerup', handleGlobalPointerUp)
    document.removeEventListener('pointercancel', cancelDrag)
  }

  async function settlePlayback(session: NonNullable<typeof playback>, time?: number) {
    try {
      if (time !== undefined && session.core.prepareSeek) {
        session.pending = session.core.prepareSeek(time, session.resume)
        pendingSeekTime.value = time
        session.pending.signal.addEventListener('abort', () => {
          if (playback === session) {
            pendingSeekTime.value = undefined
            playback = undefined
            isSeeking.value = false
          }
        }, { once: true })
      }
      await session.paused
      if (playback !== session || options.playerCore.value !== session.core)
        return
      pendingSeekTime.value = undefined
      const shouldResume = session.pending ? !session.core.paused : session.resume
      const seek = time === undefined ? undefined : session.core.seek(time)
      const resume = shouldResume ? session.core.play() : undefined
      const [outcome] = await Promise.all([seek, resume])
      if (seek && outcome !== 'cancelled' && playback === session && options.playerCore.value === session.core && session.core.getRenderElement())
        await waitForPresentation()
    }
    catch (error) {
      xPlayerLogger.warn(time === undefined ? '取消拖动后恢复播放失败' : '拖动跳转失败', error)
    }
    finally {
      if (playback === session) {
        playback = undefined
        isSeeking.value = false
      }
    }
  }

  /** 小窗接手时复用主窗已发出的暂停，只有最后一次松手才能提交跳转。 */
  function retargetPendingSeek(time: number) {
    if (pendingSeekTime.value === undefined || !playback || playback.core !== options.playerCore.value)
      return false
    const { core, paused } = playback
    playback = { core, paused, resume: !core.paused }
    dragProgress.value = time / duration.value * 100
    void settlePlayback(playback, time)
    return true
  }

  /** 显示预览 */
  function showPreview() {
    isPreviewVisible.value = true
  }

  /** 隐藏预览 */
  function hidePreview() {
    if (!isDragging.value) {
      isPreviewVisible.value = false
      // 重置预览进度和时间
      previewProgress.value = 0
      previewTime.value = 0
      options.getThumbnailPreview()?.({ kind: 'leave' })
    }
  }

  function handleBarWrapperPointerDown(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0 || isDragging.value || !progressBarWrapperRef.value)
      return
    const position = calculatePosition(event, progressBarWrapperRef.value)
    startDragging(position, event.pointerId)
  }

  function handleBarWrapperPointerEnter(event: PointerEvent) {
    if (event.pointerType === 'touch')
      return
    isInProgressBar.value = true
    if (!isDragging.value && progressBarWrapperRef.value)
      updatePreview(calculatePosition(event, progressBarWrapperRef.value))
    if (!isPreviewVisible.value) {
      showPreview()
    }
  }

  function handleBarWrapperPointerMove(event: PointerEvent) {
    if (event.pointerType === 'touch' || isDragging.value || !progressBarWrapperRef.value)
      return
    schedulePointerUpdate(event)
  }

  function handleBarWrapperPointerLeave(event?: PointerEvent) {
    if (event?.pointerType === 'touch')
      return
    isInProgressBar.value = false
    if (!isDragging.value)
      cancelPointerFrame()
    hidePreview()
  }

  watch(progressBarWrapperRef, (element) => {
    if (!element && isInProgressBar.value)
      handleBarWrapperPointerLeave()
  }, { flush: 'sync' })

  /** 悬停与拖动共用一帧，始终使用最新位置。 */
  function schedulePointerUpdate(event: PointerEvent) {
    pointerEvent = event
    if (pointerFrame !== undefined)
      return
    pointerFrame = requestAnimationFrame(() => {
      pointerFrame = undefined
      const latest = pointerEvent
      pointerEvent = undefined
      if (!latest || (!isDragging.value && !isInProgressBar.value) || !progressBarWrapperRef.value)
        return
      const position = calculatePosition(latest, progressBarWrapperRef.value)
      updatePreview(position)
      updateDragging(position)
    })
  }

  function handleGlobalPointerMove(event: PointerEvent) {
    if (event.pointerId === dragPointerId.value)
      schedulePointerUpdate(event)
  }

  function handleGlobalPointerUp(event: PointerEvent) {
    if (event.pointerId !== dragPointerId.value)
      return

    cancelPointerFrame()
    const position = progressBarWrapperRef.value
      ? calculatePosition(event, progressBarWrapperRef.value)
      : dragProgress.value / 100
    options.getThumbnailPreview()?.({ kind: 'observe', time: position * duration.value, observedAt: performance.now() })
    const finalTime = thumbnailRef.value?.getCurrentFrameTime?.() ?? position * duration.value
    dragProgress.value = duration.value > 0 ? finalTime / duration.value * 100 : 0
    if (playback) {
      isSeeking.value = true
      void settlePlayback(playback, finalTime)
    }
    previewProgress.value = position * 100
    previewTime.value = finalTime
    finishDragging()
    if (!isInProgressBar.value)
      hidePreview()
    options.onDragEnd?.(event)
  }

  function cancelDrag(event: PointerEvent) {
    if (event.pointerId !== dragPointerId.value)
      return

    cancelPointerFrame()
    finishDragging()
    hidePreview()
    if (playback)
      void settlePlayback(playback)
    options.onDragEnd?.(event)
  }

  /** 设置缩略图组件引用 */
  function setThumbnailRef(ref: typeof thumbnailRef.value) {
    thumbnailRef.value = ref
  }

  onUnmounted(() => {
    options.getThumbnailPreview()?.({ kind: 'leave' })
    playback?.pending?.abort()
    playback = undefined
    cancelPresentation()
    cancelPointerFrame()
    if (isDragging.value)
      finishDragging()
  })

  return {
    // 状态
    isDragging,
    isSeeking,
    isPositionPending,
    pendingSeekTime,
    displayedProgress,
    isInProgressBar,
    isHovering,
    dragProgress,
    originalProgress,
    previewTime,
    previewProgress,
    isPreviewVisible,
    isVideoPreviewVisible,
    progressBarWrapperRef,
    progressBarWidth,
    progressValue,
    duration,

    // 方法
    waitDragEnd,
    retargetPendingSeek,
    handleBarWrapperPointerDown,
    handleBarWrapperPointerEnter,
    handleBarWrapperPointerMove,
    handleBarWrapperPointerLeave,
    cancelDrag,
    setThumbnailRef,
  }
}
