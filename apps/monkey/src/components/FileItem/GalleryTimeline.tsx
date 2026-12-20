import type { PropType } from 'vue'
import { format } from '@115master/utils'
import { defineComponent, shallowRef } from 'vue'

export default defineComponent({
  name: 'GalleryTimeline',
  props: {
    duration: { type: Number, required: true },
    elapsed: { type: Number, required: true },
    filename: { type: String, required: true },
    onSeek: { type: Function as PropType<(seconds: number) => void>, required: true },
  },
  setup(props) {
    let start: { id: number, x: number, y: number } | undefined
    const target = shallowRef<number>()

    function clamp(value: number) {
      return Math.max(0, Math.min(props.duration, value))
    }

    function cancel() {
      start = undefined
      target.value = undefined
    }

    function move(event: PointerEvent) {
      if (!start || start.id !== event.pointerId)
        return
      const dx = Math.abs(event.clientX - start.x)
      const dy = Math.abs(event.clientY - start.y)
      if (target.value === undefined) {
        if (dy >= 4 && dy > dx)
          return cancel()
        if (dx < 4)
          return
      }
      const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
      if (rect.width)
        target.value = clamp((event.clientX - rect.left) * props.duration / rect.width)
    }

    function keydown(event: KeyboardEvent) {
      const values: Record<string, number> = {
        Home: 0,
        End: props.duration,
        ArrowLeft: props.elapsed - 5,
        ArrowRight: props.elapsed + 5,
        ArrowDown: props.elapsed - 5,
        ArrowUp: props.elapsed + 5,
      }
      const seconds = values[event.key]
      if (seconds === undefined)
        return
      event.stopPropagation()
      event.preventDefault()
      props.onSeek(clamp(seconds))
    }

    return () => {
      const seconds = target.value ?? props.elapsed
      const time = format.durationFromSeconds(seconds)
      return (
        <span
          data-video-preview-timeline=""
          data-gallery-control="timeline"
          role="slider"
          tabindex={0}
          aria-label={`快览进度：${props.filename}`}
          aria-valuemin={0}
          aria-valuemax={props.duration}
          aria-valuenow={seconds}
          aria-valuetext={`${time} / ${format.durationFromSeconds(props.duration)}`}
          class="pointer-events-auto absolute inset-x-1 bottom-0 flex h-4 cursor-pointer touch-pan-y items-center"
          onKeydown={keydown}
          onPointerdown={(event) => {
            if (!event.isPrimary && event.pointerType === 'touch')
              return cancel()
            if (!event.isPrimary || event.button !== 0)
              return
            start = { id: event.pointerId, x: event.clientX, y: event.clientY }
            ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
          }}
          onPointermove={move}
          onTouchmove={(event) => {
            if (event.touches.length > 1)
              return cancel()
            // 仅拦截已确认的横拖，避免浏览器用下一次点按停止惯性滚动。
            if (target.value !== undefined && event.cancelable)
              event.preventDefault()
          }}
          onPointercancel={cancel}
          onLostpointercapture={cancel}
          onPointerup={(event) => {
            if (event.pointerId !== start?.id)
              return
            move(event)
            if (target.value !== undefined)
              props.onSeek(target.value)
            cancel()
          }}
        >
          <span class="pointer-events-none h-1 w-full overflow-hidden rounded-full bg-white/40">
            <span class="block h-full bg-white" style={{ width: `${seconds / props.duration * 100}%` }} />
          </span>
          <span class="pointer-events-none absolute right-0 bottom-full rounded-sm bg-black/60 px-1 text-xs text-white tabular-nums">
            {target.value === undefined ? format.durationFromSeconds(Math.ceil(props.duration - seconds)) : time}
          </span>
        </span>
      )
    }
  },
})
