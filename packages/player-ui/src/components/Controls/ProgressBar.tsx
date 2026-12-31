import type { usePipProgress } from '../../hooks/pictureInPicture/usePipProgress'
import { format } from '@115master/utils'
import { computed, defineComponent, ref, watch } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import Thumbnail from '../Thumbnail/index'
import CaptureRangeBar from './CaptureRangeBar'
import { ProgressTrack } from './ProgressTrack'
import ThumbnailDebugRuler from './ThumbnailDebugRuler'
import { TimelineSlider } from './TimelineSlider'

export function PipProgressBar({ timeline }: { timeline: ReturnType<typeof usePipProgress> }) {
  const { seekFeedback } = usePlayerContext()
  const enabled = timeline.canSeek.value
  return (
    <div
      class={['rounded-field relative flex h-5 touch-none items-center outline-offset-2 focus-visible:outline-2 focus-visible:outline-white', enabled && 'cursor-pointer']}
      data-app-player-progress-track=""
      role="slider"
      tabindex={enabled ? 0 : -1}
      aria-label="播放进度"
      aria-disabled={!enabled}
      aria-valuemin={0}
      aria-valuemax={timeline.duration.value}
      aria-valuenow={Math.round(timeline.fraction.value * timeline.duration.value)}
      aria-valuetext={format.durationFromSeconds(timeline.elapsed.value)}
      onPointerdown={timeline.handlePointerDown}
      onPointermove={timeline.handlePointerMove}
      onPointerup={timeline.handlePointerUp}
      onPointercancel={timeline.cancelDrag}
      onLostpointercapture={timeline.cancelDrag}
      onKeydown={timeline.handleKey}
    >
      <ProgressTrack layout="pip" fraction={timeline.fraction.value} pending={timeline.dragging.value || Boolean(seekFeedback?.message.value)} />
    </div>
  )
}

/** A-B 选区模式仅需避让进度条上方 11px 的 A/B 手柄微徽章。 */
const CLIP_HANDLE_BADGE_CLEARANCE = 12

export default defineComponent({
  name: 'ProgressBar',
  props: {
    immersive: Boolean,
  },

  setup(props) {
    const { progressBar, playerCore, rootProps, logger, capture, controls, seekFeedback } = usePlayerContext()

    /** 缩略图组件引用 */
    const thumbnailRef = ref<{ getCurrentFrameTime?: () => number | null } | null>(null)

    const canSeek = computed(() => {
      const core = playerCore.value
      return !!core && (core.canplay || core.manualStart === 'ready')
        && Number.isFinite(core.duration) && core.duration > 0
    })

    /** 从 hook 中解构所有需要的状态和方法 */
    const {
      progressBarWidth,
      displayedProgress,
      isDragging,
      isHovering,
      isPositionPending,
      dragProgress,
      previewTime,
      previewProgress,
      isPreviewVisible,
      setThumbnailRef,
    } = progressBar

    const fraction = computed(() => Number.isFinite(displayedProgress.value) ? Math.min(1, Math.max(0, displayedProgress.value / 100)) : 0)
    const suppressTrackTransition = computed(() =>
      isPositionPending.value
      || controls?.visible.value === false
      || Boolean(seekFeedback?.message.value)
      || Boolean(capture?.isRecordingGif.value),
    )
    const clipActive = computed(() => !props.immersive && Boolean(capture?.clipModeActive.value) && canSeek.value)
    const clipBottomClearance = computed(() => (clipActive.value ? CLIP_HANDLE_BADGE_CLEARANCE : 0))
    const isDraggingClipHandle = computed(() => clipActive.value && capture?.clipDraggingHandle.value !== null && capture?.clipDragTime.value !== null)
    const clipHandlePosition = computed(() => {
      const duration = playerCore.value?.duration ?? 0
      const dragTime = capture?.clipDragTime.value ?? null
      if (!isDraggingClipHandle.value || dragTime === null || duration <= 0)
        return 0
      return Math.min(100, Math.max(0, (dragTime / duration) * 100))
    })

    function seek(seconds: number) {
      void playerCore.value?.seek(seconds).catch(error => logger.warn('进度条跳转失败', error))
    }

    /** 将 thumbnailRef 传递给 hook */
    watch(thumbnailRef, (newRef) => {
      if (!props.immersive)
        setThumbnailRef(newRef)
    }, { immediate: true })

    return () => (
      <div
        class={props.immersive
          ? 'ui-z-elevated pointer-events-none absolute inset-x-0 bottom-0 hidden data-[canplay=true]:block'
          : 'relative'}
        aria-hidden={props.immersive || undefined}
        inert={(!props.immersive && !canSeek.value) || undefined}
        data-dragging={isDragging.value}
        data-canplay={playerCore.value?.canplay ?? false}
      >
        {props.immersive
          ? (
              <div class="relative flex h-1 items-center" data-app-player-progress-track="">
                <ProgressTrack layout="immersive" fraction={fraction.value} pending={true} />
              </div>
            )
          : (
              <TimelineSlider
                class="group/timeline relative h-10 outline-none"
                data-hovering={isHovering.value}
                progressBar={progressBar}
                label="播放进度"
                enabled={canSeek.value}
                seekSeconds={rootProps.seekSeconds}
                onSeek={seek}
              >
                <ProgressTrack
                  layout="main"
                  expanded={clipActive.value}
                  fraction={fraction.value}
                  pending={suppressTrackTransition.value}
                  preview={{ visible: isPreviewVisible.value && !isDragging.value && !isDraggingClipHandle.value, fraction: previewProgress.value / 100 }}
                />
                <span
                  aria-hidden="true"
                  data-app-player-progress-thumb=""
                  class={[
                    'pointer-events-none absolute top-1/2 size-2 -translate-1/2 rounded-full bg-white opacity-0 shadow-[0_0_0_1px_rgb(0_0_0_/0.45)] group-focus-visible/timeline:opacity-100 group-focus-visible/timeline:outline-2 group-focus-visible/timeline:outline-offset-2 group-focus-visible/timeline:outline-white forced-colors:bg-[Highlight] forced-colors:outline-[Highlight]',
                    !suppressTrackTransition.value && 'transition-[left] duration-100 ease-[var(--ui-ease-settle)] motion-reduce:transition-none',
                    isHovering.value && (!seekFeedback?.message.value || isPreviewVisible.value || isDragging.value) && 'opacity-100',
                    isDragging.value && 'scale-150',
                  ]}
                  style={{ left: `${fraction.value * 100}%` }}
                />
                {clipActive.value && <CaptureRangeBar />}
              </TimelineSlider>
            )}
        {!props.immersive && rootProps.thumbnailDebug && <ThumbnailDebugRuler snapshot={rootProps.thumbnailDebug} timelineDuration={playerCore.value?.duration} />}
        {/* 缩略图预览 */}
        {!props.immersive && (
          <Thumbnail
            ref={thumbnailRef}
            visible={isDraggingClipHandle.value || isPreviewVisible.value || isDragging.value}
            position={isDraggingClipHandle.value ? clipHandlePosition.value : (isDragging.value ? dragProgress.value : previewProgress.value)}
            time={isDraggingClipHandle.value && capture?.clipDragTime.value != null ? capture.clipDragTime.value : previewTime.value}
            progressBarWidth={progressBarWidth.value}
            preciseTime={isDraggingClipHandle.value}
            bottomClearance={clipBottomClearance.value}
          />
        )}
      </div>
    )
  },
})
