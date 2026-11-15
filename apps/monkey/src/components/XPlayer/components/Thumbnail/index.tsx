import type { Ref } from 'vue'
import type { SubtitlePreviewCue } from '@/components/SubtitlePreview/parseSubtitlePreview'
import type { ThumbnailFrame } from '@/components/XPlayer/types'
import { StatusFeedback, useReducedMotion } from '@115master/ui'
import { image as imageUtil, number } from '@115master/utils'
import { refManualReset, useResizeObserver } from '@vueuse/core'
import { computed, defineComponent, onUnmounted, shallowRef, Teleport, Transition, vShow, watch, withDirectives } from 'vue'
import { parseSubtitlePreview } from '@/components/SubtitlePreview/parseSubtitlePreview'
import Loading from '@/components/XPlayer/components/Loading'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { formatTime } from '@/components/XPlayer/utils/time'
import { clsx } from '@/utils/clsx'
import { decodeSubtitleText } from '@/utils/encoding'
import { formatError } from '@/utils/errorFeedback'
import { secondsToMilliseconds } from '@/utils/timebase'

export default defineComponent({
  props: {
    visible: { type: Boolean, required: true },
    position: { type: Number, required: true },
    time: { type: Number, required: true },
    progressBarWidth: { type: Number, required: true },
  },
  setup(props, { expose }) {
    const styles = clsx({
      root: 'pointer-events-none absolute -top-2 left-0',
      image: {
        root: [
          'relative mb-2 flex items-center justify-center overflow-hidden rounded-2xl',
          'bg-black',
          'box-content',
          'border-4 border-white',
        ],
        error: 'absolute inset-0 flex items-center justify-center',
      },
      timeBox: {
        container:
          'flex w-full justify-center text-sm text-white select-none',
        value: 'inline-flex max-w-full min-w-0 items-center gap-2 rounded-lg bg-[rgb(22_22_25/0.93)] px-2.5 py-1 whitespace-nowrap shadow-sm',
        time: 'app-font-time shrink-0',
        subtitle: 'min-w-0 truncate',
      },
    })

    /** 默认宽度 */
    const DEFAULT_WIDTH = 250

    /** 默认高度 */
    const DEFAULT_HEIGHT = ratioHeight(DEFAULT_WIDTH, 16, 9)

    /** context */
    const { rootProps, source, refs, progressBar, subtitles } = usePlayerContext()

    /** 绘制缩略图请求 */
    const { onThumbnailRequest } = rootProps

    /** 画布 */
    const thumbnailCanvas = shallowRef<HTMLCanvasElement | null>(null)
    const videoCanvas = shallowRef<HTMLCanvasElement | null>(null)
    const motionElement = shallowRef<HTMLElement | null>(null)
    const videoPreviewHost = computed(() => refs.rootRef.value?.querySelector<HTMLElement>('[data-app-player-scrub-preview-host]'))
    const captionOnly = computed<boolean>((previous) => {
      if (!props.visible)
        return previous ?? false
      return progressBar.isDragging.value || progressBar.isSeeking.value
    })

    /** 容器 */
    const { previewTransform, thumbnailContainerSize } = usePreviewContainer()

    /** 缩略图 */
    const thumb = useThumb()

    /** 是否显示 */
    const boxVisible = computed(() => props.visible && previewTransform.value !== undefined)
    const hoverImageVisible = computed(() => boxVisible.value && !captionOnly.value)
    const reducedMotion = useReducedMotion()
    const { isPresented } = usePreviewMotion()

    /** 当前预览是否正在加载 */
    const isLoadingPreview = computed(() => boxVisible.value && thumb.loading.value && thumb.lastHoverTime.value >= 0 && !thumb.error.value)
    const currentImage = computed(() => thumb.renderTime.value === thumb.lastHoverTime.value && !thumb.error.value ? thumb.renderImage.value : undefined)
    const videoImage = shallowRef<ThumbnailFrame>()
    const videoLoading = computed(() => isLoadingPreview.value && !(progressBar.isSeeking.value && videoImage.value))
    const videoPreviewVisible = computed(() => (progressBar.isDragging.value || progressBar.isSeeking.value) && !!onThumbnailRequest && (!!videoImage.value || videoLoading.value))
    /** 渲染缩略图 */
    const hoverFrame = useRenderThumbnail(
      thumbnailCanvas,
      hoverImageVisible,
      currentImage,
      isLoadingPreview,
    )
    const videoFrame = useRenderThumbnail(videoCanvas, videoPreviewVisible, videoImage, videoLoading)
    const dragStartFrame = shallowRef<ThumbnailFrame>()
    const previewFrame = computed(() => progressBar.isDragging.value || progressBar.isSeeking.value ? videoFrame.value ?? dragStartFrame.value : hoverFrame.value)
    watch(progressBar.isDragging, (dragging) => {
      if (dragging)
        dragStartFrame.value = videoFrame.value ?? hoverFrame.value
    }, { flush: 'sync' })
    watch([videoFrame, progressBar.isDragging, progressBar.isSeeking], ([frame, dragging, seeking]) => {
      if (frame || (!dragging && !seeking))
        dragStartFrame.value = undefined
    }, { flush: 'sync' })
    const retainedFrames = new Map<NonNullable<ThumbnailFrame>, () => void>()
    watch([thumb.renderImage, videoImage, hoverFrame, videoFrame, dragStartFrame], (frames) => {
      const current = new Set(frames)
      for (const frame of current) {
        if (frame?.retain && !retainedFrames.has(frame))
          retainedFrames.set(frame, frame.retain())
      }
      for (const [frame, release] of retainedFrames) {
        if (!current.has(frame)) {
          retainedFrames.delete(frame)
          release()
        }
      }
    }, { flush: 'sync' })
    onUnmounted(() => {
      for (const release of retainedFrames.values())
        release()
      retainedFrames.clear()
    })
    watch([progressBar.isDragging, progressBar.isSeeking, () => thumb.renderImage.value, () => thumb.loading.value, () => thumb.error.value], () => {
      if (progressBar.isSeeking.value) {
        videoImage.value = previewFrame.value
        return
      }
      if (!progressBar.isDragging.value || thumb.error.value || (!thumb.loading.value && !thumb.renderImage.value))
        videoImage.value = undefined
      else if (thumb.renderImage.value)
        videoImage.value = thumb.renderImage.value
    })

    /** 处理缩略图更新 */
    const { cancelUpdate } = useThumbnailUpdate(thumb)

    /** 时间与字幕共用实际预览帧的时钟，收起期间保留最后内容。 */
    const previewTime = computed<number>((previous) => {
      if (progressBar.isSeeking.value && previewFrame.value)
        return previewFrame.value.frameTime
      if (!props.visible)
        return previous ?? props.time
      return previewFrame.value?.frameTime ?? props.time
    })
    const time = computed(() => formatTime(previewTime.value))
    const subtitleCues = shallowRef<SubtitlePreviewCue[]>([])
    watch(() => subtitles.current.value, async (current, _, onCleanup) => {
      subtitleCues.value = []
      if (!current?.raw)
        return
      let cancelled = false
      onCleanup(() => cancelled = true)
      try {
        const text = await decodeSubtitleText(current.raw)
        if (!cancelled)
          subtitleCues.value = parseSubtitlePreview(text, current.format)
      }
      catch {
        // 预览只补充字幕文本，读取失败时继续显示时间。
      }
    }, { immediate: true })
    const subtitleText = computed(() => {
      const subtitleTime = secondsToMilliseconds(previewTime.value - subtitles.delay.value)
      const matches = subtitleCues.value.filter(cue => secondsToMilliseconds(cue.startSeconds) <= subtitleTime && subtitleTime < secondsToMilliseconds(cue.endSeconds))
      const authoredFormat = ['ass', 'ssa'].includes(subtitles.current.value?.format.trim().toLowerCase() ?? '')
      return (authoredFormat ? matches : matches.slice(0, 1)).map(cue => cue.text).join(' ').replace(/\s+/g, ' ').trim()
    })

    /** 获取当前缩略图的时间（如果存在且可见） */
    function getCurrentFrameTime(): number | null {
      return boxVisible.value ? previewFrame.value?.frameTime ?? null : null
    }

    /** 只动画透明度和变换，快速进出时直接反转当前进度。 */
    function usePreviewMotion() {
      const isPresented = shallowRef(false)
      const duration = 180
      let animation: Animation | undefined

      function finish() {
        isPresented.value = boxVisible.value
        animation?.cancel()
        animation = undefined
      }

      watch([boxVisible, reducedMotion], ([visible, motion]) => {
        const element = motionElement.value
        if (!element || motion || typeof element.animate !== 'function') {
          finish()
          return
        }
        if (!visible && !isPresented.value)
          return

        isPresented.value = true
        if (!animation) {
          animation = element.animate([
            { opacity: 0, transform: 'translateY(6px) scale(0.9)' },
            { opacity: 1, transform: 'translateY(0) scale(1)' },
          ], { duration, fill: 'both', easing: 'cubic-bezier(0.2, 0, 0, 1)' })
          animation.pause()
          animation.currentTime = visible ? 0 : duration
        }
        const current = animation
        current.updatePlaybackRate(visible ? 1 : -1.5)
        current.play()
        void current.finished.then(() => {
          if (animation === current)
            finish()
        }, () => {})
      }, { flush: 'post', immediate: true })

      onUnmounted(() => animation?.cancel())
      return { isPresented }
    }

    /**
     * 计算缩略图高度
     * @param width 宽度
     * @param ratioWidth 比例宽度
     * @param ratioHeight 比例高度
     * @returns 高度
     */
    function ratioHeight(width: number, ratioWidth: number, ratioHeight: number) {
      return (width * ratioHeight) / ratioWidth
    }

    /** 缩略图状态 */
    function useThumb() {
      /** 最后一次悬停时间 */
      const lastHoverTime = refManualReset(-1)
      /** 渲染时间 */
      const renderTime = refManualReset(-1)
      /** 渲染图片 */
      const renderImage = refManualReset<ThumbnailFrame | undefined>(undefined)
      /** 错误 */
      const error = refManualReset<unknown>(undefined)
      /** 是否正在加载 */
      const loading = refManualReset(false)
      return {
        lastHoverTime,
        renderTime,
        renderImage,
        error,
        loading,
        reset: () => {
          lastHoverTime.reset()
          loading.reset()
          renderTime.reset()
          renderImage.reset()
          error.reset()
        },
      }
    }

    /** 计算预览容器位移 */
    function usePreviewContainer() {
      const edgeGap = 12
      const borderWidth = 4
      const bounds = shallowRef<{ left: number, width: number }>()
      const measuredPreviewWidth = shallowRef(0)
      let measurementFrame: number | undefined
      const viewport = computed(() => progressBar.progressBarWrapperRef.value?.closest<HTMLElement>('[data-app-player-viewport]') ?? refs.rootRef.value)

      /** 仅在显示或容器尺寸变化时读取布局，鼠标移动只使用缓存的边界。 */
      function updateBounds() {
        if (!props.visible)
          return
        const player = viewport.value
        const track = progressBar.progressBarWrapperRef.value
        if (!player || !track || props.progressBarWidth <= 0) {
          bounds.value = undefined
          return
        }
        const playerRect = player.getBoundingClientRect()
        const trackRect = track.getBoundingClientRect()
        if (playerRect.width <= 0 || trackRect.width <= 0) {
          bounds.value = undefined
          return
        }
        const scale = trackRect.width / props.progressBarWidth
        bounds.value = {
          left: (playerRect.left - trackRect.left) / scale,
          width: playerRect.width / scale,
        }
        measuredPreviewWidth.value = motionElement.value?.offsetWidth ?? 0
      }

      function scheduleMeasurement() {
        if (measurementFrame !== undefined)
          return
        measurementFrame = requestAnimationFrame(() => {
          measurementFrame = undefined
          updateBounds()
        })
      }

      useResizeObserver([viewport, progressBar.progressBarWrapperRef, motionElement], scheduleMeasurement, { box: 'border-box' })
      watch(() => [props.visible, props.progressBarWidth, captionOnly.value], updateBounds, { flush: 'post', immediate: true })
      onUnmounted(() => {
        if (measurementFrame !== undefined)
          cancelAnimationFrame(measurementFrame)
      })

      const thumbnailContainerSize = computed(() => {
        const width = bounds.value
          ? Math.min(DEFAULT_WIDTH, Math.max(0, bounds.value.width - edgeGap * 2 - borderWidth * 2))
          : DEFAULT_WIDTH
        return { width, height: ratioHeight(width, 16, 9), outerWidth: width + borderWidth * 2 }
      })

      const previewTransform = computed<number | undefined>((previous) => {
        // 收起期间保持原位置，避免父组件重置进度导致动画跳向起点。
        if (!props.visible)
          return previous
        if (!bounds.value)
          return undefined

        /** 悬停按缩略图含边框宽度限位，拖拽按实际标签宽度限位。 */
        const previewWidth = captionOnly.value
          ? measuredPreviewWidth.value || thumbnailContainerSize.value.outerWidth
          : thumbnailContainerSize.value.outerWidth
        const offset = props.progressBarWidth * props.position / 100 - previewWidth / 2
        const min = bounds.value.left + edgeGap
        const max = Math.max(min, bounds.value.left + bounds.value.width - edgeGap - previewWidth)
        return number.boundary(offset, min, max)
      })
      return {
        previewTransform,
        thumbnailContainerSize,
      }
    }

    /** 渲染缩略图 */
    function useRenderThumbnail(
      thumbnailCanvas: Ref<HTMLCanvasElement | null>,
      visible: Ref<boolean>,
      image: Ref<ThumbnailFrame>,
      loading: Ref<boolean>,
    ) {
      const presentedFrame = shallowRef<ThumbnailFrame>()
      /** 动画请求 ID */
      let animationRequestID: number | null = null
      let renderedKind: 'empty' | 'image' = 'empty'
      let renderedImage: ImageBitmap | undefined

      /** canvas 上下文 */
      const ctx = computed(() => thumbnailCanvas.value?.getContext('2d'))

      function stopRendering() {
        if (animationRequestID !== null) {
          cancelAnimationFrame(animationRequestID)
          animationRequestID = null
        }
      }

      function clearCanvas(preserveFrame = false) {
        const canvas = thumbnailCanvas.value
        if (renderedKind !== 'empty' && canvas)
          ctx.value?.clearRect(0, 0, canvas.width, canvas.height)
        renderedKind = 'empty'
        renderedImage = undefined
        if (!preserveFrame)
          presentedFrame.value = undefined
      }

      /** 渲染缩略图 */
      function renderThumbnail() {
        animationRequestID = null
        const context = ctx.value
        if (!context || !visible.value || !thumbnailCanvas.value)
          return
        const { width, height } = thumbnailCanvas.value
        if (loading.value) {
          clearCanvas(true)
          return
        }

        const renderImage = image.value

        if (renderImage) {
          if (renderedKind === 'image' && renderedImage === renderImage.img) {
            presentedFrame.value = renderImage
            return
          }
          context.clearRect(0, 0, width, height)
          const imgWidth = renderImage.img.width
          const imgHeight = renderImage.img.height
          const { width: resizeWidth, height: resizeHeight } = imageUtil.resize(
            imgWidth,
            imgHeight,
            width,
            height,
          )
          const dx = (width - resizeWidth) / 2
          const dy = (height - resizeHeight) / 2
          context.drawImage(
            renderImage.img,
            dx,
            dy,
            resizeWidth,
            resizeHeight,
          )
          renderedKind = 'image'
          renderedImage = renderImage.img
          presentedFrame.value = renderImage
          return
        }

        clearCanvas()
      }

      function scheduleRender() {
        if (!visible.value || !ctx.value) {
          stopRendering()
          presentedFrame.value = undefined
          // 保留已绘制的像素供收起动画复用；不增加动画帧或重新上传图片。
          return
        }
        if (animationRequestID === null)
          animationRequestID = requestAnimationFrame(renderThumbnail)
      }

      watch(thumbnailCanvas, () => {
        renderedKind = 'empty'
        renderedImage = undefined
        presentedFrame.value = undefined
      }, { flush: 'sync' })

      /** 仅在图片或显示状态变化时绘制，加载动画由共享组件负责。 */
      watch(
        [thumbnailCanvas, visible, image, loading],
        scheduleRender,
        { flush: 'post', immediate: true },
      )

      onUnmounted(stopRendering)
      return presentedFrame
    }

    /** 处理缩略图更新 */
    function useThumbnailUpdate(thumb: ReturnType<typeof useThumb>) {
      /** 防抖时间 */
      const DEBOUNCE_TIME = 50

      let lastTimer: number | undefined
      let controller: AbortController | undefined
      let revision = 0

      function clearTimer() {
        if (lastTimer !== undefined)
          window.clearTimeout(lastTimer)
        lastTimer = undefined
      }

      function cancelUpdate() {
        revision++
        clearTimer()
        controller?.abort()
        controller = undefined
      }

      async function updateThumbnail(hoverTime: number, isLast: boolean, requestRevision: number) {
        const signal = controller!.signal
        const isCurrent = () => !signal.aborted && requestRevision === revision
        try {
          const cacheImage = await onThumbnailRequest?.({ type: 'Cache', time: hoverTime, isLast, signal })
          if (!isCurrent())
            return
          if (cacheImage) {
            thumb.renderImage.value = cacheImage
            thumb.renderTime.value = hoverTime
            thumb.loading.reset()
            thumb.error.reset()
            clearTimer()
            return
          }
          thumb.renderImage.reset()
          thumb.loading.value = true
          if (!isLast)
            return
          const newImage = await onThumbnailRequest?.({ type: 'Must', time: hoverTime, isLast, signal })
          if (!isCurrent())
            return
          thumb.loading.reset()
          if (!newImage)
            return
          thumb.renderImage.value = newImage
          thumb.renderTime.value = hoverTime
          thumb.error.reset()
        }
        catch (error) {
          if (!isCurrent())
            return
          thumb.loading.reset()
          thumb.error.value = error
        }
      }

      watch(
        () => [props.visible, props.time, progressBar.isDragging.value] as const,
        ([, , dragging], previous) => {
          clearTimer()
          if (dragging || dragging !== previous?.[2])
            cancelUpdate()
          if (!dragging)
            revision++
          if (!onThumbnailRequest || !props.visible || props.time < 0) {
            cancelUpdate()
            thumb.reset()
            return
          }
          controller ??= new AbortController()
          const hoverTime = props.time
          const requestRevision = revision
          thumb.lastHoverTime.value = hoverTime
          thumb.error.reset()
          if (dragging) {
            if (thumb.renderImage.value && thumb.renderTime.value === hoverTime)
              return
            void updateThumbnail(hoverTime, true, requestRevision)
            return
          }
          lastTimer = window.setTimeout(() => {
            lastTimer = undefined
            void updateThumbnail(hoverTime, true, requestRevision)
          }, DEBOUNCE_TIME)
          void updateThumbnail(hoverTime, false, requestRevision)
        },
      )
      return { cancelUpdate }
    }

    watch(source.list, () => {
      cancelUpdate()
      thumb.reset()
      videoImage.value = undefined
      dragStartFrame.value = undefined
    })
    onUnmounted(cancelUpdate)

    /** 暴露方法供父组件调用 */
    expose({ getCurrentFrameTime, videoPreviewVisible })
    return () => (
      <>
        {videoPreviewHost.value && videoPreviewVisible.value && (
          <Teleport to={videoPreviewHost.value}>
            <div data-app-player-scrub-preview="" class={['pointer-events-none absolute inset-0 flex items-center justify-center', videoLoading.value ? 'bg-black' : 'bg-black/60']}>
              <canvas
                ref={videoCanvas}
                v-show={!videoLoading.value}
                class="h-full w-full object-contain"
                width={videoImage.value?.img.width ?? DEFAULT_WIDTH}
                height={videoImage.value?.img.height ?? DEFAULT_HEIGHT}
                role="img"
                aria-label="拖动预览"
              />
              {(videoLoading.value || progressBar.isSeeking.value) && <Loading label="预览加载中" showBandwidth={false} />}
            </div>
          </Teleport>
        )}
        <div class={styles.root} aria-hidden={!boxVisible.value} style={{ transform: `translateX(${previewTransform.value ?? 0}px) translateY(-100%)`, visibility: isPresented.value ? 'visible' : 'hidden', willChange: isPresented.value ? 'transform' : undefined }}>
          <div ref={motionElement} data-app-player-thumbnail="" class="origin-bottom" style={{ width: captionOnly.value ? 'max-content' : `${thumbnailContainerSize.value.outerWidth}px`, maxWidth: `${thumbnailContainerSize.value.outerWidth}px` }}>
            <div v-show={hoverImageVisible.value} class={styles.image.root} style={{ width: `${thumbnailContainerSize.value.width}px`, height: `${thumbnailContainerSize.value.height}px` }}>
              <canvas ref={thumbnailCanvas} v-show={!isLoadingPreview.value} class="h-full w-full" width={DEFAULT_WIDTH} height={DEFAULT_HEIGHT} />
              {hoverImageVisible.value && isLoadingPreview.value && <Loading label="预览加载中" showBandwidth={false} />}
              <Transition enterActiveClass="transition-all duration-300 ease-[var(--ui-ease-enter)]" leaveActiveClass="transition-all duration-60 ease-[var(--ui-ease-exit)]" enterFromClass="opacity-0 scale-0" leaveToClass="opacity-0 scale-0">
                {withDirectives(<div class={styles.image.error}><StatusFeedback status="error" message={formatError(thumb.error.value)} size="xs" padded={false} /></div>, [[vShow, thumb.error.value]])}
              </Transition>
            </div>
            <div class={styles.timeBox.container}>
              <div class={styles.timeBox.value} data-app-player-preview-caption="">
                <span class={styles.timeBox.time}>{time.value}</span>
                {subtitleText.value && <span class={styles.timeBox.subtitle}>{subtitleText.value}</span>}
              </div>
            </div>
          </div>
        </div>
      </>
    )
  },
})
