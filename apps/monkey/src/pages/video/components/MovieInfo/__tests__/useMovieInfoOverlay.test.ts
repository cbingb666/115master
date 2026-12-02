// @vitest-environment jsdom

import { setMotionPreference } from '@115master/ui'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { useMovieInfoOverlay } from '../useMovieInfoOverlay'

let scope: ReturnType<typeof effectScope>

function mountOverlay() {
  const stage = document.createElement('div')
  const scroll = document.createElement('div')
  const video = document.createElement('div')
  const bottomBar = document.createElement('div')
  const control = document.createElement('button')
  bottomBar.setAttribute('data-app-player-control-bar', '')
  bottomBar.append(control)
  stage.append(video, bottomBar, scroll)
  document.body.append(stage)
  Object.defineProperty(stage, 'clientHeight', { value: 900 })
  Object.defineProperty(scroll, 'clientHeight', { value: 600 })

  const enabled = ref(true)
  const canInterceptWheel = vi.fn(() => true)
  const overlay = scope.run(() => useMovieInfoOverlay({ enabled, stageRef: ref(stage), scrollRef: ref(scroll), canInterceptWheel }))
  assert(overlay)
  return { overlay, stage, scroll, video, bottomBar, control, enabled, canInterceptWheel }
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

function settleSpring() {
  vi.advanceTimersByTime(800)
}

beforeEach(() => {
  scope = effectScope()
  vi.useFakeTimers()
  setMotionPreference('standard')
})

afterEach(() => {
  scope.stop()
  setMotionPreference('system')
  vi.useRealTimers()
  Reflect.deleteProperty(document, 'fullscreenElement')
  document.body.replaceChildren()
})

describe('movie info overlay gestures', () => {
  it('separates expand and content scroll into two stages and unlocks after a gesture pause or fresh flick', () => {
    const { overlay, scroll, video, control } = mountOverlay()
    expect(overlay.progress.value).toBe(0)
    expect(overlay.visualProgress.value).toBe(0)
    expect(overlay.isVisible.value).toBe(false)
    expect(overlay.isEngaged.value).toBe(false)
    expect(wheel(control, -100)).toBe(false)

    expect(wheel(control, 11)).toBe(true)
    expect(overlay.phase.value.kind).toBe('lifting')
    expect(overlay.progress.value).toBeCloseTo(0.05)
    expect(overlay.isEngaged.value).toBe(true)
    expect(overlay.isVisible.value).toBe(true)
    expect(overlay.isInteractive.value).toBe(false)

    expect(wheel(video, 99)).toBe(true)
    expect(overlay.progress.value).toBeCloseTo(0.5)
    expect(overlay.isInteractive.value).toBe(true)
    vi.advanceTimersByTime(32)
    expect(overlay.visualProgress.value).toBeGreaterThan(0)
    expect(overlay.visualProgress.value).toBeLessThan(0.5)

    expect(wheel(video, 110)).toBe(true)
    expect(overlay.isOpen.value).toBe(true)
    expect(overlay.progress.value).toBe(1)

    for (const tail of [80, 60, 40, 20, 10]) {
      vi.advanceTimersByTime(20)
      expect(wheel(scroll, tail)).toBe(true)
      expect(scroll.scrollTop).toBe(0)
    }

    vi.advanceTimersByTime(420)
    expect(wheel(scroll, 60)).toBe(false)
    expect(wheel(video, 60)).toBe(true)
    expect(scroll.scrollTop).toBe(60)
    settleSpring()
    expect(overlay.visualProgress.value).toBe(1)
  })

  it('absorbs a full free-spin deceleration tail with constant delta and growing intervals, then unlocks on acceleration', () => {
    const { overlay, scroll, control } = mountOverlay()
    expect(wheel(control, 100)).toBe(true)
    vi.advanceTimersByTime(16)
    expect(wheel(control, 100)).toBe(true)
    vi.advanceTimersByTime(16)
    expect(wheel(control, 100)).toBe(true)
    expect(overlay.isOpen.value).toBe(true)

    for (const dt of [20, 30, 50, 80, 130, 200, 280]) {
      vi.advanceTimersByTime(dt)
      expect(wheel(scroll, 100)).toBe(true)
      expect(scroll.scrollTop).toBe(0)
    }

    vi.advanceTimersByTime(32)
    expect(wheel(scroll, 100)).toBe(false)
  })

  it('unlocks stage-2 content scroll on a smooth ramping second flick without raising the valley floor', () => {
    const { overlay, scroll, control } = mountOverlay()
    expect(wheel(control, 220)).toBe(true)
    expect(overlay.isOpen.value).toBe(true)

    for (const tail of [30, 18, 10, 6]) {
      vi.advanceTimersByTime(16)
      expect(wheel(scroll, tail)).toBe(true)
    }

    vi.advanceTimersByTime(16)
    expect(wheel(scroll, 8)).toBe(true)
    vi.advanceTimersByTime(16)
    expect(wheel(scroll, 11)).toBe(false)
  })

  it('unlocks stage-2 content scroll on a sharp downward acceleration without waiting for inertia to finish', () => {
    const { overlay, scroll, control } = mountOverlay()
    expect(wheel(control, 220)).toBe(true)
    expect(overlay.isOpen.value).toBe(true)

    vi.advanceTimersByTime(20)
    expect(wheel(scroll, 20)).toBe(true)
    vi.advanceTimersByTime(20)
    expect(wheel(scroll, 12)).toBe(true)

    vi.advanceTimersByTime(20)
    expect(wheel(scroll, 60)).toBe(false)
  })

  it('commits open decisively when a downward flick decays into an inertial tail during lifting', () => {
    const { overlay, scroll, control } = mountOverlay()
    for (const delta of [40, 36, 28, 18, 9, 5]) {
      expect(wheel(control, delta)).toBe(true)
      vi.advanceTimersByTime(16)
    }
    expect(overlay.isOpen.value).toBe(true)

    for (const tail of [4, 3, 2, 1, 1]) {
      expect(wheel(scroll, tail)).toBe(true)
      expect(scroll.scrollTop).toBe(0)
      vi.advanceTimersByTime(30)
    }
  })

  it('unlocks immediately on direction reversal during an inertial coast barrier', () => {
    const { overlay, scroll, control } = mountOverlay()
    expect(wheel(control, 220)).toBe(true)
    vi.advanceTimersByTime(16)
    expect(wheel(scroll, 40)).toBe(true)
    vi.advanceTimersByTime(16)
    expect(wheel(scroll, 24)).toBe(true)

    vi.advanceTimersByTime(16)
    expect(wheel(scroll, -44)).toBe(true)
    expect(overlay.phase.value.kind).toBe('lifting')
  })

  it.each([
    { delta: 65, destination: 'closed', progress: 0 },
    { delta: 66, destination: 'open', progress: 1 },
  ])('snaps to $destination when a $delta pixel lift stops', ({ delta, destination, progress }) => {
    const { overlay, scroll, control } = mountOverlay()
    expect(wheel(control, delta)).toBe(true)
    vi.advanceTimersByTime(79)
    expect(overlay.phase.value.kind).toBe('lifting')
    vi.advanceTimersByTime(1)
    expect(overlay.phase.value.kind).toBe(destination)
    expect(overlay.progress.value).toBe(progress)
    settleSpring()
    expect(overlay.visualProgress.value).toBe(progress)
    vi.advanceTimersByTime(240)
    expect(wheel(scroll, 20)).toBe(false)
    expect(overlay.phase.value.kind).toBe(destination)
  })

  it('opens and closes cleanly in one standard 100px mouse wheel notch', () => {
    const { overlay, scroll, control } = mountOverlay()
    expect(wheel(control, 100)).toBe(true)
    expect(overlay.phase.value.kind).toBe('lifting')
    vi.advanceTimersByTime(100)
    expect(overlay.isOpen.value).toBe(true)
    settleSpring()
    expect(overlay.visualProgress.value).toBe(1)

    expect(wheel(scroll, -100)).toBe(true)
    expect(overlay.phase.value.kind).toBe('lifting')
    vi.advanceTimersByTime(100)
    expect(overlay.phase.value.kind).toBe('closed')
    settleSpring()
    expect(overlay.visualProgress.value).toBe(0)
  })

  it.each([
    { closePath: 'immediate', closeDeltas: [-240], settleMs: 0, tailDeltas: [-80, -40, -24, -12, -4], pauseMs: 16 },
    { closePath: 'timeout', closeDeltas: [-130], settleMs: 80, tailDeltas: [-18, -12, -12, -4, -1], pauseMs: 460 },
    { closePath: 'deceleration', closeDeltas: [-80, -30, -18, -9], settleMs: 0, tailDeltas: [-6, -3, -1], pauseMs: 16 },
    { closePath: 'before the wheel peak', closeDeltas: [-20, -32, -48, -72, -96], settleMs: 0, tailDeltas: [-136, -232, -260, -196, -95, -40, -8], pauseMs: 16 },
  ])('shields player zoom from inertia after $closePath closing and allows a new wheel gesture', ({ closeDeltas, settleMs, tailDeltas, pauseMs }) => {
    const { overlay, scroll, video } = mountOverlay()
    const zoomInputs: number[] = []
    video.addEventListener('wheel', (event) => {
      if (!event.defaultPrevented)
        zoomInputs.push(event.deltaY)
    })
    overlay.open()
    settleSpring()

    for (const delta of closeDeltas) {
      vi.advanceTimersByTime(16)
      expect(wheel(scroll, delta)).toBe(true)
    }
    vi.advanceTimersByTime(settleMs)
    expect(overlay.phase.value.kind).toBe('closed')

    for (const [index, delta] of tailDeltas.entries()) {
      vi.advanceTimersByTime(16)
      wheel(video, delta, { cancelable: index !== 1 })
    }
    expect(zoomInputs).toEqual([])

    vi.advanceTimersByTime(pauseMs)
    wheel(video, -90)
    expect(zoomInputs).toEqual([-90])
  })

  it('commits a fast sub-threshold flick via velocity projection', () => {
    const { overlay, control } = mountOverlay()
    expect(wheel(control, 20)).toBe(true)
    vi.advanceTimersByTime(16)
    expect(wheel(control, 20)).toBe(true)
    vi.advanceTimersByTime(16)
    expect(wheel(control, 20)).toBe(true)
    expect(overlay.progress.value).toBeCloseTo(60 / 220)
    expect(overlay.progress.value).toBeLessThan(0.3)

    vi.advanceTimersByTime(100)
    expect(overlay.isOpen.value).toBe(true)
  })

  it('closes immediately without waiting 100ms when lifting pulls back to zero', () => {
    const { overlay, control } = mountOverlay()
    expect(wheel(control, 66)).toBe(true)
    expect(overlay.phase.value.kind).toBe('lifting')
    expect(wheel(control, -66)).toBe(true)
    expect(overlay.phase.value.kind).toBe('closed')
    expect(overlay.isEngaged.value).toBe(false)
  })

  it('reverses smoothly mid-open from current visualProgress and catches mid-close in flight', () => {
    const { overlay, scroll, control } = mountOverlay()
    overlay.open()
    vi.advanceTimersByTime(48)
    const midOpenVisual = overlay.visualProgress.value
    expect(midOpenVisual).toBeGreaterThan(0.1)
    expect(midOpenVisual).toBeLessThan(0.85)

    expect(wheel(scroll, -44)).toBe(true)
    expect(overlay.phase.value.kind).toBe('lifting')
    expect(overlay.progress.value).toBeCloseTo(midOpenVisual - 44 / 220, 4)

    overlay.close()
    expect(overlay.phase.value.kind).toBe('closed')
    expect(overlay.isEngaged.value).toBe(false)
    expect(overlay.isVisible.value).toBe(true)
    vi.advanceTimersByTime(32)
    const midCloseVisual = overlay.visualProgress.value
    expect(midCloseVisual).toBeGreaterThan(0.05)

    expect(wheel(control, 44)).toBe(true)
    expect(overlay.phase.value.kind).toBe('lifting')
    expect(overlay.progress.value).toBeCloseTo(midCloseVisual + 44 / 220, 4)
  })

  it('normalizes wheel deltas and handles rapid direction reversals', () => {
    const { overlay, control } = mountOverlay()
    expect(wheel(control, 5.5, { deltaMode: 1 })).toBe(true)
    expect(overlay.progress.value).toBeCloseTo(0.4)
    vi.advanceTimersByTime(16)
    expect(wheel(control, -22)).toBe(true)
    expect(overlay.progress.value).toBeCloseTo(0.3)
    vi.advanceTimersByTime(16)
    expect(wheel(control, 0.11, { deltaMode: 2 })).toBe(true)
    expect(overlay.progress.value).toBeCloseTo(0.6)
    vi.advanceTimersByTime(16)
    expect(wheel(control, -88)).toBe(true)
    expect(overlay.progress.value).toBeCloseTo(0.2)
    vi.advanceTimersByTime(100)
    expect(overlay.phase.value.kind).toBe('closed')
  })

  it('separates returning to top and collapsing into two stages, and collapses immediately when already resting at top', () => {
    const { overlay, scroll } = mountOverlay()
    overlay.open()
    settleSpring()

    scroll.scrollTop = 60
    expect(wheel(scroll, -60)).toBe(false)
    expect(overlay.isOpen.value).toBe(true)

    scroll.scrollTop = 0
    for (const tail of [-50, -40, -25, -12]) {
      vi.advanceTimersByTime(25)
      expect(wheel(scroll, tail)).toBe(true)
      expect(overlay.isOpen.value).toBe(true)
    }

    vi.advanceTimersByTime(25)
    expect(wheel(scroll, -60)).toBe(true)
    expect(overlay.phase.value.kind).toBe('lifting')
    expect(overlay.progress.value).toBeCloseTo(1 - 60 / 220)
    vi.advanceTimersByTime(16)
    expect(wheel(scroll, -80)).toBe(true)
    vi.advanceTimersByTime(100)
    expect(overlay.phase.value.kind).toBe('closed')
    settleSpring()
    expect(scroll.scrollTop).toBe(0)
  })

  it('forwards both downward and upward wheel from the backdrop into the scroll container', () => {
    const { overlay, scroll, video } = mountOverlay()
    overlay.open()
    settleSpring()
    scroll.scrollTop = 25

    expect(wheel(scroll, 40)).toBe(false)
    expect(wheel(video, 40)).toBe(true)
    expect(scroll.scrollTop).toBe(65)

    expect(wheel(video, -40)).toBe(true)
    expect(scroll.scrollTop).toBe(25)
    expect(overlay.isOpen.value).toBe(true)

    expect(wheel(video, -40)).toBe(true)
    expect(scroll.scrollTop).toBe(0)
    expect(overlay.isOpen.value).toBe(true)

    vi.advanceTimersByTime(420)
    expect(wheel(video, -100)).toBe(true)
    expect(overlay.phase.value.kind).toBe('lifting')
    vi.advanceTimersByTime(100)
    expect(overlay.phase.value.kind).toBe('closed')
  })

  it.each([
    ['data-ui-drawer-state', 'open'],
    ['data-ui-popup', ''],
    ['data-ui-popup-positioner', ''],
    ['role', 'menu'],
  ])('leaves wheel gestures inside %s="%s" untouched', (attribute, value) => {
    const { overlay, bottomBar } = mountOverlay()
    const surface = document.createElement('div')
    const control = document.createElement('button')
    surface.setAttribute(attribute, value)
    surface.append(control)
    bottomBar.append(surface)

    expect(wheel(control, 220)).toBe(false)
    expect(overlay.phase.value.kind).toBe('closed')
    overlay.open()
    expect(wheel(control, -220)).toBe(false)
    expect(overlay.isOpen.value).toBe(true)
  })

  it('lets independent scroll containers handle their own wheel gestures', () => {
    const { overlay, bottomBar, scroll } = mountOverlay()
    const independent = document.createElement('pre')
    const child = document.createElement('span')
    independent.style.overflowY = 'auto'
    Object.defineProperty(independent, 'scrollHeight', { value: 400 })
    Object.defineProperty(independent, 'clientHeight', { value: 160 })
    independent.append(child)
    bottomBar.append(independent)

    expect(wheel(child, 220)).toBe(false)
    expect(overlay.phase.value.kind).toBe('closed')
    overlay.open()
    scroll.append(independent)
    expect(wheel(child, -220)).toBe(false)
    expect(overlay.isOpen.value).toBe(true)
  })

  it('opens when scrolling down over transparent space in the control bar', () => {
    const { overlay, bottomBar, video } = mountOverlay()
    const controls = document.createElement('div')
    bottomBar.before(controls)
    controls.append(bottomBar)
    vi.spyOn(bottomBar, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 760, 1280, 40))

    const inside = { clientX: 40, clientY: 780 }
    expect(wheel(controls, 220, { ...inside, clientY: 740 })).toBe(false)
    expect(wheel(video, 220, inside)).toBe(false)
    expect(wheel(controls, 220, inside)).toBe(true)
    expect(overlay.isOpen.value).toBe(true)
  })

  it('ignores wheel events outside the stage, without an element target, with Ctrl or already handled', () => {
    const { overlay, control } = mountOverlay()
    const text = document.createTextNode('text')
    control.append(text)
    expect(wheel(document.body, 220)).toBe(false)
    expect(wheel(text, 220)).toBe(false)
    expect(wheel(control, 220, { ctrlKey: true })).toBe(false)
    control.addEventListener('wheel', event => event.preventDefault(), { once: true })
    expect(wheel(control, 220)).toBe(true)
    expect(overlay.phase.value.kind).toBe('closed')
  })

  it('defers to blocking dialogs and player overlays, while allowing a closed nonmodal drawer to finish leaving', () => {
    const { overlay, control, canInterceptWheel } = mountOverlay()
    const dialog = openDialog()
    overlay.open()
    expect(wheel(control, 220)).toBe(false)
    expect(overlay.phase.value.kind).toBe('closed')
    dialog.remove()

    canInterceptWheel.mockReturnValue(false)
    overlay.open()
    expect(wheel(control, 220)).toBe(false)
    expect(overlay.phase.value.kind).toBe('closed')
    canInterceptWheel.mockReturnValue(true)

    const closingDrawer = openDialog()
    closingDrawer.setAttribute('data-ui-drawer-modal', 'false')
    closingDrawer.setAttribute('data-ui-drawer-state', 'closing')
    expect(wheel(control, 220)).toBe(true)
    expect(overlay.isOpen.value).toBe(true)
  })

  it('lets an open dialog consume Escape and otherwise closes smoothly and resets scroll once settled', () => {
    const { overlay, scroll } = mountOverlay()
    overlay.open()
    settleSpring()
    scroll.scrollTop = 100
    const dialog = openDialog()
    expect(pressEscape()).toBe(false)
    expect(overlay.isOpen.value).toBe(true)
    dialog.remove()

    expect(pressEscape()).toBe(true)
    expect(overlay.phase.value.kind).toBe('closed')
    expect(overlay.isEngaged.value).toBe(false)
    expect(overlay.isVisible.value).toBe(true)
    expect(scroll.scrollTop).toBe(100)
    expect(pressEscape()).toBe(false)

    settleSpring()
    expect(overlay.visualProgress.value).toBe(0)
    expect(overlay.isVisible.value).toBe(false)
    expect(scroll.scrollTop).toBe(0)
  })

  it('jumps visualProgress immediately without rAF when reduced motion is enabled', () => {
    setMotionPreference('reduce')
    const { overlay, scroll } = mountOverlay()
    overlay.open()
    expect(overlay.visualProgress.value).toBe(1)
    scroll.scrollTop = 80
    overlay.close()
    expect(overlay.visualProgress.value).toBe(0)
    expect(scroll.scrollTop).toBe(0)
  })

  it('stays open across fullscreen changes and supports wheel and cue activation in fullscreen', () => {
    const { overlay, stage, scroll, control } = mountOverlay()
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: stage })
    document.dispatchEvent(new Event('fullscreenchange'))

    expect(wheel(control, 220)).toBe(true)
    expect(overlay.isOpen.value).toBe(true)
    settleSpring()
    scroll.scrollTop = 100
    scroll.dispatchEvent(new Event('scroll'))
    expect(overlay.scrollCover.value).toBeGreaterThan(0)

    document.dispatchEvent(new Event('fullscreenchange'))
    expect(overlay.isOpen.value).toBe(true)
    expect(scroll.scrollTop).toBe(100)

    overlay.close()
    settleSpring()
    expect(overlay.phase.value.kind).toBe('closed')
    overlay.open()
    expect(overlay.isOpen.value).toBe(true)
  })

  it('cancels pending snaps when disabled and ignores wheel and cue activation', () => {
    const { overlay, enabled, control } = mountOverlay()
    expect(wheel(control, 110)).toBe(true)
    enabled.value = false
    expect(overlay.phase.value.kind).toBe('closed')
    expect(overlay.visualProgress.value).toBe(0)
    expect(wheel(control, 220)).toBe(false)
    overlay.open()
    vi.advanceTimersByTime(100)
    expect(overlay.phase.value.kind).toBe('closed')
  })

  it('expands scrollCover as content scrolls and resets it after close settles', () => {
    const { overlay, scroll, control } = mountOverlay()
    overlay.open()
    settleSpring()
    expect(overlay.scrollCover.value).toBe(0)

    scroll.scrollTop = 60
    scroll.dispatchEvent(new Event('scroll'))
    expect(overlay.scrollCover.value).toBeGreaterThan(0.5)
    expect(overlay.scrollCover.value).toBeLessThan(1)

    scroll.scrollTop = 180
    scroll.dispatchEvent(new Event('scroll'))
    expect(overlay.scrollCover.value).toBe(1)

    scroll.scrollTop = 0
    scroll.dispatchEvent(new Event('scroll'))
    expect(overlay.scrollCover.value).toBe(0)

    expect(wheel(control, 120)).toBe(true)
    expect(scroll.scrollTop).toBe(120)
    expect(overlay.scrollCover.value).toBe(1)

    overlay.close()
    expect(overlay.scrollCover.value).toBe(1)
    settleSpring()
    expect(scroll.scrollTop).toBe(0)
    expect(overlay.scrollCover.value).toBe(0)
  })

  it('removes wheel listeners and cancels pending gesture timers and rAF at scope disposal', () => {
    const { overlay, control } = mountOverlay()
    expect(wheel(control, 110)).toBe(true)
    const visualAtDispose = overlay.visualProgress.value
    scope.stop()
    expect(wheel(control, 110)).toBe(false)
    vi.advanceTimersByTime(300)
    expect(overlay.progress.value).toBeCloseTo(0.5)
    expect(overlay.visualProgress.value).toBe(visualAtDispose)
  })
})
