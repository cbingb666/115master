import type { Ref } from 'vue'
import { useReducedMotion } from '@115master/ui'
import { useEventListener } from '@vueuse/core'
import { computed, onScopeDispose, readonly, shallowRef, watch } from 'vue'

export type MovieInfoOverlayPhase
  = | { readonly kind: 'closed' }
    | { readonly kind: 'lifting', readonly progress: number }
    | { readonly kind: 'open' }

interface MovieInfoOverlayOptions {
  enabled: Ref<boolean>
  stageRef: Ref<HTMLElement | null>
  scrollRef: Ref<HTMLElement | null>
  canInterceptWheel?: () => boolean
}

const wheelExempt = '[data-ui-drawer-state="open"], [data-ui-popup], [data-ui-popup-positioner], [role="menu"]'
const blockingDialog = 'dialog[open]:not([data-ui-drawer-modal="false"])'
const travelPx = 220
const snapDelayMs = 80
const arrivalLockMs = 110
const arrivalUnlockVisual = 0.94
const openCommitProgress = 0.30
const openCommitProjected = 0.48
const closeCommitProgress = 0.70
const closeCommitProjected = 0.52
const projectionTimeS = 0.14
const maxGestureVelocity = 10
const velocityEmaAlpha = 0.45
const velocityResetGapMs = 120
const minVelocityDtS = 0.008
const liftSpring = { stiffness: 680, damping: 52 } as const
const settleSpring = { stiffness: 460, damping: 43 } as const
const maxFrameDtS = 0.1
const maxSubStepDtS = 1 / 120
const settlePosEpsilon = 0.001
const settleVelEpsilon = 0.005
const innerScrollWindowMs = 90
const topBoundaryCushionPx = 60
const scrimExpandMaxPx = 180
const scrimExpandMinPx = 120
const scrimExpandViewportRatio = 0.2

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function computeScrollCover(element: HTMLElement | null): number {
  if (!element || element.scrollTop <= 0)
    return 0
  const expandDistance = Math.min(
    scrimExpandMaxPx,
    Math.max(scrimExpandMinPx, element.clientHeight * scrimExpandViewportRatio),
  )
  const progress = clamp(element.scrollTop / expandDistance, 0, 1)
  return 1 - (1 - progress) * (1 - progress)
}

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
  const reducedMotion = useReducedMotion()
  const phase = shallowRef<MovieInfoOverlayPhase>({ kind: 'closed' })
  const visualProgress = shallowRef(0)
  const scrollCover = shallowRef(0)
  const progress = computed(() => {
    const current = phase.value
    if (current.kind === 'lifting')
      return current.progress
    return current.kind === 'open' ? 1 : 0
  })
  const isEngaged = computed(() => phase.value.kind !== 'closed')
  const isVisible = computed(() => phase.value.kind !== 'closed' || visualProgress.value > settlePosEpsilon)
  const isOpen = computed(() => phase.value.kind === 'open')
  const isInteractive = computed(() => phase.value.kind === 'open' || (phase.value.kind === 'lifting' && phase.value.progress > 0.08))

  let snapTimer: ReturnType<typeof setTimeout> | undefined
  let rafId: number | undefined
  let lastFrameTime = 0
  let springPos = 0
  let springVel = 0
  let pendingScrollReset = false
  let gestureOrigin: 'closed' | 'open' = 'closed'
  let gestureVelocity = 0
  let lastWheelTime = 0
  let arrivalLockUntil = 0
  let lastInnerScrollTime = 0
  let topBoundaryCushion = 0

  function canOpen() {
    return enabled.value && !document.fullscreenElement && !document.querySelector(blockingDialog) && canInterceptWheel?.() !== false
  }

  function stopSpring() {
    if (rafId !== undefined) {
      cancelAnimationFrame(rafId)
      rafId = undefined
    }
  }

  function clearSnapTimer() {
    clearTimeout(snapTimer)
    snapTimer = undefined
  }

  function syncVisualProgress(value: number) {
    springPos = value
    visualProgress.value = value
  }

  function syncScrollCover() {
    scrollCover.value = computeScrollCover(scrollRef.value)
  }

  function finishSettle(target: number) {
    stopSpring()
    springVel = 0
    syncVisualProgress(target)
    if (target === 0 && pendingScrollReset) {
      pendingScrollReset = false
      if (scrollRef.value)
        scrollRef.value.scrollTop = 0
      syncScrollCover()
    }
  }

  function stepSpring() {
    rafId = undefined
    const target = progress.value
    if (reducedMotion.value) {
      finishSettle(target)
      return
    }

    const now = performance.now()
    const rawDt = lastFrameTime > 0 ? (now - lastFrameTime) / 1000 : 1 / 60
    lastFrameTime = now
    const clampedDt = clamp(rawDt, 0, maxFrameDtS)
    const { stiffness, damping } = phase.value.kind === 'lifting' ? liftSpring : settleSpring

    if (clampedDt > 0) {
      const steps = Math.max(1, Math.ceil(clampedDt / maxSubStepDtS))
      const stepDt = clampedDt / steps
      for (let i = 0; i < steps; i++) {
        const force = stiffness * (target - springPos) - damping * springVel
        springVel += force * stepDt
        springPos += springVel * stepDt
        if (springPos < 0) {
          springPos = 0
          if (springVel < 0)
            springVel = 0
        }
        else if (springPos > 1) {
          springPos = 1
          if (springVel > 0)
            springVel = 0
        }
      }
    }

    if (Math.abs(target - springPos) < settlePosEpsilon && Math.abs(springVel) < settleVelEpsilon) {
      finishSettle(target)
      return
    }

    visualProgress.value = springPos
    rafId = requestAnimationFrame(stepSpring)
  }

  function ensureSpringRunning() {
    const target = progress.value
    if (reducedMotion.value) {
      finishSettle(target)
      return
    }
    if (Math.abs(target - springPos) < settlePosEpsilon && Math.abs(springVel) < settleVelEpsilon) {
      finishSettle(target)
      return
    }
    if (rafId === undefined) {
      lastFrameTime = performance.now()
      rafId = requestAnimationFrame(stepSpring)
    }
  }

  function commitOpen(injectedVelocity = 0) {
    if (!canOpen())
      return
    clearSnapTimer()
    pendingScrollReset = false
    arrivalLockUntil = 0
    gestureOrigin = 'open'
    gestureVelocity = 0
    lastWheelTime = 0
    phase.value = { kind: 'open' }
    if (injectedVelocity > 0)
      springVel = Math.max(springVel, injectedVelocity)
    ensureSpringRunning()
  }

  function commitClose(injectedVelocity = 0) {
    clearSnapTimer()
    arrivalLockUntil = 0
    gestureOrigin = 'closed'
    gestureVelocity = 0
    lastWheelTime = 0
    lastInnerScrollTime = 0
    topBoundaryCushion = 0
    pendingScrollReset = true
    phase.value = { kind: 'closed' }
    if (injectedVelocity < 0)
      springVel = Math.min(springVel, injectedVelocity)
    if (reducedMotion.value || springPos <= settlePosEpsilon) {
      finishSettle(0)
      return
    }
    ensureSpringRunning()
  }

  function open() {
    if (!isOpen.value)
      commitOpen()
  }

  function close() {
    if (phase.value.kind !== 'closed' || springPos > settlePosEpsilon)
      commitClose()
  }

  function reset() {
    clearSnapTimer()
    stopSpring()
    springVel = 0
    pendingScrollReset = false
    gestureOrigin = 'closed'
    gestureVelocity = 0
    lastWheelTime = 0
    arrivalLockUntil = 0
    lastInnerScrollTime = 0
    topBoundaryCushion = 0
    phase.value = { kind: 'closed' }
    syncVisualProgress(0)
    if (scrollRef.value)
      scrollRef.value.scrollTop = 0
    syncScrollCover()
  }

  function updateGestureVelocity(deltaProgress: number, now: number) {
    if (lastWheelTime <= 0 || now - lastWheelTime > velocityResetGapMs) {
      gestureVelocity = 0
      lastWheelTime = now
      return
    }
    const dtSec = Math.max((now - lastWheelTime) / 1000, minVelocityDtS)
    lastWheelTime = now
    const instantVel = clamp(deltaProgress / dtSec, -maxGestureVelocity, maxGestureVelocity)
    if (gestureVelocity === 0) {
      gestureVelocity = clamp(instantVel * 0.55, -maxGestureVelocity, maxGestureVelocity)
    }
    else if (gestureVelocity * instantVel < 0) {
      gestureVelocity = clamp(instantVel * 0.65, -maxGestureVelocity, maxGestureVelocity)
    }
    else {
      gestureVelocity = clamp(
        gestureVelocity * (1 - velocityEmaAlpha) + instantVel * velocityEmaAlpha,
        -maxGestureVelocity,
        maxGestureVelocity,
      )
    }
  }

  function lift(nextProgress: number, delta: number, now: number) {
    const value = clamp(nextProgress, 0, 1)
    pendingScrollReset = false

    if (value >= 1) {
      clearSnapTimer()
      const boost = gestureVelocity > 0 ? Math.min(gestureVelocity * 0.35, 3.5) : 0
      gestureOrigin = 'open'
      gestureVelocity = 0
      lastWheelTime = 0
      arrivalLockUntil = now + arrivalLockMs
      phase.value = { kind: 'open' }
      if (boost > 0)
        springVel = Math.max(springVel, boost)
      ensureSpringRunning()
      return
    }

    if (value <= 0 && delta < 0) {
      const boost = gestureVelocity < 0 ? Math.max(gestureVelocity * 0.35, -3.5) : 0
      commitClose(boost)
      return
    }

    phase.value = { kind: 'lifting', progress: value }
    ensureSpringRunning()
    clearSnapTimer()
    snapTimer = setTimeout(() => {
      snapTimer = undefined
      if (phase.value.kind !== 'lifting')
        return
      const currentProgress = phase.value.progress
      const projected = currentProgress + gestureVelocity * projectionTimeS
      const shouldOpen = gestureOrigin === 'closed'
        ? (currentProgress >= openCommitProgress || projected >= openCommitProjected)
        : !(currentProgress <= closeCommitProgress || projected <= closeCommitProjected)
      if (shouldOpen && canOpen())
        commitOpen(gestureVelocity > 0 ? Math.min(gestureVelocity * 0.35, 3.5) : 0)
      else
        commitClose(gestureVelocity < 0 ? Math.max(gestureVelocity * 0.35, -3.5) : 0)
    }, snapDelayMs)
  }

  function startPullDownFromOpen(pullDelta: number, now: number) {
    arrivalLockUntil = 0
    gestureOrigin = 'open'
    gestureVelocity = 0
    lastWheelTime = now
    const base = Math.min(1, visualProgress.value)
    lift(base + pullDelta / travelPx, pullDelta, now)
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

    const now = performance.now()
    const current = phase.value

    switch (current.kind) {
      case 'closed': {
        if (delta > 0) {
          event.preventDefault()
          gestureOrigin = 'closed'
          gestureVelocity = 0
          lastWheelTime = now
          const base = visualProgress.value > 0.01 ? visualProgress.value : 0
          lift(base + delta / travelPx, delta, now)
        }
        return
      }
      case 'lifting': {
        event.preventDefault()
        updateGestureVelocity(delta / travelPx, now)
        lift(current.progress + delta / travelPx, delta, now)
        return
      }
      case 'open': {
        if (delta > 0) {
          lastInnerScrollTime = 0
          topBoundaryCushion = 0
          if (now < arrivalLockUntil && visualProgress.value < arrivalUnlockVisual) {
            event.preventDefault()
            return
          }
          if (scroll && !scroll.contains(target)) {
            event.preventDefault()
            scroll.scrollTop += delta
            syncScrollCover()
          }
          return
        }

        if (scroll && scroll.scrollTop > 0) {
          lastInnerScrollTime = now
          topBoundaryCushion = 0
          if (!scroll.contains(target)) {
            event.preventDefault()
            scroll.scrollTop = Math.max(0, scroll.scrollTop + delta)
            syncScrollCover()
          }
          return
        }

        if (!scroll)
          return

        event.preventDefault()
        if (lastInnerScrollTime > 0 && now - lastInnerScrollTime < innerScrollWindowMs) {
          topBoundaryCushion += -delta
          if (topBoundaryCushion < topBoundaryCushionPx)
            return
          const excess = -(topBoundaryCushion - topBoundaryCushionPx)
          topBoundaryCushion = 0
          lastInnerScrollTime = 0
          if (excess < 0)
            startPullDownFromOpen(excess, now)
          return
        }

        topBoundaryCushion = 0
        lastInnerScrollTime = 0
        startPullDownFromOpen(delta, now)
        return
      }
      default: {
        const _exhaustive: never = current
        return _exhaustive
      }
    }
  }

  useEventListener(stageRef, 'wheel', handleWheel, { passive: false })
  useEventListener(scrollRef, 'scroll', syncScrollCover, { passive: true })
  useEventListener(window, 'keydown', (event) => {
    if (event.key === 'Escape' && !event.defaultPrevented && isEngaged.value && !document.querySelector(blockingDialog)) {
      event.preventDefault()
      close()
    }
  })
  useEventListener(document, 'fullscreenchange', reset)
  watch(scrollRef, syncScrollCover, { flush: 'sync' })
  watch(enabled, (value) => {
    if (!value)
      reset()
  }, { flush: 'sync' })
  watch(reducedMotion, (reduced) => {
    if (reduced)
      finishSettle(progress.value)
  }, { flush: 'sync' })
  onScopeDispose(() => {
    clearSnapTimer()
    stopSpring()
  })

  return {
    phase: readonly(phase),
    progress,
    visualProgress: readonly(visualProgress),
    scrollCover: readonly(scrollCover),
    isEngaged,
    isVisible,
    isOpen,
    isInteractive,
    open,
    close,
    reset,
  }
}
