import type { Ref } from 'vue'
import { useEventListener } from '@vueuse/core'
import { computed, onScopeDispose, readonly, shallowRef, watch } from 'vue'

export type MovieInfoOverlayPhase
  = | { readonly kind: 'closed' }
    | { readonly kind: 'lifting', readonly progress: number }
    | { readonly kind: 'open', readonly arrivalLocked: boolean }

interface MovieInfoOverlayOptions {
  enabled: Ref<boolean>
  stageRef: Ref<HTMLElement | null>
  scrollRef: Ref<HTMLElement | null>
  canInterceptWheel?: () => boolean
}

const wheelExempt = '[data-ui-drawer-state="open"], [data-ui-popup], [data-ui-popup-positioner], [role="menu"]'
const blockingDialog = 'dialog[open]:not([data-ui-drawer-modal="false"])'
const travelPx = 240
const arrivalDelayMs = 180
const snapDelayMs = 220
const snapThreshold = 0.34

function hasIndependentScrollableAncestor(
  target: Element,
  stage: HTMLElement | null,
  overlayScroll: HTMLElement | null,
): boolean {
  for (let element: Element | null = target; element && element !== stage; element = element.parentElement) {
    if (element === overlayScroll)
      return false
    if (element instanceof HTMLElement && element.scrollHeight > element.clientHeight) {
      const { overflowY } = getComputedStyle(element)
      if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay')
        return true
    }
  }
  return false
}

export function useMovieInfoOverlay({ enabled, stageRef, scrollRef, canInterceptWheel }: MovieInfoOverlayOptions) {
  const phase = shallowRef<MovieInfoOverlayPhase>({ kind: 'closed' })
  const progress = computed(() => {
    const current = phase.value
    if (current.kind === 'lifting')
      return current.progress
    return current.kind === 'open' ? 1 : 0
  })
  const isVisible = computed(() => progress.value > 0)
  const isOpen = computed(() => phase.value.kind === 'open')
  const isInteractive = computed(() => progress.value > 0.08)
  const isAnimating = computed(() => phase.value.kind !== 'lifting')
  let gestureTimer: ReturnType<typeof setTimeout> | undefined

  function canOpen() {
    return enabled.value && !document.fullscreenElement && !document.querySelector(blockingDialog) && canInterceptWheel?.() !== false
  }

  function reset() {
    clearTimeout(gestureTimer)
    phase.value = { kind: 'closed' }
    if (scrollRef.value)
      scrollRef.value.scrollTop = 0
  }

  function open() {
    if (!isOpen.value && canOpen()) {
      clearTimeout(gestureTimer)
      phase.value = { kind: 'open', arrivalLocked: false }
    }
  }

  function unlockAfterWheelSilence() {
    clearTimeout(gestureTimer)
    gestureTimer = setTimeout(() => {
      phase.value = { kind: 'open', arrivalLocked: false }
    }, arrivalDelayMs)
  }

  function lift(nextProgress: number) {
    const value = Math.max(0, Math.min(nextProgress, 1))
    if (value === 1) {
      phase.value = { kind: 'open', arrivalLocked: true }
      unlockAfterWheelSilence()
      return
    }

    phase.value = { kind: 'lifting', progress: value }
    clearTimeout(gestureTimer)
    gestureTimer = setTimeout(() => {
      if (value >= snapThreshold && canOpen())
        phase.value = { kind: 'open', arrivalLocked: false }
      else
        reset()
    }, snapDelayMs)
  }

  function handleWheel(event: WheelEvent) {
    const { target } = event
    const stage = stageRef.value
    const scroll = scrollRef.value
    if (event.defaultPrevented || event.ctrlKey || !(target instanceof Element) || target.closest(wheelExempt)
      || !canOpen() || hasIndependentScrollableAncestor(target, stage, scroll)) {
      return
    }

    const unit = event.deltaMode
    const delta = event.deltaY * (unit === 1 ? 16 : unit === 2 ? (scroll?.clientHeight || stage?.clientHeight || 1) : 1)
    if (!delta)
      return

    const current = phase.value
    if (current.kind !== 'open') {
      if (current.kind === 'lifting' || delta > 0) {
        event.preventDefault()
        lift(progress.value + delta / travelPx)
      }
      return
    }

    if (current.arrivalLocked && delta > 0) {
      event.preventDefault()
      unlockAfterWheelSilence()
    }
    else if (delta < 0 && scroll && scroll.scrollTop <= 0) {
      event.preventDefault()
      lift(1 + delta / travelPx)
    }
    else if (delta > 0 && scroll && !scroll.contains(target)) {
      event.preventDefault()
      scroll.scrollTop += delta
    }
  }

  useEventListener(stageRef, 'wheel', handleWheel, { passive: false })
  useEventListener(window, 'keydown', (event) => {
    if (event.key === 'Escape' && !event.defaultPrevented && isOpen.value && !document.querySelector(blockingDialog)) {
      event.preventDefault()
      reset()
    }
  })
  useEventListener(document, 'fullscreenchange', reset)
  watch(enabled, (value) => {
    if (!value)
      reset()
  }, { flush: 'sync' })
  onScopeDispose(() => clearTimeout(gestureTimer))

  return { phase: readonly(phase), progress, isVisible, isOpen, isInteractive, isAnimating, open, reset }
}
