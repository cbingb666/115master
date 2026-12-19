import { formatTimeWithTenths } from '@115master/player-features'
import { computed, defineComponent, onUnmounted } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'

type HandleSide = 'start' | 'end'

export default defineComponent({
  name: 'CaptureRangeBar',

  setup() {
    const { capture, progressBar, playerCore, rootProps } = usePlayerContext()

    let activeDrag: {
      side: HandleSide
      pointerId: number
      element: HTMLElement
    } | undefined

    const duration = computed(() => {
      const value = playerCore.value?.duration ?? 0
      return Number.isFinite(value) && value > 0 ? value : 0
    })

    const startPercent = computed(() =>
      duration.value > 0 ? Math.min(100, Math.max(0, (capture.clipRange.value.start / duration.value) * 100)) : 0,
    )
    const endPercent = computed(() =>
      duration.value > 0 ? Math.min(100, Math.max(0, (capture.clipRange.value.end / duration.value) * 100)) : 100,
    )
    const playheadPercent = computed(() => {
      const value = progressBar.displayedProgress.value
      return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0
    })

    function clientXToSeconds(clientX: number): number {
      const wrapper = progressBar.progressBarWrapperRef.value
      if (!wrapper || duration.value <= 0)
        return 0
      const rect = wrapper.getBoundingClientRect()
      if (rect.width <= 0)
        return 0
      const fraction = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
      return fraction * duration.value
    }

    function updateHandleTime(side: HandleSide, rawSeconds: number) {
      if (side === 'start')
        capture.setClipStart(rawSeconds)
      else
        capture.setClipEnd(rawSeconds)
      const clamped = side === 'start' ? capture.clipRange.value.start : capture.clipRange.value.end
      capture.setClipDragState(side, clamped)
      rootProps.onThumbnailPreview?.({ kind: 'observe', time: clamped, observedAt: performance.now() })
    }

    function handleGlobalPointerMove(event: PointerEvent) {
      if (!activeDrag || event.pointerId !== activeDrag.pointerId)
        return
      updateHandleTime(activeDrag.side, clientXToSeconds(event.clientX))
    }

    function finishDrag() {
      if (!activeDrag)
        return
      const { pointerId, element } = activeDrag
      activeDrag = undefined
      if (element.hasPointerCapture?.(pointerId))
        element.releasePointerCapture(pointerId)
      document.removeEventListener('pointermove', handleGlobalPointerMove)
      document.removeEventListener('pointerup', handleGlobalPointerUp)
      document.removeEventListener('pointercancel', handleGlobalPointerUp)
      capture.setClipDragState(null, null)
      rootProps.onThumbnailPreview?.({ kind: 'leave' })
    }

    function handleGlobalPointerUp(event: PointerEvent) {
      if (!activeDrag || event.pointerId !== activeDrag.pointerId)
        return
      finishDrag()
    }

    function handlePointerDown(side: HandleSide, event: PointerEvent) {
      if (!event.isPrimary || event.button !== 0 || duration.value <= 0)
        return
      event.preventDefault()
      event.stopPropagation()

      const element = event.currentTarget as HTMLElement
      element.focus({ preventScroll: true })
      element.setPointerCapture?.(event.pointerId)
      activeDrag = { side, pointerId: event.pointerId, element }
      updateHandleTime(side, side === 'start' ? capture.clipRange.value.start : capture.clipRange.value.end)
      document.addEventListener('pointermove', handleGlobalPointerMove)
      document.addEventListener('pointerup', handleGlobalPointerUp)
      document.addEventListener('pointercancel', handleGlobalPointerUp)
    }

    function handleKeydown(side: HandleSide, event: KeyboardEvent) {
      if (event.altKey || event.ctrlKey || event.metaKey)
        return
      const step = event.shiftKey ? 5 : 0.5
      let delta = 0
      if (event.key === 'ArrowLeft' || event.key === 'ArrowDown')
        delta = -step
      else if (event.key === 'ArrowRight' || event.key === 'ArrowUp')
        delta = step
      else
        return

      event.preventDefault()
      event.stopPropagation()
      if (side === 'start')
        capture.nudgeClipStart(delta)
      else
        capture.nudgeClipEnd(delta)
    }

    onUnmounted(finishDrag)

    function renderHandle(side: HandleSide) {
      const isStart = side === 'start'
      const percent = isStart ? startPercent.value : endPercent.value
      const value = isStart ? capture.clipRange.value.start : capture.clipRange.value.end
      const dragging = capture.clipDraggingHandle.value === side
      const hitAreaClass = percent <= 2
        ? 'before:-left-[3px] before:-right-3'
        : percent >= 98
          ? 'before:-left-3 before:-right-[3px]'
          : 'before:-inset-x-2.5 @max-[48rem]/player:before:-inset-x-3'
      return (
        <div
          role="slider"
          tabindex={0}
          data-app-capture-handle={side}
          data-dragging={dragging ? 'true' : 'false'}
          aria-label={isStart ? '截取起点 A' : '截取终点 B'}
          aria-valuemin={0}
          aria-valuemax={duration.value}
          aria-valuenow={value}
          aria-valuetext={formatTimeWithTenths(value)}
          class={[
            'bg-primary ui-z-raised pointer-events-auto absolute top-1/2 left-[clamp(9px,var(--capture-handle-pos),calc(100%-9px))] flex h-6 w-3 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize items-center justify-center rounded-[5px] border-[1.5px] border-white/95 shadow-[0_2px_10px_rgb(0_0_0/0.55)] transition-transform duration-120 ease-[var(--ui-ease-standard)] select-none hover:scale-108 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white motion-reduce:transition-none',
            'before:absolute before:-inset-y-1.5 before:content-[""]',
            hitAreaClass,
            dragging && 'scale-110',
          ]}
          style={{ '--capture-handle-pos': `${percent}%` }}
          onPointerdown={(event: PointerEvent) => handlePointerDown(side, event)}
          onKeydown={(event: KeyboardEvent) => handleKeydown(side, event)}
        >
          <span
            class="pointer-events-none flex gap-0.5"
            aria-hidden="true"
          >
            <span class="h-2.5 w-[1.5px] rounded-full bg-white/90" />
            <span class="h-2.5 w-[1.5px] rounded-full bg-white/90" />
          </span>
          <span
            class="bg-primary pointer-events-none absolute bottom-[calc(100%+4px)] left-1/2 inline-flex h-[15px] min-w-[18px] -translate-x-1/2 items-center justify-center rounded px-1 text-[10px] leading-none font-bold text-white shadow-sm"
            aria-hidden="true"
          >
            {isStart ? 'A' : 'B'}
          </span>
        </div>
      )
    }

    return () => (
      <div
        data-app-capture-range-bar=""
        class="pointer-events-none absolute inset-0 flex items-center"
      >
        <span
          class="absolute left-0 h-2.5 rounded-l-full bg-black/45"
          style={{ width: `${startPercent.value}%` }}
          aria-hidden="true"
        />
        <span
          class="absolute right-0 h-2.5 rounded-r-full bg-black/45"
          style={{ width: `${Math.max(0, 100 - endPercent.value)}%` }}
          aria-hidden="true"
        />
        <span
          data-app-capture-range-band=""
          class="border-primary absolute h-3 border-y-2"
          style={{
            left: `${startPercent.value}%`,
            width: `${Math.max(0, endPercent.value - startPercent.value)}%`,
            backgroundColor: 'color-mix(in oklab, var(--color-primary) 34%, transparent)',
          }}
          aria-hidden="true"
        />
        <span
          class="pointer-events-none absolute h-4.5 w-0.5 -translate-x-1/2 rounded-full bg-white shadow-[0_0_6px_rgb(0_0_0/0.85)]"
          style={{ left: `${playheadPercent.value}%` }}
          aria-hidden="true"
        />
        {renderHandle('start')}
        {renderHandle('end')}
      </div>
    )
  },
})
