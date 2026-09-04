import type { ShallowRef } from 'vue'
import { nextTick, onBeforeUnmount } from 'vue'

interface SheetGestureOptions {
  dismiss: () => void
  enabled: () => boolean
  open: () => boolean
  panel: ShallowRef<HTMLElement | undefined>
}

/** Private pointer gesture shared by compact Dialogs and bottom Drawers. */
export function useSheetGesture(options: SheetGestureOptions) {
  let pointer: number | undefined
  let origin = 0
  let started = 0
  let frame: number | undefined

  function reset() {
    if (frame !== undefined) {
      cancelAnimationFrame(frame)
      frame = undefined
    }
    pointer = undefined
    options.panel.value?.style.removeProperty('transition')
    options.panel.value?.style.removeProperty('transform')
  }

  function snap(target: HTMLElement) {
    target.style.removeProperty('transition')
    target.getBoundingClientRect()
    frame = requestAnimationFrame(() => {
      frame = undefined

      if (options.panel.value !== target)
        return
      target.style.removeProperty('transform')
    })
  }

  function down(event: PointerEvent, interactive: boolean) {
    if (
      !interactive
      || !options.enabled()
      || !event.isPrimary
      || event.button !== 0
      || !(event.currentTarget instanceof HTMLElement)
      || !options.panel.value
    ) {
      return
    }

    pointer = event.pointerId
    origin = event.clientY
    started = event.timeStamp
    options.panel.value.style.transition = 'none'
    event.currentTarget.setPointerCapture(event.pointerId)
    event.preventDefault()
  }

  function move(event: PointerEvent) {
    if (pointer !== event.pointerId || !options.panel.value)
      return

    options.panel.value.style.transform = `translate3d(0, ${Math.max(0, event.clientY - origin)}px, 0)`
    event.preventDefault()
  }

  function release(event: PointerEvent) {
    if (pointer !== event.pointerId || !options.panel.value)
      return

    const handle = event.currentTarget
    const target = options.panel.value
    const distance = Math.max(0, event.clientY - origin)
    const velocity = distance / Math.max(1, event.timeStamp - started)
    const dismiss = distance > Math.min(96, target.offsetHeight * 0.25)
      || (distance > 24 && velocity > 0.65)

    if (handle instanceof HTMLElement && handle.hasPointerCapture(event.pointerId))
      handle.releasePointerCapture(event.pointerId)
    pointer = undefined

    if (!dismiss) {
      snap(target)
      return
    }

    target.style.removeProperty('transition')
    target.getBoundingClientRect()
    target.style.transform = `translate3d(0, ${target.offsetHeight + 32}px, 0)`
    options.dismiss()
    void nextTick(() => {
      if (options.open())
        snap(target)
    })
  }

  function cancel(event: PointerEvent) {
    if (pointer !== event.pointerId || !options.panel.value)
      return

    if (event.currentTarget instanceof HTMLElement && event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId)
    pointer = undefined
    snap(options.panel.value)
  }

  onBeforeUnmount(reset)

  return { cancel, down, move, release, reset }
}
