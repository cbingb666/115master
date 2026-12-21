import { computed, shallowRef, watch } from 'vue'
import { usePlayerContext } from '../usePlayerProvide'

function clampProgress(value: number) {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0
}

export function usePipProgress(wake: () => void) {
  const { playerCore, logger, source, progressBar } = usePlayerContext()
  const drag = shallowRef<{ pointerId: number, progress: number } | null>(null)
  const dragging = computed(() => drag.value !== null)
  const duration = computed(() => {
    const seconds = playerCore.value?.duration ?? 0
    return Number.isFinite(seconds) && seconds > 0 ? seconds : 0
  })
  const canSeek = computed(() => {
    const core = playerCore.value
    return !!core && (core.canplay || core.manualStart === 'ready') && duration.value > 0
  })
  const currentTime = computed(() => progressBar?.pendingSeekTime.value ?? playerCore.value?.currentTime ?? 0)
  const fraction = computed(() => drag.value?.progress ?? clampProgress(currentTime.value / duration.value))
  const elapsed = computed(() => drag.value ? drag.value.progress * duration.value : currentTime.value)

  function progressAt(slider: Element, clientX: number) {
    const box = slider.getBoundingClientRect()
    return box.width > 0 ? clampProgress((clientX - box.left) / box.width) : fraction.value
  }

  function seek(seconds: number) {
    if (!canSeek.value)
      return
    const target = Math.min(duration.value, Math.max(0, seconds))
    if (progressBar?.retargetPendingSeek(target))
      return
    void playerCore.value?.seek(target).catch(error => logger.error('画中画跳转失败', error))
  }

  function handlePointerDown(event: PointerEvent) {
    const slider = event.currentTarget as HTMLElement
    if (!canSeek.value || drag.value || event.button !== 0)
      return
    slider.setPointerCapture(event.pointerId)
    drag.value = { pointerId: event.pointerId, progress: progressAt(slider, event.clientX) }
  }

  function handlePointerMove(event: PointerEvent) {
    if (drag.value?.pointerId === event.pointerId)
      drag.value = { pointerId: event.pointerId, progress: progressAt(event.currentTarget as HTMLElement, event.clientX) }
  }

  function handlePointerUp(event: PointerEvent) {
    if (drag.value?.pointerId !== event.pointerId)
      return
    const target = progressAt(event.currentTarget as HTMLElement, event.clientX) * duration.value
    seek(target)
    drag.value = null
    wake()
  }

  function cancelDrag(event: PointerEvent) {
    if (drag.value?.pointerId === event.pointerId)
      drag.value = null
  }

  function handleKey(event: KeyboardEvent) {
    const targets: Record<string, number> = {
      ArrowLeft: currentTime.value - 5,
      ArrowDown: currentTime.value - 5,
      ArrowRight: currentTime.value + 5,
      ArrowUp: currentTime.value + 5,
      Home: 0,
      End: duration.value,
    }
    if (!Object.prototype.hasOwnProperty.call(targets, event.key))
      return
    event.preventDefault()
    event.stopPropagation()
    seek(targets[event.key])
  }

  watch(dragging, (active, _, onCleanup) => {
    if (!active)
      return
    source.scrubbing.value = true
    onCleanup(() => {
      source.scrubbing.value = false
    })
  }, { flush: 'sync' })

  watch(playerCore, () => {
    drag.value = null
  }, { flush: 'sync' })

  return {
    dragging,
    duration,
    canSeek,
    fraction,
    elapsed,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    cancelDrag,
    handleKey,
  }
}
