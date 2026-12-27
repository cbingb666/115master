import type { Ref } from 'vue'
import { useReducedMotion } from '@115master/ui'
import { watch } from 'vue'

export interface DragScrollOptions {
  threshold?: number
  suppressClickMs?: number
  ignoreInteractive?: boolean
  inertia?: boolean
  enabled?: () => boolean
}

interface DragSample {
  time: number
  left: number
}

interface Press {
  id: number
  x: number
  y: number
  sample: DragSample
}

type DragState
  = { phase: 'idle' }
    | { phase: 'pending', press: Press }
    | { phase: 'dragging', id: number, x: number, left: number, samples: DragSample[] }
    | { phase: 'inertia', frame: number, from: number, distance: number, start: number, duration: number }

const BASE_IGNORE_SELECTOR = 'input, select, textarea, [contenteditable="true"], [data-no-drag-scroll]'
const INTERACTIVE_SELECTOR = `button, a, ${BASE_IGNORE_SELECTOR}`
const VELOCITY_WINDOW_MS = 56
const MIN_SAMPLE_MS = 24
const STILL_AFTER_MS = 72
const STOP_GRACE_MS = 26
const MAX_RELEASE_SPEED = 5
const MIN_RELEASE_SPEED = 0.08

function recordSample(samples: DragSample[], time: number, left: number) {
  const last = samples[samples.length - 1]!
  if (left === last.left)
    return
  const before = samples[samples.length - 2]
  if (time - last.time >= STILL_AFTER_MS)
    samples.length = 0
  else if (before && (last.left - before.left) * (left - last.left) < 0)
    samples.splice(0, samples.length - 1)
  samples.push({ time, left })
  while (samples.length > 2 && samples[1]!.time < time - VELOCITY_WINDOW_MS)
    samples.shift()
}

function releaseVelocity(samples: DragSample[], now: number): number {
  const first = samples[0]!
  const last = samples[samples.length - 1]!
  const idle = now - last.time
  if (first === last || idle >= STILL_AFTER_MS)
    return 0

  const second = samples[1]!
  const start = Math.max(first.time, last.time - VELOCITY_WINDOW_MS)
  const fraction = second.time > first.time ? (start - first.time) / (second.time - first.time) : 0
  const startLeft = first.left + (second.left - first.left) * fraction
  const speed = (last.left - startLeft) / Math.max(MIN_SAMPLE_MS, last.time - start)
  const freshness = Math.min(1, (STILL_AFTER_MS - idle) / (STILL_AFTER_MS - STOP_GRACE_MS))
  return Math.max(-MAX_RELEASE_SPEED, Math.min(MAX_RELEASE_SPEED, speed)) * freshness
}

export function useDragScroll(target: Ref<HTMLElement | null | undefined>, options: DragScrollOptions = {}) {
  const reducedMotion = useReducedMotion()
  const threshold = options.threshold ?? 4
  const suppressClickMs = options.suppressClickMs ?? 140
  const ignoreSelector = options.ignoreInteractive === false ? BASE_IGNORE_SELECTOR : INTERACTIVE_SELECTOR
  const isEnabled = (): boolean => options.enabled ? options.enabled() : true
  let stopInertia = () => {}

  watch(
    [target, isEnabled],
    ([root, active], _, onCleanup) => {
      if (!root || !active)
        return

      const el = root
      let state: DragState = { phase: 'idle' }
      let suppressClickUntil = 0

      const maxLeft = () => Math.max(0, el.scrollWidth - el.clientWidth)

      function cancelInertia() {
        if (state.phase !== 'inertia')
          return
        cancelAnimationFrame(state.frame)
        state = { phase: 'idle' }
        el.classList.remove('is-rail-moving')
      }
      stopInertia = cancelInertia

      function animate(time: number) {
        if (state.phase !== 'inertia')
          return
        const progress = Math.max(0, Math.min(1, (time - state.start) / state.duration))
        const left = state.from + state.distance * (1 - (1 - progress) ** 3)
        const end = maxLeft()
        el.scrollLeft = Math.max(0, Math.min(end, left))
        if (progress === 1 || left <= 0 || left >= end) {
          state = { phase: 'idle' }
          el.classList.remove('is-rail-moving')
          return
        }
        state.frame = requestAnimationFrame(animate)
      }

      function finish(time?: number) {
        const gesture = state
        if (gesture.phase !== 'pending' && gesture.phase !== 'dragging')
          return
        state = { phase: 'idle' }
        window.removeEventListener('pointermove', onPointerMove, true)
        window.removeEventListener('pointerup', onPointerUp, true)
        window.removeEventListener('pointercancel', onPointerCancel, true)
        window.removeEventListener('blur', onBlur)
        if (gesture.phase !== 'dragging')
          return

        const velocity = options.inertia && time !== undefined && !reducedMotion.value
          ? releaseVelocity(gesture.samples, time)
          : 0
        const left = velocity ? el.scrollLeft : 0
        const end = velocity > 0 ? maxLeft() : 0
        el.classList.remove('is-dragging')
        if (!options.inertia)
          document.body.classList.remove('is-drag-scrolling')
        if (el.hasPointerCapture?.(gesture.id))
          el.releasePointerCapture(gesture.id)
        suppressClickUntil = performance.now() + suppressClickMs

        if (Math.abs(velocity) < MIN_RELEASE_SPEED || (velocity > 0 ? left >= end : left <= 0)) {
          el.classList.remove('is-rail-moving')
          return
        }
        const duration = 210 + 240 * Math.log1p(4 * Math.abs(velocity))
        state = {
          phase: 'inertia',
          frame: requestAnimationFrame(animate),
          from: left,
          distance: velocity * duration / 3,
          start: performance.now(),
          duration,
        }
      }

      function onPointerMove(event: PointerEvent) {
        let measuredEnd: number | undefined
        if (state.phase === 'pending' && state.press.id === event.pointerId) {
          const { press } = state
          const dx = Math.abs(event.clientX - press.x)
          const dy = Math.abs(event.clientY - press.y)
          if (options.inertia && dy >= threshold && dy > dx) {
            finish()
            return
          }
          if (dx < threshold)
            return

          measuredEnd = maxLeft()
          state = { phase: 'dragging', id: press.id, x: press.x, left: press.sample.left, samples: [press.sample] }
          el.setPointerCapture?.(event.pointerId)
          el.classList.add('is-dragging')
          if (options.inertia)
            el.classList.add('is-rail-moving')
          else
            document.body.classList.add('is-drag-scrolling')
        }
        if (state.phase !== 'dragging' || state.id !== event.pointerId)
          return

        const end = measuredEnd ?? maxLeft()
        const coalesced = options.inertia ? event.getCoalescedEvents?.() : undefined
        const points = coalesced?.length ? coalesced : [event]
        let left = state.left
        let x = state.x
        for (const point of points) {
          left = Math.max(0, Math.min(end, left + x - point.clientX))
          x = point.clientX
          if (options.inertia)
            recordSample(state.samples, point.timeStamp, left)
        }
        state.x = x
        if (left !== state.left) {
          state.left = left
          el.scrollLeft = left
        }
        event.preventDefault()
      }

      function onPointerDown(event: PointerEvent) {
        if (event.button !== 0)
          return
        cancelInertia()
        if (event.pointerType !== 'mouse')
          return
        suppressClickUntil = 0
        if (state.phase !== 'idle' || maxLeft() <= 1)
          return
        if (event.target instanceof Element && event.target.closest(ignoreSelector))
          return

        if (options.inertia)
          el.scrollTo?.({ left: el.scrollLeft, behavior: 'instant' })
        const sample = { time: event.timeStamp, left: el.scrollLeft }
        state = { phase: 'pending', press: { id: event.pointerId, x: event.clientX, y: event.clientY, sample } }
        window.addEventListener('pointermove', onPointerMove, true)
        window.addEventListener('pointerup', onPointerUp, true)
        window.addEventListener('pointercancel', onPointerCancel, true)
        window.addEventListener('blur', onBlur)
      }

      function onPointerUp(event: PointerEvent) {
        if (state.phase === 'dragging' && state.id === event.pointerId) {
          onPointerMove(event)
          finish(event.timeStamp)
        }
        else if (state.phase === 'pending' && state.press.id === event.pointerId) {
          finish()
        }
      }

      function onPointerCancel(event: PointerEvent) {
        if ((state.phase === 'dragging' && state.id === event.pointerId)
          || (state.phase === 'pending' && state.press.id === event.pointerId)) {
          finish()
        }
      }

      function onBlur() {
        finish()
      }

      function onDragStart(event: DragEvent) {
        event.preventDefault()
      }

      function onClickCapture(event: MouseEvent) {
        if (event.detail > 0 && performance.now() < suppressClickUntil) {
          suppressClickUntil = 0
          event.preventDefault()
          event.stopImmediatePropagation()
        }
      }

      el.addEventListener('pointerdown', onPointerDown, true)
      el.addEventListener('lostpointercapture', onPointerCancel)
      el.addEventListener('dragstart', onDragStart)
      el.addEventListener('click', onClickCapture, true)
      el.addEventListener('wheel', cancelInertia, { passive: true })

      onCleanup(() => {
        finish()
        cancelInertia()
        el.removeEventListener('pointerdown', onPointerDown, true)
        el.removeEventListener('lostpointercapture', onPointerCancel)
        el.removeEventListener('dragstart', onDragStart)
        el.removeEventListener('click', onClickCapture, true)
        el.removeEventListener('wheel', cancelInertia)
      })
    },
    { flush: 'post' },
  )

  return () => stopInertia()
}
