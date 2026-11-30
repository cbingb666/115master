import type { SlotsType, VNodeChild } from 'vue'
import { defineComponent, onScopeDispose, shallowRef, watch } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'

const PAN_THRESHOLD = 8

interface PanGesture {
  phase: 'tracking' | 'dragging'
  pointerId: number
  target: HTMLElement
  x: number
  y: number
}

export default defineComponent({
  name: 'ControlMask',

  props: {
    canPan: Boolean,
  },

  emits: {
    wheel: (_event: WheelEvent) => true,
  },

  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,

  setup(props, { emit, slots }) {
    const {
      controls,
      fullscreen,
      playerCore: player,
      contextMenu,
      zoom,
    } = usePlayerContext()
    const panGesture = shallowRef<PanGesture>()
    let revealControlsPointerId: number | undefined
    let clickSuppression: 'none' | 'double-click' | 'click-and-double-click' = 'none'

    function handlePointerDown(event: PointerEvent) {
      if (!event.isPrimary)
        return

      revealControlsPointerId = undefined
      if (event.button !== 0 || event.target !== event.currentTarget || panGesture.value)
        return

      if (event.pointerType === 'touch' && !controls.visible.value)
        revealControlsPointerId = event.pointerId

      if (clickSuppression === 'click-and-double-click')
        clickSuppression = 'double-click'
      const target = event.currentTarget
      if (!props.canPan || !(target instanceof HTMLElement))
        return

      target.setPointerCapture(event.pointerId)
      panGesture.value = { phase: 'tracking', pointerId: event.pointerId, target, x: event.clientX, y: event.clientY }
    }

    function movePan(event: PointerEvent) {
      let gesture = panGesture.value
      if (gesture?.pointerId !== event.pointerId)
        return

      const x = event.clientX - gesture.x
      const y = event.clientY - gesture.y
      if (gesture.phase === 'tracking') {
        if (Math.hypot(x, y) < PAN_THRESHOLD)
          return
        gesture = { ...gesture, phase: 'dragging' }
        panGesture.value = gesture
      }

      clickSuppression = 'click-and-double-click'
      zoom.pan({ x, y })
      gesture.x = event.clientX
      gesture.y = event.clientY
    }

    function endPan(event: PointerEvent) {
      if (panGesture.value?.pointerId === event.pointerId)
        panGesture.value = undefined
    }

    function finishPan(event: PointerEvent) {
      movePan(event)
      endPan(event)
    }

    function cancelPointer(event: PointerEvent) {
      if (revealControlsPointerId === event.pointerId)
        revealControlsPointerId = undefined
      endPan(event)
    }

    function cancelPan() {
      const gesture = panGesture.value
      if (!gesture)
        return

      const { target, pointerId } = gesture
      revealControlsPointerId = undefined
      panGesture.value = undefined
      clickSuppression = 'click-and-double-click'
      if (target.hasPointerCapture(pointerId))
        target.releasePointerCapture(pointerId)
    }

    watch(() => props.canPan, (canPan) => {
      if (!canPan)
        cancelPan()
    }, { flush: 'sync' })
    onScopeDispose(cancelPan)

    function handleClick(event: MouseEvent) {
      const revealControls = event instanceof PointerEvent
        && event.pointerType === 'touch'
        && event.pointerId === revealControlsPointerId
      if (revealControls)
        revealControlsPointerId = undefined

      if (event.target !== event.currentTarget || clickSuppression === 'click-and-double-click')
        return

      if (event.detail === 1)
        clickSuppression = 'none'
      if (revealControls) {
        controls.wake()
        return
      }
      player.value?.togglePlay()
    }

    function handleDoubleClick(event: MouseEvent) {
      if (event.target === event.currentTarget && clickSuppression === 'none')
        fullscreen.toggleFullscreen()
    }

    return () => (
      <div
        class={[
          'relative flex-1',
          props.canPan && 'touch-none select-none',
          panGesture.value?.phase === 'dragging' ? 'cursor-grabbing' : props.canPan && controls.visible.value && 'cursor-grab',
        ]}
        data-app-player-play-area=""
        onWheel={event => emit('wheel', event)}
        onPointerdown={handlePointerDown}
        onPointermove={movePan}
        onPointerup={finishPan}
        onPointercancel={cancelPointer}
        onLostpointercapture={endPan}
        onClick={handleClick}
        onDblclick={handleDoubleClick}
        onContextmenu={(event) => {
          event.preventDefault()
          contextMenu.handleContextMenu(event)
        }}
      >
        {slots.default?.()}
      </div>
    )
  },
})
