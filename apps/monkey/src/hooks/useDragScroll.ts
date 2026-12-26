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
    | { phase: 'inertia', frame: number, left: number, time: number, velocity: number }

const BASE_IGNORE_SELECTOR = 'input, select, textarea, [contenteditable="true"], [data-no-drag-scroll]'
const INTERACTIVE_SELECTOR = `button, a, ${BASE_IGNORE_SELECTOR}`
const VELOCITY_WINDOW_MS = 80
const MIN_SAMPLE_MS = 24
const MIN_RELEASE_SPEED = 0.25
const MAX_RELEASE_SPEED = 2.6
const STOP_SPEED = 0.06
const DECAY_PER_MS = 0.008

function releaseVelocity(samples: DragSample[], now: number): number {
  const first = samples.find(sample => sample.time >= now - VELOCITY_WINDOW_MS)
  const last = samples[samples.length - 1]
  if (!first || !last || first === last)
    return 0
  const speed = (last.left - first.left) / Math.max(MIN_SAMPLE_MS, now - first.time)
  return Math.max(-MAX_RELEASE_SPEED, Math.min(MAX_RELEASE_SPEED, speed))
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
      }
      stopInertia = cancelInertia

      function animate(time: number) {
        if (state.phase !== 'inertia')
          return
        const elapsed = Math.max(0, time - state.time)
        const decay = Math.exp(-DECAY_PER_MS * elapsed)
        state.left += state.velocity * (1 - decay) / DECAY_PER_MS
        state.velocity *= decay
        state.time = Math.max(time, state.time)
        const end = maxLeft()
        el.scrollLeft = Math.max(0, Math.min(end, state.left))
        if (state.left <= 0 || state.left >= end || Math.abs(state.velocity) < STOP_SPEED) {
          state = { phase: 'idle' }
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

        el.classList.remove('is-dragging')
        document.body.classList.remove('is-drag-scrolling')
        if (el.hasPointerCapture?.(gesture.id))
          el.releasePointerCapture(gesture.id)
        suppressClickUntil = performance.now() + suppressClickMs

        if (!options.inertia || time === undefined || reducedMotion.value)
          return
        const velocity = releaseVelocity(gesture.samples, time)
        const left = el.scrollLeft
        if (Math.abs(velocity) < MIN_RELEASE_SPEED || (velocity > 0 ? left >= maxLeft() : left <= 0))
          return
        state = { phase: 'inertia', frame: requestAnimationFrame(animate), left, time: performance.now(), velocity }
      }

      function onPointerMove(event: PointerEvent) {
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

          state = { phase: 'dragging', id: press.id, x: press.x, left: press.sample.left, samples: [press.sample] }
          el.setPointerCapture?.(event.pointerId)
          el.classList.add('is-dragging')
          document.body.classList.add('is-drag-scrolling')
        }
        if (state.phase !== 'dragging' || state.id !== event.pointerId)
          return

        const dx = state.x - event.clientX
        if (dx) {
          state.left = Math.max(0, Math.min(maxLeft(), state.left + dx))
          state.x = event.clientX
          el.scrollLeft = state.left
          if (options.inertia) {
            const time = event.timeStamp
            const samples = state.samples.filter(sample => sample.time >= time - VELOCITY_WINDOW_MS)
            const previous = samples[samples.length - 1]
            const before = samples[samples.length - 2]
            if (previous && before && (previous.left - before.left) * (state.left - previous.left) < 0)
              samples.splice(0, samples.length - 1)
            samples.push({ time, left: state.left })
            state.samples = samples
          }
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
