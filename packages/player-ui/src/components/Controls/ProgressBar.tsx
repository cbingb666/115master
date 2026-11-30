import type { usePipProgress } from '../../hooks/pictureInPicture/usePipProgress'
import { format } from '@115master/utils'
import { computed, defineComponent, ref, watch } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import Thumbnail from '../Thumbnail/index'
import ThumbnailDebugRuler from './ThumbnailDebugRuler'

function ProgressTrack(props: {
  layout: 'main' | 'immersive' | 'pip'
  fraction: number
  pending: boolean
  preview?: { visible: boolean, fraction: number }
}) {
  const geometry = {
    main: 'h-2 rounded-full',
    immersive: 'h-1 rounded-none',
    pip: 'h-(--x-player-pip-progress-size) rounded-full',
  }
  return (
    <div class={['relative w-full overflow-hidden bg-[rgb(40_40_46_/0.65)] shadow-[0_1px_3px_rgb(0_0_0_/0.24)] backdrop-blur-md', geometry[props.layout]]}>
      <div
        data-app-player-progress-value=""
        class={['absolute h-full w-full origin-left bg-white transition-transform duration-100 ease-[var(--ui-ease-settle)] motion-reduce:transition-none', props.pending && 'transition-none']}
        style={{ transform: `scaleX(${props.fraction})` }}
      />
      {props.preview && (
        <div
          v-show={props.preview.visible}
          class="pointer-events-none absolute h-full w-full origin-left bg-white/25"
          style={{ transform: `scaleX(${props.preview.fraction})` }}
        />
      )}
    </div>
  )
}

export function PipProgressBar({ timeline }: { timeline: ReturnType<typeof usePipProgress> }) {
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
      <ProgressTrack layout="pip" fraction={timeline.fraction.value} pending={timeline.dragging.value} />
    </div>
  )
}

export default defineComponent({
  name: 'ProgressBar',
  props: {
    immersive: Boolean,
  },

  setup(props) {
    const { progressBar, playerCore, rootProps, logger } = usePlayerContext()

    /** 缩略图组件引用 */
    const thumbnailRef = ref<{ getCurrentFrameTime?: () => number | null } | null>(null)

    /** 是否可以播放 */
    const canplay = computed(() => {
      return playerCore.value?.canplay ?? false
    })

    /** 从 hook 中解构所有需要的状态和方法 */
    const {
      progressBarWrapperRef,
      progressBarWidth,
      progressValue,
      isDragging,
      isSeeking,
      dragProgress,
      previewTime,
      previewProgress,
      isPreviewVisible,
      duration,
      handleBarWrapperPointerDown,
      handleBarWrapperPointerEnter,
      handleBarWrapperPointerMove,
      handleBarWrapperPointerLeave,
      setThumbnailRef,
    } = progressBar

    const isPositionPending = computed(() => isDragging.value || isSeeking.value)
    const displayedProgress = computed(() => isPositionPending.value ? dragProgress.value : progressValue.value)
    const seekDuration = computed(() => Number.isFinite(duration.value) && duration.value > 0 ? duration.value : 0)
    const canSeek = computed(() => canplay.value && seekDuration.value > 0)
    const elapsed = computed(() => {
      const fraction = displayedProgress.value / 100
      return Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) * seekDuration.value : 0
    })

    function handleKey(event: KeyboardEvent) {
      const core = playerCore.value
      if (!core || !canSeek.value || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
        return

      const step = Math.max(1, Math.min(300, rootProps.seekSeconds))
      let target: number
      switch (event.key) {
        case 'ArrowLeft':
        case 'ArrowDown':
          target = elapsed.value - step
          break
        case 'ArrowRight':
        case 'ArrowUp':
          target = elapsed.value + step
          break
        case 'Home':
          target = 0
          break
        case 'End':
          target = seekDuration.value
          break
        default:
          return
      }

      event.preventDefault()
      event.stopPropagation()
      if (!isDragging.value)
        void core.seek(Math.max(0, Math.min(seekDuration.value, target))).catch(error => logger.warn('进度条跳转失败', error))
    }

    /** 将 thumbnailRef 传递给 hook */
    watch(thumbnailRef, (newRef) => {
      if (!props.immersive)
        setThumbnailRef(newRef)
    }, { immediate: true })

    return () => (
      <div
        class={['hidden data-[canplay=true]:block', props.immersive ? 'ui-z-elevated pointer-events-none absolute inset-x-0 bottom-0' : 'relative']}
        aria-hidden={props.immersive || undefined}
        data-dragging={isDragging.value}
        data-canplay={canplay.value}
      >
        {/* 进度条外容器 */}
        <div
          ref={props.immersive ? undefined : progressBarWrapperRef}
          data-app-player-progress-track=""
          class={['relative flex items-center', props.immersive ? 'h-1' : 'rounded-field h-10 touch-none cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white']}
          {...(!props.immersive && {
            'role': 'slider',
            'tabindex': canSeek.value ? 0 : -1,
            'aria-label': '播放进度',
            'aria-disabled': !canSeek.value,
            'aria-valuemin': 0,
            'aria-valuemax': seekDuration.value,
            'aria-valuenow': elapsed.value,
            'aria-valuetext': format.durationFromSeconds(elapsed.value),
            'onKeydown': handleKey,
            'onPointerdown': canSeek.value ? handleBarWrapperPointerDown : undefined,
            'onPointerenter': handleBarWrapperPointerEnter,
            'onPointermove': handleBarWrapperPointerMove,
            'onPointerleave': handleBarWrapperPointerLeave,
          })}
        >
          <ProgressTrack
            layout={props.immersive ? 'immersive' : 'main'}
            fraction={displayedProgress.value / 100}
            pending={isPositionPending.value}
            preview={props.immersive ? undefined : { visible: isPreviewVisible.value && !isDragging.value, fraction: previewProgress.value / 100 }}
          />
        </div>
        {!props.immersive && rootProps.thumbnailDebug && <ThumbnailDebugRuler snapshot={rootProps.thumbnailDebug} timelineDuration={playerCore.value?.duration} />}
        {/* 缩略图预览 */}
        {!props.immersive && (
          <Thumbnail
            ref={thumbnailRef}
            visible={isPreviewVisible.value || isDragging.value}
            position={isDragging.value ? dragProgress.value : previewProgress.value}
            time={previewTime.value}
            progressBarWidth={progressBarWidth.value}
          />
        )}
      </div>
    )
  },
})
