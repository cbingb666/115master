import type { ThumbnailFrame, ThumbnailRequest, useProgressBar, VideoColorPreviewHandle } from '@115master/player-features'
import type { VideoSource } from '@115master/player-session'
import type { CSSProperties, PropType, Ref } from 'vue'
import { formatError, StatusFeedback, useReducedMotion } from '@115master/ui'
import { format, image as imageUtil, number } from '@115master/utils'
import { refManualReset, useResizeObserver } from '@vueuse/core'
import { computed, defineComponent, onUnmounted, shallowRef, Teleport, Transition, vShow, watch, withDirectives } from 'vue'
import { LoadingAnimation } from '../Loading'

type VideoPreviewState
  = | { kind: 'hidden' }
    | { kind: 'dragging', frame: ThumbnailFrame, loading: boolean }
    | { kind: 'handoff', frame: NonNullable<ThumbnailFrame> }

export interface TimelinePreviewHandle {
  getCurrentFrameTime: () => number | null
  readonly videoPreviewVisible: boolean
}

export const timelinePreviewPositionProps = {
  visible: { type: Boolean, required: true },
  position: { type: Number, required: true },
  time: { type: Number, required: true },
  progressBarWidth: { type: Number, required: true },
} as const

export const TimelinePreview = defineComponent({
  props: {
    ...timelinePreviewPositionProps,
    progressBar: { type: Object as PropType<Pick<ReturnType<typeof useProgressBar>, 'isDragging' | 'isSeeking' | 'progressBarWrapperRef'>>, required: true },
    viewport: Object as PropType<HTMLElement | null>,
    previewHost: Object as PropType<HTMLElement | null>,
    sources: Array as PropType<readonly VideoSource[]>,
    request: Function as PropType<ThumbnailRequest>,
    colorPreview: Object as PropType<VideoColorPreviewHandle>,
    zoomedPreview: Object as PropType<{ frameStyle: CSSProperties, viewportWidth: number, viewportHeight: number }>,
    getCaption: Function as PropType<(time: number) => string>,
    compact: Boolean,
    avoid: Array as PropType<readonly HTMLElement[]>,
  },
  setup(props, { expose }) {
    const DEFAULT_WIDTH = 250
    const DEFAULT_HEIGHT = ratioHeight(DEFAULT_WIDTH, 16, 9)

    const { progressBar } = props
    const hasThumbnailRequest = computed(() => Boolean(props.request))
    const thumbnailCanvas = shallowRef<HTMLCanvasElement | null>(null)
    const videoCanvas = shallowRef<HTMLCanvasElement | null>(null)
    const motionElement = shallowRef<HTMLElement | null>(null)
    const captionOnly = computed<boolean>((previous) => {
      if (!hasThumbnailRequest.value)
        return true
      if (!props.visible)
        return previous ?? false
      return progressBar.isDragging.value
    })

    const { previewTransform, thumbnailContainerSize } = usePreviewContainer()
    const hoverViewportStyle = computed(() => {
      const zoomed = props.zoomedPreview
      if (!zoomed)
        return
      const { viewportWidth, viewportHeight } = zoomed
      const { width, height } = thumbnailContainerSize.value
      const fit = Math.min(width / viewportWidth, height / viewportHeight)
      return { width: `${viewportWidth * fit}px`, height: `${viewportHeight * fit}px` }
    })
    const thumb = useThumb()

    const boxVisible = computed(() => props.visible && previewTransform.value !== undefined)
    const hoverImageVisible = computed(() => boxVisible.value && !captionOnly.value)
    const reducedMotion = useReducedMotion()
    const { isPresented } = usePreviewMotion()

    const isLoadingPreview = computed(() => boxVisible.value && thumb.loading.value && thumb.lastHoverTime.value >= 0 && !thumb.error.value)
    const isCheckingCache = computed(() => boxVisible.value && !thumb.loading.value && !thumb.error.value && thumb.lastHoverTime.value >= 0 && thumb.renderTime.value !== thumb.lastHoverTime.value)
    const currentImage = computed(() => thumb.renderTime.value === thumb.lastHoverTime.value && !thumb.error.value ? thumb.renderImage.value : undefined)
    const dragVideoFrame = shallowRef<ThumbnailFrame>()
    const dragPresentedFrame = shallowRef<ThumbnailFrame>()
    const handoffFrame = shallowRef<ThumbnailFrame>()
    const videoPreviewState = computed<VideoPreviewState>(() => {
      if (!hasThumbnailRequest.value)
        return { kind: 'hidden' }
      if (progressBar.isDragging.value) {
        const frame = dragVideoFrame.value
        const loading = isLoadingPreview.value
        return frame || loading ? { kind: 'dragging', frame, loading } : { kind: 'hidden' }
      }
      if (progressBar.isSeeking.value && handoffFrame.value)
        return { kind: 'handoff', frame: handoffFrame.value }
      return { kind: 'hidden' }
    })
    const videoPreviewVisible = computed(() => videoPreviewState.value.kind !== 'hidden')
    const videoImage = computed(() => videoPreviewState.value.kind === 'hidden' ? undefined : videoPreviewState.value.frame)
    const videoLoading = computed(() => videoPreviewState.value.kind === 'dragging' && videoPreviewState.value.loading)
    const videoCheckingCache = computed(() => videoPreviewState.value.kind === 'dragging' && isCheckingCache.value)
    const hoverFrame = useRenderThumbnail(
      thumbnailCanvas,
      hoverImageVisible,
      currentImage,
      isLoadingPreview,
      isCheckingCache,
      computed(() => props.zoomedPreview !== undefined),
    )
    const videoFrame = useRenderThumbnail(videoCanvas, videoPreviewVisible, videoImage, videoLoading, videoCheckingCache)
    const previewFrame = computed(() => progressBar.isDragging.value ? dragPresentedFrame.value : hoverFrame.value)
    watch(progressBar.isDragging, (dragging) => {
      if (!dragging)
        return
      dragPresentedFrame.value = hoverFrame.value
      handoffFrame.value = undefined
    }, { flush: 'sync' })
    watch(progressBar.isSeeking, (seeking) => {
      handoffFrame.value = seeking ? dragPresentedFrame.value : undefined
    }, { flush: 'sync' })
    watch(videoFrame, (frame) => {
      if (progressBar.isDragging.value && frame)
        dragPresentedFrame.value = frame
    }, { flush: 'sync' })
    watch([progressBar.isDragging, progressBar.isSeeking], ([dragging, seeking]) => {
      if (!dragging && !seeking)
        dragPresentedFrame.value = undefined
    })
    const retainedFrames = new Map<NonNullable<ThumbnailFrame>, () => void>()
    watch([thumb.renderImage, dragVideoFrame, hoverFrame, videoFrame, dragPresentedFrame, handoffFrame], (frames) => {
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
    watch([progressBar.isDragging, currentImage, thumb.renderImage, thumb.loading, thumb.error], ([dragging, image, renderedImage, loading, error]) => {
      if (!dragging) {
        dragVideoFrame.value = undefined
        return
      }
      if (error || (!loading && !renderedImage)) {
        dragVideoFrame.value = undefined
        dragPresentedFrame.value = undefined
      }
      else if (image) {
        dragVideoFrame.value = image
      }
    })

    const { cancelUpdate } = useThumbnailUpdate(thumb)

    const previewTime = computed<number>((previous) => {
      if (!props.visible)
        return previous ?? props.time
      return previewFrame.value?.frameTime ?? props.time
    })
    const time = computed(() => format.durationFromSeconds(previewTime.value))
    const subtitleText = computed(() => props.getCaption?.(previewTime.value))

    function getCurrentFrameTime(): number | null {
      return boxVisible.value ? previewFrame.value?.frameTime ?? null : null
    }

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
          const style = element.ownerDocument.defaultView?.getComputedStyle(element)
          const easing = style?.getPropertyValue('--ui-ease-enter').trim() || 'ease-out'
          animation = element.animate([
            { opacity: 0, transform: 'translateY(6px) scale(0.9)' },
            { opacity: 1, transform: 'translateY(0) scale(1)' },
          ], { duration, fill: 'both', easing })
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

    function ratioHeight(width: number, ratioWidth: number, ratioHeight: number) {
      return (width * ratioHeight) / ratioWidth
    }

    function useThumb() {
      const lastHoverTime = refManualReset(-1)
      const renderTime = refManualReset(-1)
      const renderImage = refManualReset<ThumbnailFrame | undefined>(undefined)
      const error = refManualReset<unknown>(undefined)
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

    function usePreviewContainer() {
      const edgeGap = props.compact ? 8 : 12
      const compactGap = 4
      const compactCaptionHeight = 22
      const borderWidth = props.compact ? 1 : 4
      const maxWidth = props.compact ? 154 : DEFAULT_WIDTH
      const bounds = shallowRef<{ left: number, width: number, imageWidth: number }>()
      const measuredPreviewWidth = shallowRef(0)
      let measurementFrame: number | undefined
      const viewport = computed(() => progressBar.progressBarWrapperRef.value?.closest<HTMLElement>('[data-app-player-viewport]') ?? props.viewport)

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
        let left = playerRect.left + edgeGap * scale
        let right = playerRect.right - edgeGap * scale
        let imageWidth = maxWidth
        if (props.compact) {
          const gap = compactGap * scale
          const bottom = trackRect.top - gap
          const availableHeight = Math.max(0, (bottom - playerRect.top) / scale - compactCaptionHeight - compactGap)
          const availableWidth = Math.max(0, (right - left) / scale - borderWidth * 2)
          imageWidth = Math.min(maxWidth, availableHeight * 16 / 9, availableWidth)
          const height = compactCaptionHeight + (captionOnly.value ? 0 : ratioHeight(imageWidth, 16, 9))
          const top = bottom - height * scale
          const midpoint = (left + right) / 2
          for (const element of props.avoid ?? []) {
            const rect = element.getBoundingClientRect()
            if (rect.width <= 0 || rect.bottom + gap <= top || rect.top >= bottom + gap)
              continue
            if (rect.left + rect.width / 2 < midpoint)
              left = Math.max(left, rect.right + gap)
            else
              right = Math.min(right, rect.left - gap)
          }
        }
        bounds.value = { left: (left - trackRect.left) / scale, width: (right - left) / scale, imageWidth }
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

      const measurementTargets = computed(() => [viewport.value, progressBar.progressBarWrapperRef.value, motionElement.value, ...(props.avoid ?? [])])
      useResizeObserver(measurementTargets, scheduleMeasurement, { box: 'border-box' })
      watch(() => [props.visible, props.progressBarWidth, captionOnly.value], updateBounds, { flush: 'post', immediate: true })
      onUnmounted(() => {
        if (measurementFrame !== undefined)
          cancelAnimationFrame(measurementFrame)
      })

      const thumbnailContainerSize = computed(() => {
        const width = bounds.value
          ? Math.min(bounds.value.imageWidth, Math.max(0, bounds.value.width - borderWidth * 2))
          : maxWidth
        return { width, height: ratioHeight(width, 16, 9), outerWidth: width + borderWidth * 2 }
      })

      const previewTransform = computed<number | undefined>((previous) => {
        if (!props.visible)
          return previous
        if (!bounds.value)
          return undefined

        const previewWidth = captionOnly.value
          ? measuredPreviewWidth.value || thumbnailContainerSize.value.outerWidth
          : thumbnailContainerSize.value.outerWidth
        const offset = props.progressBarWidth * props.position / 100 - previewWidth / 2
        const min = bounds.value.left
        const max = Math.max(min, min + bounds.value.width - previewWidth)
        return number.boundary(offset, min, max)
      })
      return {
        previewTransform,
        thumbnailContainerSize,
      }
    }

    function useRenderThumbnail(
      thumbnailCanvas: Ref<HTMLCanvasElement | null>,
      visible: Ref<boolean>,
      image: Ref<ThumbnailFrame>,
      loading: Ref<boolean>,
      pending: Ref<boolean>,
      fillCanvas?: Readonly<Ref<boolean>>,
    ) {
      const presentedFrame = shallowRef<ThumbnailFrame>()
      let paintedFrame: { bitmap: ImageBitmap, colorRevision: number, fullFrame: boolean } | undefined

      const ctx = computed(() => thumbnailCanvas.value?.getContext('2d'))

      function clearCanvas() {
        const canvas = thumbnailCanvas.value
        if (paintedFrame && canvas)
          ctx.value?.clearRect(0, 0, canvas.width, canvas.height)
        paintedFrame = undefined
        presentedFrame.value = undefined
      }

      function renderThumbnail() {
        const context = ctx.value
        if (!context || !visible.value || !thumbnailCanvas.value) {
          presentedFrame.value = undefined
          return
        }
        const { width, height } = thumbnailCanvas.value
        if (loading.value) {
          clearCanvas()
          return
        }

        const fullFrame = fillCanvas?.value ?? false
        const renderImage = image.value ?? (
          pending.value && paintedFrame && fullFrame !== paintedFrame.fullFrame ? presentedFrame.value : undefined
        )
        const colorRevision = props.colorPreview?.revision.value ?? 0
        if (!renderImage) {
          if (!pending.value)
            clearCanvas()
          return
        }

        const { img: bitmap } = renderImage
        if (paintedFrame?.bitmap === bitmap && paintedFrame.colorRevision === colorRevision && paintedFrame.fullFrame === fullFrame) {
          presentedFrame.value = renderImage
          return
        }

        const stylizedSource = props.colorPreview?.renderSource(bitmap) ?? bitmap
        context.clearRect(0, 0, width, height)
        const { width: resizeWidth, height: resizeHeight } = fullFrame
          ? { width, height }
          : imageUtil.resize(bitmap.width, bitmap.height, width, height)
        const dx = (width - resizeWidth) / 2
        const dy = (height - resizeHeight) / 2
        context.drawImage(stylizedSource, dx, dy, resizeWidth, resizeHeight)
        paintedFrame = { bitmap, colorRevision, fullFrame }
        presentedFrame.value = renderImage
      }

      watch(thumbnailCanvas, () => {
        paintedFrame = undefined
        presentedFrame.value = undefined
      }, { flush: 'sync' })

      watch(
        [thumbnailCanvas, visible, image, loading, pending, () => fillCanvas?.value, () => props.colorPreview?.revision.value ?? 0],
        renderThumbnail,
        { flush: 'post', immediate: true },
      )

      return presentedFrame
    }

    function useThumbnailUpdate(thumb: ReturnType<typeof useThumb>) {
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
          const cacheImage = await props.request?.({ type: 'Cache', time: hoverTime, isLast, signal })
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
          const newImage = await props.request?.({ type: 'Must', time: hoverTime, isLast, signal })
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
        () => [props.visible, props.time, progressBar.isDragging.value, hasThumbnailRequest.value] as const,
        ([, , dragging, enabled], previous) => {
          clearTimer()
          if (dragging || dragging !== previous?.[2])
            cancelUpdate()
          if (!dragging)
            revision++
          if (!enabled || !props.visible || props.time < 0) {
            cancelUpdate()
            thumb.reset()
            return
          }
          const hoverTime = props.time
          const requestRevision = revision
          thumb.lastHoverTime.value = hoverTime
          thumb.error.reset()
          const renderImage = thumb.renderImage.value
          const reusableFrame = renderImage && (thumb.renderTime.value === hoverTime || (!dragging && renderImage.frameTime === hoverTime))
            ? renderImage
            : (!dragging && handoffFrame.value?.frameTime === hoverTime ? handoffFrame.value : undefined)
          if (reusableFrame) {
            thumb.renderImage.value = reusableFrame
            thumb.renderTime.value = hoverTime
            thumb.loading.reset()
            return
          }
          controller ??= new AbortController()
          if (dragging) {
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

    function resetPreview() {
      cancelUpdate()
      thumb.reset()
      dragVideoFrame.value = undefined
      dragPresentedFrame.value = undefined
      handoffFrame.value = undefined
    }

    watch(() => props.sources, resetPreview)
    watch(hasThumbnailRequest, (enabled) => {
      if (!enabled)
        resetPreview()
    })
    onUnmounted(cancelUpdate)

    expose({
      getCurrentFrameTime,
      get videoPreviewVisible() {
        return videoPreviewVisible.value
      },
    } satisfies TimelinePreviewHandle)
    return () => (
      <>
        {props.previewHost && videoPreviewVisible.value && (
          <Teleport to={props.previewHost}>
            <div data-app-player-scrub-preview="" class={['pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden', videoLoading.value ? 'bg-black' : 'bg-black/60']}>
              <canvas
                ref={videoCanvas}
                v-show={!videoLoading.value}
                class="h-full w-full object-contain"
                style={props.zoomedPreview?.frameStyle}
                width={videoImage.value?.img.width ?? DEFAULT_WIDTH}
                height={videoImage.value?.img.height ?? DEFAULT_HEIGHT}
                role="img"
                aria-label="拖动预览"
              />
              {(videoPreviewState.value.kind === 'handoff' || videoLoading.value) && <LoadingAnimation label="预览加载中" />}
            </div>
          </Teleport>
        )}
        <div class={['pointer-events-none absolute left-0', props.compact ? '-top-1' : '-top-2']} aria-hidden={!boxVisible.value} style={{ transform: `translateX(${previewTransform.value ?? 0}px) translateY(-100%)`, visibility: isPresented.value ? 'visible' : 'hidden', willChange: isPresented.value ? 'transform' : undefined }}>
          <div ref={motionElement} data-app-player-thumbnail="" class={['origin-bottom', props.compact && 'ui-surface-overlay overflow-hidden rounded-field']} style={{ width: captionOnly.value ? 'max-content' : `${thumbnailContainerSize.value.outerWidth}px`, maxWidth: `${thumbnailContainerSize.value.outerWidth}px` }}>
            {hasThumbnailRequest.value && (
              <div v-show={hoverImageVisible.value} data-theme="dark" class={['relative box-content flex items-center justify-center overflow-hidden bg-black', !props.compact && 'mb-2 rounded-2xl border-4 border-white']} style={{ width: `${thumbnailContainerSize.value.width}px`, height: `${thumbnailContainerSize.value.height}px` }}>
                <div class="relative h-full w-full overflow-hidden" style={hoverViewportStyle.value}>
                  <canvas ref={thumbnailCanvas} v-show={!isLoadingPreview.value} class="h-full w-full" style={props.zoomedPreview?.frameStyle} width={DEFAULT_WIDTH} height={DEFAULT_HEIGHT} />
                </div>
                {hoverImageVisible.value && isLoadingPreview.value && <LoadingAnimation label="预览加载中" />}
                <Transition
                  enterActiveClass="transition-[opacity,scale] duration-300 ease-[var(--ui-ease-enter)] motion-reduce:transition-none"
                  leaveActiveClass="transition-[opacity,scale] duration-60 ease-[var(--ui-ease-exit)] motion-reduce:transition-none"
                  enterFromClass="opacity-0 motion-safe:scale-0"
                  leaveToClass="opacity-0 motion-safe:scale-0"
                >
                  {withDirectives(<div class="absolute inset-0 flex items-center justify-center"><StatusFeedback status="error" layout="compact" message={formatError(thumb.error.value)} padded={false} /></div>, [[vShow, thumb.error.value]])}
                </Transition>
              </div>
            )}
            <div class="flex w-full justify-center text-sm text-white select-none">
              <div class={['inline-flex max-w-full min-w-0 items-center whitespace-nowrap', props.compact ? 'px-1.5 py-0.5 text-xs leading-tight' : 'gap-2 rounded-lg bg-[rgb(22_22_25/0.93)] px-2.5 py-1 shadow-sm']} data-app-player-preview-caption="">
                <span class="ui-font-time shrink-0">{time.value}</span>
                {subtitleText.value && <span class="min-w-0 truncate">{subtitleText.value}</span>}
              </div>
            </div>
          </div>
        </div>
      </>
    )
  },
})
