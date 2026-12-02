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

type ScrollDirection = 1 | -1

interface StageBarrier {
  direction: ScrollDirection
  lastTime: number
  lastSpeed: number
  lastAbsDelta: number
  valleySpeed: number
  coastingTicks: number
  acceleratingTicks: number
}

const wheelExempt = '[data-ui-drawer-state="open"], [data-ui-popup], [data-ui-popup-positioner], [role="menu"]'
const controlBarSelector = '[data-app-player-control-bar]'
const wheelTrigger = `${controlBarSelector}, [data-app-player-progress-cue="controls"]`
const blockingDialog = 'dialog[open]:not([data-ui-drawer-modal="false"])'
const travelPx = 220
const snapDelayMs = 80
const nominalFrameSec = 1 / 60
const minSampleDtSec = 0.008
const discretePauseMs = 200
const coastStopMs = 420
const coastConfirmTicks = 3
const microTailDeltaPx = 12
const sharpAccelRatio = 1.55
const sharpAccelMinGainPxPerSec = 220
const sharpAccelMinDeltaPx = 8
const smoothAccelStepRatio = 1.12
const smoothAccelValleyRatio = 1.25
const smoothAccelUnlockRatio = 1.4
const smoothAccelMinDeltaPx = 6
const decelSpeedRatio = 0.95
const liftDecayPeakMinPxPerSec = 900
const liftDecaySpeedRatio = 0.35
const liftDecayMaxDeltaPx = 10
const openCommitProgress = 0.30
const openCommitProjected = 0.48
const closeCommitProgress = 0.70
const closeCommitProjected = 0.52
const projectionTimeS = 0.14
const maxGestureVelocity = 10
const velocityEmaAlpha = 0.45
const velocityResetGapMs = 120
const liftSpring = { stiffness: 680, damping: 52 } as const
const settleSpring = { stiffness: 460, damping: 43 } as const
const maxFrameDtS = 0.1
const maxSubStepDtS = 1 / 120
const settlePosEpsilon = 0.001
const settleVelEpsilon = 0.005
const scrimExpandMaxPx = 180
const scrimExpandMinPx = 120
const scrimExpandViewportRatio = 0.2

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function computeScrollCover(element: HTMLElement | null): number {
  if (!element)
    return 0
  const top = element.scrollTop
  if (top <= 0)
    return 0
  if (top >= scrimExpandMaxPx)
    return 1
  const expandDistance = Math.min(
    scrimExpandMaxPx,
    Math.max(scrimExpandMinPx, element.clientHeight * scrimExpandViewportRatio),
  )
  const progress = clamp(top / expandDistance, 0, 1)
  return 1 - (1 - progress) * (1 - progress)
}

function isWheelOverControls(target: Element, { clientX, clientY }: WheelEvent): boolean {
  if (target.closest(wheelTrigger))
    return true

  const bounds = target.querySelector(controlBarSelector)?.getBoundingClientRect()
  return !!bounds && clientX >= bounds.left && clientX < bounds.right && clientY >= bounds.top && clientY < bounds.bottom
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
  let lastWheelDirection: ScrollDirection | 0 = 0
  let lastWheelAbsDelta = 0
  let lastWheelSpeed = 0
  let liftPeakSpeed = 0
  let liftDecelTicks = 0
  let stageBarrier: StageBarrier | null = null

  function canOpen() {
    return enabled.value && !document.querySelector(blockingDialog) && canInterceptWheel?.() !== false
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

  function resetLiftKinematics() {
    gestureVelocity = 0
    lastWheelTime = 0
    lastWheelDirection = 0
    lastWheelAbsDelta = 0
    lastWheelSpeed = 0
    liftPeakSpeed = 0
    liftDecelTicks = 0
  }

  function syncVisualProgress(value: number) {
    springPos = value
    visualProgress.value = value
  }

  function syncScrollCover() {
    scrollCover.value = computeScrollCover(scrollRef.value)
  }

  function sampleSpeed(absDelta: number, direction: ScrollDirection, now: number, prevTime: number, prevDirection: ScrollDirection | 0): number {
    if (prevTime <= 0 || direction !== prevDirection || now - prevTime > coastStopMs)
      return absDelta / nominalFrameSec
    const dtSec = Math.max((now - prevTime) / 1000, minSampleDtSec)
    return absDelta / dtSec
  }

  function createBarrier(direction: ScrollDirection, now: number, absDelta: number, speed: number, coastingTicks = 0): StageBarrier {
    return {
      direction,
      lastTime: now,
      lastSpeed: speed,
      lastAbsDelta: absDelta,
      valleySpeed: speed,
      coastingTicks,
      acceleratingTicks: 0,
    }
  }

  function recordInnerScrollUp(now: number, absDelta: number) {
    if (!stageBarrier || stageBarrier.direction !== -1 || now - stageBarrier.lastTime > coastStopMs) {
      const speed = absDelta / nominalFrameSec
      stageBarrier = createBarrier(-1, now, absDelta, speed)
      return
    }
    const dtSec = Math.max((now - stageBarrier.lastTime) / 1000, minSampleDtSec)
    const speed = absDelta / dtSec
    if (speed < stageBarrier.lastSpeed * decelSpeedRatio || absDelta < stageBarrier.lastAbsDelta)
      stageBarrier.coastingTicks += 1
    else if (speed > stageBarrier.lastSpeed * smoothAccelStepRatio)
      stageBarrier.coastingTicks = 0
    stageBarrier.valleySpeed = Math.min(stageBarrier.valleySpeed, speed)
    stageBarrier.lastSpeed = speed
    stageBarrier.lastAbsDelta = absDelta
    stageBarrier.lastTime = now
  }

  function shouldBlockAtStageBarrier(direction: ScrollDirection, absDelta: number, now: number): boolean {
    const barrier = stageBarrier
    if (!barrier || barrier.direction !== direction) {
      stageBarrier = null
      return false
    }

    const dtMs = now - barrier.lastTime
    if (dtMs >= coastStopMs) {
      stageBarrier = null
      return false
    }
    if (dtMs >= discretePauseMs && barrier.coastingTicks < coastConfirmTicks && absDelta >= microTailDeltaPx) {
      stageBarrier = null
      return false
    }

    const dtSec = Math.max(dtMs / 1000, minSampleDtSec)
    const speed = absDelta / dtSec
    const deltaChange = absDelta - barrier.lastAbsDelta
    const isClosingTail = phase.value.kind === 'closed'
    const canUnlockOnAcceleration = !isClosingTail || (barrier.coastingTicks > 0 && deltaChange >= 0)
    const sharpAccelBaseSpeed = isClosingTail ? barrier.lastSpeed : barrier.valleySpeed

    if (
      canUnlockOnAcceleration
      && speed >= sharpAccelBaseSpeed * sharpAccelRatio
      && speed - sharpAccelBaseSpeed >= sharpAccelMinGainPxPerSec
      && absDelta >= sharpAccelMinDeltaPx
    ) {
      stageBarrier = null
      return false
    }

    if (canUnlockOnAcceleration && speed > barrier.lastSpeed * smoothAccelStepRatio && speed > barrier.valleySpeed * smoothAccelValleyRatio) {
      barrier.acceleratingTicks += 1
      barrier.lastSpeed = speed
      barrier.lastAbsDelta = absDelta
      barrier.lastTime = now
      if (
        barrier.acceleratingTicks >= 2
        && (absDelta >= smoothAccelMinDeltaPx || speed >= barrier.valleySpeed * smoothAccelUnlockRatio)
      ) {
        stageBarrier = null
        return false
      }
      return true
    }

    barrier.acceleratingTicks = 0
    if (deltaChange < 0 || (speed < barrier.lastSpeed * decelSpeedRatio && (!isClosingTail || deltaChange === 0)))
      barrier.coastingTicks += 1
    barrier.valleySpeed = Math.min(barrier.valleySpeed, speed)
    barrier.lastSpeed = speed
    barrier.lastAbsDelta = absDelta
    barrier.lastTime = now
    return true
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
    const rawDt = lastFrameTime > 0 ? (now - lastFrameTime) / 1000 : nominalFrameSec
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

  function commitOpen(injectedVelocity = 0, barrier: StageBarrier | null = null) {
    if (!canOpen())
      return
    clearSnapTimer()
    pendingScrollReset = false
    stageBarrier = barrier
    gestureOrigin = 'open'
    resetLiftKinematics()
    phase.value = { kind: 'open' }
    if (injectedVelocity > 0)
      springVel = Math.max(springVel, injectedVelocity)
    ensureSpringRunning()
  }

  function commitClose(injectedVelocity = 0, barrier: StageBarrier | null = null) {
    clearSnapTimer()
    stageBarrier = barrier
    gestureOrigin = 'closed'
    resetLiftKinematics()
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
    resetLiftKinematics()
    stageBarrier = null
    phase.value = { kind: 'closed' }
    syncVisualProgress(0)
    if (scrollRef.value)
      scrollRef.value.scrollTop = 0
    syncScrollCover()
  }

  function updateLiftKinematics(delta: number, now: number) {
    const direction: ScrollDirection = delta > 0 ? 1 : -1
    const absDelta = Math.abs(delta)
    const speed = sampleSpeed(absDelta, direction, now, lastWheelTime, lastWheelDirection)

    if (lastWheelTime <= 0 || direction !== lastWheelDirection || now - lastWheelTime > velocityResetGapMs) {
      gestureVelocity = 0
      liftPeakSpeed = speed
      liftDecelTicks = 0
    }
    else {
      const dtSec = Math.max((now - lastWheelTime) / 1000, minSampleDtSec)
      const instantVel = clamp((delta / travelPx) / dtSec, -maxGestureVelocity, maxGestureVelocity)
      const nextVelocity = gestureVelocity === 0
        ? instantVel * 0.55
        : gestureVelocity * instantVel < 0
          ? instantVel * 0.65
          : gestureVelocity * (1 - velocityEmaAlpha) + instantVel * velocityEmaAlpha
      gestureVelocity = clamp(nextVelocity, -maxGestureVelocity, maxGestureVelocity)
      if (speed > liftPeakSpeed) {
        liftPeakSpeed = speed
        liftDecelTicks = 0
      }
      else if (speed < lastWheelSpeed * decelSpeedRatio || absDelta < lastWheelAbsDelta) {
        liftDecelTicks += 1
      }
    }

    lastWheelTime = now
    lastWheelDirection = direction
    lastWheelAbsDelta = absDelta
    lastWheelSpeed = speed
    return speed
  }

  function openBoost() {
    return gestureVelocity > 0 ? gestureVelocity * 0.35 : 0
  }

  function closeBoost() {
    return gestureVelocity < 0 ? gestureVelocity * 0.35 : 0
  }

  function closeFromWheel(coastingTicks = liftDecelTicks) {
    const barrier = lastWheelDirection === -1
      ? createBarrier(-1, lastWheelTime, lastWheelAbsDelta, lastWheelSpeed, coastingTicks)
      : null
    commitClose(closeBoost(), barrier)
  }

  function lift(nextProgress: number, delta: number, now: number, speed: number) {
    const value = clamp(nextProgress, 0, 1)
    const absDelta = Math.abs(delta)
    pendingScrollReset = false

    if (value >= 1) {
      commitOpen(openBoost(), createBarrier(1, now, absDelta, speed, liftDecelTicks))
      return
    }

    if (value <= 0 && delta < 0) {
      closeFromWheel()
      return
    }

    const isDecayedCoast = liftDecelTicks >= 2
      && liftPeakSpeed >= liftDecayPeakMinPxPerSec
      && speed <= liftPeakSpeed * liftDecaySpeedRatio
      && absDelta <= liftDecayMaxDeltaPx

    if (isDecayedCoast && gestureOrigin === 'closed' && delta > 0 && value >= openCommitProgress) {
      commitOpen(openBoost(), createBarrier(1, now, absDelta, speed, Math.max(liftDecelTicks, coastConfirmTicks)))
      return
    }

    if (isDecayedCoast && gestureOrigin === 'open' && delta < 0 && value <= closeCommitProgress) {
      closeFromWheel(Math.max(liftDecelTicks, coastConfirmTicks))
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
      if (shouldOpen && canOpen()) {
        const barrierTime = lastWheelTime || performance.now()
        const barrierDelta = lastWheelAbsDelta
        const barrierSpeed = lastWheelSpeed || (barrierDelta / nominalFrameSec)
        commitOpen(openBoost(), createBarrier(1, barrierTime, barrierDelta, barrierSpeed, liftDecelTicks))
      }
      else {
        closeFromWheel()
      }
    }, snapDelayMs)
  }

  function startPullDownFromOpen(pullDelta: number, now: number) {
    stageBarrier = null
    gestureOrigin = 'open'
    resetLiftKinematics()
    const speed = updateLiftKinematics(pullDelta, now)
    const base = Math.min(1, visualProgress.value)
    lift(base + pullDelta / travelPx, pullDelta, now, speed)
  }

  function handleWheel(event: WheelEvent, capture = false) {
    const current = phase.value
    if (capture && (current.kind !== 'closed' || !stageBarrier))
      return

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
    if (capture) {
      if (shouldBlockAtStageBarrier(delta > 0 ? 1 : -1, Math.abs(delta), now)) {
        event.preventDefault()
        event.stopPropagation()
      }
      return
    }

    switch (current.kind) {
      case 'closed': {
        if (delta > 0 && isWheelOverControls(target, event)) {
          event.preventDefault()
          gestureOrigin = 'closed'
          resetLiftKinematics()
          const speed = updateLiftKinematics(delta, now)
          const base = visualProgress.value > 0.01 ? visualProgress.value : 0
          lift(base + delta / travelPx, delta, now, speed)
        }
        return
      }
      case 'lifting': {
        event.preventDefault()
        const speed = updateLiftKinematics(delta, now)
        lift(current.progress + delta / travelPx, delta, now, speed)
        return
      }
      case 'open': {
        if (delta > 0) {
          if (shouldBlockAtStageBarrier(1, delta, now)) {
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
          recordInnerScrollUp(now, -delta)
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
        if (shouldBlockAtStageBarrier(-1, -delta, now))
          return

        startPullDownFromOpen(delta, now)
        return
      }
      default: {
        const _exhaustive: never = current
        return _exhaustive
      }
    }
  }

  useEventListener(stageRef, 'wheel', event => handleWheel(event, true), { capture: true, passive: false })
  useEventListener(stageRef, 'wheel', handleWheel, { passive: false })
  useEventListener(scrollRef, 'scroll', syncScrollCover, { passive: true })
  useEventListener(window, 'keydown', (event) => {
    if (event.key === 'Escape' && !event.defaultPrevented && isEngaged.value && !document.querySelector(blockingDialog)) {
      event.preventDefault()
      close()
    }
  })
  useEventListener(document, 'fullscreenchange', syncScrollCover)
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
