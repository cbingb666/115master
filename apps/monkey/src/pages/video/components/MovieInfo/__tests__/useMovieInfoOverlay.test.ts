// @vitest-environment jsdom

import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { useMovieInfoOverlay } from '../useMovieInfoOverlay'

let scope: ReturnType<typeof effectScope>

function mountOverlay() {
  const stage = document.createElement('div')
  const scroll = document.createElement('div')
  const video = document.createElement('button')
  stage.append(video, scroll)
  document.body.append(stage)
  Object.defineProperty(stage, 'clientHeight', { value: 900 })
  Object.defineProperty(scroll, 'clientHeight', { value: 600 })

  const enabled = ref(true)
  const canInterceptWheel = vi.fn(() => true)
  const overlay = scope.run(() => useMovieInfoOverlay({ enabled, stageRef: ref(stage), scrollRef: ref(scroll), canInterceptWheel }))
  assert(overlay)
  return { overlay, stage, scroll, video, enabled, canInterceptWheel }
}

function wheel(target: EventTarget, deltaY: number, options?: WheelEventInit) {
  const event = new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true, ...options })
  target.dispatchEvent(event)
  return event.defaultPrevented
}

function pressEscape() {
  const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  document.body.dispatchEvent(event)
  return event.defaultPrevented
}

function openDialog() {
  const dialog = document.createElement('dialog')
  dialog.open = true
  document.body.append(dialog)
  return dialog
}

beforeEach(() => {
  scope = effectScope()
  vi.useFakeTimers()
})

afterEach(() => {
  scope.stop()
  vi.useRealTimers()
  Reflect.deleteProperty(document, 'fullscreenElement')
  document.body.replaceChildren()
})

describe('movie info overlay gestures', () => {
  it('lifts with wheel travel and absorbs wheel momentum until there is 180ms of silence', () => {
    const { overlay, scroll, video } = mountOverlay()
    expect(overlay.progress.value).toBe(0)
    expect(overlay.isVisible.value).toBe(false)
    expect(wheel(video, -100)).toBe(false)

    expect(wheel(video, 12)).toBe(true)
    expect(overlay.phase.value.kind).toBe('lifting')
    expect(overlay.progress.value).toBe(0.05)
    expect(overlay.isVisible.value).toBe(true)
    expect(overlay.isInteractive.value).toBe(false)
    expect(overlay.isAnimating.value).toBe(false)

    expect(wheel(video, 108)).toBe(true)
    expect(overlay.progress.value).toBe(0.5)
    expect(overlay.isInteractive.value).toBe(true)
    expect(wheel(video, 120)).toBe(true)
    expect(overlay.isOpen.value).toBe(true)
    expect(overlay.progress.value).toBe(1)
    expect(overlay.isAnimating.value).toBe(true)

    vi.advanceTimersByTime(170)
    expect(wheel(video, 60)).toBe(true)
    expect(scroll.scrollTop).toBe(0)
    vi.advanceTimersByTime(179)
    expect(wheel(scroll, 60)).toBe(true)
    expect(scroll.scrollTop).toBe(0)
    vi.advanceTimersByTime(180)

    expect(wheel(scroll, 60)).toBe(false)
    expect(wheel(video, 60)).toBe(true)
    expect(scroll.scrollTop).toBe(60)
  })

  it.each([
    { delta: 81, destination: 'closed', progress: 0 },
    { delta: 82, destination: 'open', progress: 1 },
  ])('snaps to $destination when a $delta pixel lift stops', ({ delta, destination, progress }) => {
    const { overlay, scroll, video } = mountOverlay()
    expect(wheel(video, delta)).toBe(true)
    vi.advanceTimersByTime(219)
    expect(overlay.phase.value.kind).toBe('lifting')
    vi.advanceTimersByTime(1)
    expect(overlay.phase.value.kind).toBe(destination)
    expect(overlay.progress.value).toBe(progress)
    expect(wheel(scroll, 20)).toBe(destination === 'closed')
  })

  it('normalizes wheel deltas and lets an upward wheel reverse a lift', () => {
    const { overlay, video } = mountOverlay()
    expect(wheel(video, 6, { deltaMode: 1 })).toBe(true)
    expect(overlay.progress.value).toBe(0.4)
    expect(wheel(video, -24)).toBe(true)
    expect(overlay.progress.value).toBeCloseTo(0.3)
    expect(wheel(video, 0.1, { deltaMode: 2 })).toBe(true)
    expect(overlay.progress.value).toBeCloseTo(0.55)
  })

  it('keeps native upward scrolling until the content reaches the top, then lowers the overlay', () => {
    const { overlay, scroll } = mountOverlay()
    overlay.open()
    scroll.scrollTop = 60
    expect(wheel(scroll, -60)).toBe(false)
    expect(overlay.isOpen.value).toBe(true)

    scroll.scrollTop = 0
    expect(wheel(scroll, -48)).toBe(true)
    expect(overlay.progress.value).toBe(0.8)
    vi.advanceTimersByTime(220)
    expect(overlay.isOpen.value).toBe(true)

    expect(wheel(scroll, -180)).toBe(true)
    expect(overlay.progress.value).toBe(0.25)
    vi.advanceTimersByTime(220)
    expect(overlay.phase.value.kind).toBe('closed')
    expect(scroll.scrollTop).toBe(0)
  })

  it('forwards downward wheel from the video into the scroll container', () => {
    const { overlay, scroll, video } = mountOverlay()
    overlay.open()
    scroll.scrollTop = 25

    expect(wheel(scroll, 40)).toBe(false)
    expect(wheel(video, 40)).toBe(true)
    expect(scroll.scrollTop).toBe(65)
    expect(wheel(video, -40)).toBe(false)
    expect(overlay.isOpen.value).toBe(true)
  })

  it.each([
    ['data-ui-drawer-state', 'open'],
    ['data-ui-popup', ''],
    ['data-ui-popup-positioner', ''],
    ['role', 'menu'],
  ])('leaves wheel gestures inside %s="%s" untouched', (attribute, value) => {
    const { overlay, stage } = mountOverlay()
    const surface = document.createElement('div')
    const control = document.createElement('button')
    surface.setAttribute(attribute, value)
    surface.append(control)
    stage.append(surface)

    expect(wheel(control, 240)).toBe(false)
    expect(overlay.phase.value.kind).toBe('closed')
    overlay.open()
    expect(wheel(control, -240)).toBe(false)
    expect(overlay.isOpen.value).toBe(true)
  })

  it('lets independent scroll containers handle their own wheel gestures', () => {
    const { overlay, stage, scroll } = mountOverlay()
    const independent = document.createElement('pre')
    const child = document.createElement('span')
    independent.style.overflowY = 'auto'
    Object.defineProperty(independent, 'scrollHeight', { value: 400 })
    Object.defineProperty(independent, 'clientHeight', { value: 160 })
    independent.append(child)
    stage.append(independent)

    expect(wheel(child, 240)).toBe(false)
    expect(overlay.phase.value.kind).toBe('closed')
    overlay.open()
    scroll.append(independent)
    expect(wheel(child, -240)).toBe(false)
    expect(overlay.isOpen.value).toBe(true)
  })

  it('ignores wheel events outside the stage, without an element target, with Ctrl or already handled', () => {
    const { overlay, video } = mountOverlay()
    const text = document.createTextNode('text')
    video.append(text)
    expect(wheel(document.body, 240)).toBe(false)
    expect(wheel(text, 240)).toBe(false)
    expect(wheel(video, 240, { ctrlKey: true })).toBe(false)
    video.addEventListener('wheel', event => event.preventDefault(), { once: true })
    expect(wheel(video, 240)).toBe(true)
    expect(overlay.phase.value.kind).toBe('closed')
  })

  it('defers to blocking dialogs and player overlays, while allowing a closed nonmodal drawer to finish leaving', () => {
    const { overlay, video, canInterceptWheel } = mountOverlay()
    const dialog = openDialog()
    overlay.open()
    expect(wheel(video, 240)).toBe(false)
    expect(overlay.phase.value.kind).toBe('closed')
    dialog.remove()

    canInterceptWheel.mockReturnValue(false)
    overlay.open()
    expect(wheel(video, 240)).toBe(false)
    expect(overlay.phase.value.kind).toBe('closed')
    canInterceptWheel.mockReturnValue(true)

    const closingDrawer = openDialog()
    closingDrawer.setAttribute('data-ui-drawer-modal', 'false')
    closingDrawer.setAttribute('data-ui-drawer-state', 'closing')
    expect(wheel(video, 240)).toBe(true)
    expect(overlay.isOpen.value).toBe(true)
  })

  it('lets an open dialog consume Escape and otherwise closes the overlay and resets its scroll', () => {
    const { overlay, scroll } = mountOverlay()
    overlay.open()
    scroll.scrollTop = 100
    const dialog = openDialog()
    expect(pressEscape()).toBe(false)
    expect(overlay.isOpen.value).toBe(true)
    dialog.remove()

    expect(pressEscape()).toBe(true)
    expect(overlay.phase.value.kind).toBe('closed')
    expect(scroll.scrollTop).toBe(0)
    expect(pressEscape()).toBe(false)
  })

  it('resets on fullscreen changes and ignores wheel and cue activation in fullscreen', () => {
    const { overlay, stage, scroll, video } = mountOverlay()
    overlay.open()
    scroll.scrollTop = 100
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: stage })
    document.dispatchEvent(new Event('fullscreenchange'))
    expect(overlay.phase.value.kind).toBe('closed')
    expect(scroll.scrollTop).toBe(0)
    expect(wheel(video, 240)).toBe(false)
    overlay.open()
    expect(overlay.phase.value.kind).toBe('closed')
  })

  it('cancels pending snaps when disabled and ignores wheel and cue activation', () => {
    const { overlay, enabled, video } = mountOverlay()
    expect(wheel(video, 120)).toBe(true)
    enabled.value = false
    expect(overlay.phase.value.kind).toBe('closed')
    expect(wheel(video, 240)).toBe(false)
    overlay.open()
    vi.advanceTimersByTime(220)
    expect(overlay.phase.value.kind).toBe('closed')
  })

  it('removes wheel listeners and cancels pending gesture timers at scope disposal', () => {
    const { overlay, video } = mountOverlay()
    expect(wheel(video, 120)).toBe(true)
    scope.stop()
    expect(wheel(video, 120)).toBe(false)
    vi.advanceTimersByTime(220)
    expect(overlay.progress.value).toBe(0.5)
  })
})
