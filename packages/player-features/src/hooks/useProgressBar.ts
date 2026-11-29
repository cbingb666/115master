import type { PlaybackCore, VideoSource } from '@115master/player-session'
import type { Ref } from 'vue'
import type { ThumbnailPreview } from '../types.js'
import { xPlayerLogger } from '@115master/player-session'
import { useElementSize } from '@vueuse/core'
import { computed, onUnmounted, shallowRef, watch } from 'vue'

export interface ProgressBarOptions {
  playerCore: Readonly<Ref<Pick<PlaybackCore, 'currentTime' | 'duration' | 'paused' | 'pause' | 'play' | 'seek' | 'getRenderElement'> | undefined>>
  sources: Readonly<Ref<readonly VideoSource[]>>
  getThumbnailPreview: () => ((preview: ThumbnailPreview) => void) | undefined
  setDragging: (dragging: boolean) => void
  setDisabledHideOnMouseLeave: (disabled: boolean) => void
  holdSeekPresentation?: () => void
}

export function useProgressBar(options: ProgressBarOptions) {
  /** 是否拖拽中 */
  const isDragging = shallowRef(false)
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
  let pointerEvent: MouseEvent | undefined
  let playback: { core: NonNullable<ProgressBarOptions['playerCore']['value']>, resume: boolean, paused: Promise<void> } | undefined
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
    playback = undefined
    isSeeking.value = false
    cancelPresentation()
    cancelPointerFrame()
    options.getThumbnailPreview()?.({ kind: 'leave' })
  })

  watch(options.sources, () => {
    cancelPointerFrame()
    options.getThumbnailPreview()?.({ kind: 'leave' })
  }, { flush: 'sync' })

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

  /** 计算鼠标位置对应的进度 */
  function calculatePosition(event: MouseEvent, element: HTMLElement) {
    const rect = element.getBoundingClientRect()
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
  function startDragging(position: number) {
    cancelPointerFrame()
    cancelPresentation()
    isSeeking.value = false
    const core = options.playerCore.value
    const resume = core && (playback?.core === core ? playback.resume : !core.paused)
    const previousPause = playback?.core === core ? playback?.paused : undefined
    options.holdSeekPresentation?.()
    playback = core
      ? { core, resume: !!resume, paused: Promise.all([previousPause, core.pause()]).then(() => {}, error => xPlayerLogger.warn('拖动时暂停失败', error)) }
      : undefined
    options.setDragging(true)
    options.setDisabledHideOnMouseLeave(true)
    isDragging.value = true
    originalProgress.value = progressValue.value
    dragProgress.value = position * 100
    previewTime.value = position * duration.value
    options.getThumbnailPreview()?.({ kind: 'observe', time: previewTime.value, observedAt: performance.now() })
    document.addEventListener('mousemove', handleGlobalMouseMove)
    document.addEventListener('mouseup', handleGlobalMouseUp)
  }

  /** 更新拖拽 */
  function updateDragging(position: number) {
    if (!isDragging.value)
      return
    dragProgress.value = position * 100
    previewTime.value = position * duration.value
  }

  /** 停止拖拽 */
  function stopDragging(position: number) {
    if (isDragging.value) {
      /** 优先使用缩略图的时间（如果存在且可见） */
      const thumbnailFrameTime = thumbnailRef.value?.getCurrentFrameTime?.()
      const finalTime = thumbnailFrameTime ?? (position * duration.value)
      dragProgress.value = duration.value > 0 ? finalTime / duration.value * 100 : 0
      const session = playback
      if (session) {
        isSeeking.value = true
        void commitSeek(session, finalTime)
      }
      previewProgress.value = position * 100
      previewTime.value = finalTime
    }
    isDragging.value = false
    options.setDragging(false)
    options.setDisabledHideOnMouseLeave(false)
  }

  async function commitSeek(session: NonNullable<typeof playback>, time: number) {
    try {
      await session.paused
      if (playback !== session || options.playerCore.value !== session.core)
        return
      const seek = session.core.seek(time)
      const resume = session.resume ? session.core.play() : undefined
      const [outcome] = await Promise.all([seek, resume])
      if (outcome !== 'cancelled' && playback === session && options.playerCore.value === session.core && session.core.getRenderElement())
        await waitForPresentation()
    }
    catch (error) {
      xPlayerLogger.warn('拖动跳转失败', error)
    }
    finally {
      if (playback === session) {
        playback = undefined
        isSeeking.value = false
      }
    }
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

  /** BarWrapper 鼠标按下 */
  function handleBarWrapperMouseDown(event: MouseEvent) {
    if (event.button !== 0 || isDragging.value || !progressBarWrapperRef.value)
      return
    const position = calculatePosition(event, progressBarWrapperRef.value)
    startDragging(position)
  }

  /** BarWrapper 鼠标进入 */
  function handleBarWrapperMouseEnter(event: MouseEvent) {
    isInProgressBar.value = true
    if (!isDragging.value && progressBarWrapperRef.value)
      updatePreview(calculatePosition(event, progressBarWrapperRef.value))
    if (!isPreviewVisible.value) {
      showPreview()
    }
  }

  /** BarWrapper 鼠标移动 */
  function handleBarWrapperMouseMove(event: MouseEvent) {
    if (isDragging.value || !progressBarWrapperRef.value)
      return
    schedulePointerUpdate(event)
  }

  /** BarWrapper 鼠标离开 */
  function handleBarWrapperMouseLeave() {
    isInProgressBar.value = false
    if (!isDragging.value)
      cancelPointerFrame()
    hidePreview()
  }

  watch(progressBarWrapperRef, (element) => {
    if (!element && isInProgressBar.value)
      handleBarWrapperMouseLeave()
  }, { flush: 'sync' })

  /** 悬停与拖动共用一帧，始终使用最新位置。 */
  function schedulePointerUpdate(event: MouseEvent) {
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

  /** 全局鼠标移动 */
  function handleGlobalMouseMove(event: MouseEvent) {
    if (isDragging.value)
      schedulePointerUpdate(event)
  }

  /** 全局鼠标松开 */
  function handleGlobalMouseUp(event: MouseEvent) {
    cancelPointerFrame()
    document.removeEventListener('mousemove', handleGlobalMouseMove)
    document.removeEventListener('mouseup', handleGlobalMouseUp)
    const position = progressBarWrapperRef.value
      ? calculatePosition(event, progressBarWrapperRef.value)
      : dragProgress.value / 100
    options.getThumbnailPreview()?.({ kind: 'observe', time: position * duration.value, observedAt: performance.now() })
    stopDragging(position)
    if (!isInProgressBar.value) {
      hidePreview()
    }
  }

  /** 设置缩略图组件引用 */
  function setThumbnailRef(ref: typeof thumbnailRef.value) {
    thumbnailRef.value = ref
  }

  onUnmounted(() => {
    options.getThumbnailPreview()?.({ kind: 'leave' })
    playback = undefined
    cancelPresentation()
    cancelPointerFrame()
    document.removeEventListener('mousemove', handleGlobalMouseMove)
    document.removeEventListener('mouseup', handleGlobalMouseUp)
  })

  return {
    // 状态
    isDragging,
    isSeeking,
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
    handleBarWrapperMouseDown,
    handleBarWrapperMouseEnter,
    handleBarWrapperMouseMove,
    handleBarWrapperMouseLeave,
    setThumbnailRef,
  }
}
