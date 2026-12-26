import type { useProgressBar } from '@115master/player-features'
import type { PropType } from 'vue'
import { format } from '@115master/utils'
import { computed, defineComponent } from 'vue'

export const TimelineSlider = defineComponent({
  name: 'TimelineSlider',
  props: {
    progressBar: { type: Object as PropType<ReturnType<typeof useProgressBar>>, required: true },
    label: { type: String, required: true },
    seekSeconds: { type: Number, required: true },
    onSeek: { type: Function as PropType<(seconds: number) => void>, required: true },
    valueText: Function as PropType<(elapsed: number, duration: number) => string>,
    enabled: Boolean,
    capturePointer: Boolean,
  },
  setup(props, { slots }) {
    const { progressBar } = props
    const duration = computed(() => Number.isFinite(progressBar.duration.value) && progressBar.duration.value > 0 ? progressBar.duration.value : 0)
    const canSeek = computed(() => props.enabled && duration.value > 0)
    const elapsed = computed(() => {
      const fraction = progressBar.displayedProgress.value / 100
      return Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) * duration.value : 0
    })

    function handleKey(event: KeyboardEvent) {
      if (!canSeek.value || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
        return

      const step = Math.max(1, Math.min(300, props.seekSeconds))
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
          target = duration.value
          break
        default:
          return
      }

      event.preventDefault()
      event.stopPropagation()
      if (!progressBar.isDragging.value)
        props.onSeek(Math.max(0, Math.min(duration.value, target)))
    }

    function handlePointerDown(event: PointerEvent) {
      if (!canSeek.value || !event.isPrimary || event.button !== 0 || progressBar.isDragging.value)
        return
      event.preventDefault()
      const slider = event.currentTarget as HTMLElement
      if (props.capturePointer) {
        slider.focus({ preventScroll: true })
        slider.setPointerCapture?.(event.pointerId)
      }
      else {
        slider.blur()
      }
      progressBar.handleBarWrapperPointerDown(event)
    }

    function handlePointerEnter(event: PointerEvent) {
      if (!event.buttons || progressBar.isDragging.value)
        progressBar.handleBarWrapperPointerEnter(event)
    }

    function handlePointerMove(event: PointerEvent) {
      if (!event.buttons && !progressBar.isHovering.value)
        handlePointerEnter(event)
      else
        progressBar.handleBarWrapperPointerMove(event)
    }

    return () => (
      <div
        ref={progressBar.progressBarWrapperRef}
        data-app-player-progress-track=""
        class="flex touch-none cursor-pointer items-center"
        role="slider"
        tabindex={canSeek.value ? 0 : -1}
        aria-label={props.label}
        aria-disabled={!canSeek.value}
        aria-valuemin={0}
        aria-valuemax={duration.value}
        aria-valuenow={elapsed.value}
        aria-valuetext={props.valueText?.(elapsed.value, duration.value) ?? format.durationFromSeconds(elapsed.value)}
        onKeydown={handleKey}
        onPointerdown={handlePointerDown}
        onPointerenter={handlePointerEnter}
        onPointermove={handlePointerMove}
        onPointerleave={progressBar.handleBarWrapperPointerLeave}
        onLostpointercapture={props.capturePointer ? progressBar.cancelDrag : undefined}
      >
        {slots.default?.()}
      </div>
    )
  },
})
