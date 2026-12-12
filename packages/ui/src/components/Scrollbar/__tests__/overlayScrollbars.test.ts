// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installOverlayScrollbars } from '../overlayScrollbars'

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = []
  observed = new Set<Element>()
  callback: ResizeObserverCallback

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback
    FakeResizeObserver.instances.push(this)
  }

  observe(target: Element) {
    this.observed.add(target)
  }

  unobserve(target: Element) {
    this.observed.delete(target)
  }

  disconnect() {
    this.observed.clear()
  }

  trigger() {
    this.callback([], this as unknown as ResizeObserver)
  }
}

interface ObserveRecord {
  target: Node
  options: MutationObserverInit
}

const frames = new Map<number, FrameRequestCallback>()
const mutationCalls: ObserveRecord[] = []
let nextFrame = 0
let cleanup: (() => void) | undefined

function runFrames() {
  const callbacks = [...frames.values()]
  frames.clear()
  callbacks.forEach(callback => callback(performance.now()))
}

function makeScrollable(
  el: HTMLElement,
  options: { clientHeight?: number, scrollHeight?: number, overflowY?: string, rect?: { left: number, top: number, width: number, height: number } } = {},
) {
  let scrollHeight = options.scrollHeight ?? 400
  const clientHeight = options.clientHeight ?? 100
  let rect = options.rect ?? { left: 0, top: 0, width: 200, height: clientHeight }
  el.style.overflowY = options.overflowY ?? 'auto'
  Object.defineProperties(el, {
    clientWidth: { configurable: true, value: 200 },
    scrollWidth: { configurable: true, value: 200 },
    clientHeight: { configurable: true, value: clientHeight },
    scrollHeight: { configurable: true, get: () => scrollHeight },
    offsetWidth: { configurable: true, value: 200 },
    offsetHeight: { configurable: true, value: clientHeight },
  })
  el.getClientRects = () => [el.getBoundingClientRect()] as unknown as DOMRectList
  el.getBoundingClientRect = () => ({
    left: rect.left,
    top: rect.top,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
    width: rect.width,
    height: rect.height,
    x: rect.left,
    y: rect.top,
    toJSON: () => ({}),
  })
  return {
    setScrollHeight(value: number) {
      scrollHeight = value
    },
    setRect(value: { left: number, top: number, width: number, height: number }) {
      rect = value
    },
  }
}

function pointerEvent(type: string, pointerType = 'mouse') {
  const event = new MouseEvent(type, { bubbles: true })
  Object.defineProperty(event, 'pointerType', { value: pointerType })
  return event
}

beforeEach(() => {
  FakeResizeObserver.instances = []
  mutationCalls.length = 0
  frames.clear()
  nextFrame = 0

  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  vi.stubGlobal('CSS', { supports: () => false })
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback)
    return nextFrame
  }))
  vi.stubGlobal('cancelAnimationFrame', vi.fn((id: number) => frames.delete(id)))

  const originalObserve = MutationObserver.prototype.observe
  vi.spyOn(MutationObserver.prototype, 'observe').mockImplementation(function (this: MutationObserver, target: Node, options?: MutationObserverInit) {
    mutationCalls.push({ target, options: options ?? {} })
    return originalObserve.call(this, target, options)
  })

  if (!('showPopover' in HTMLElement.prototype)) {
    Object.defineProperty(HTMLElement.prototype, 'showPopover', {
      configurable: true,
      value: vi.fn(),
    })
  }
  else {
    vi.spyOn(HTMLElement.prototype, 'showPopover').mockImplementation(() => {})
  }

  const originalMatches = Element.prototype.matches
  vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector: string) {
    if (selector.includes(':popover-open'))
      return false
    return originalMatches.call(this, selector)
  })
})

afterEach(() => {
  cleanup?.()
  cleanup = undefined
  vi.useRealTimers()
  document.body.innerHTML = ''
  document.documentElement.removeAttribute('data-ui-overlay-scrollbars')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('installOverlayScrollbars', () => {
  it('shows a scroll-only thumb on scroll and hides it while the pointer stays inside', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    cleanup = installOverlayScrollbars(document)
    const scroller = document.createElement('nav')
    scroller.setAttribute('data-ui-scrollbar-scroll-only', '')
    const item = document.createElement('button')
    scroller.append(item)
    document.body.append(scroller)
    const state = makeScrollable(scroller)
    const thumb = () => document.querySelector<HTMLElement>('[data-ui-scrollbar-track="y"] > div')

    item.dispatchEvent(pointerEvent('pointerover'))
    expect(thumb()).toBeNull()
    item.focus()
    expect(thumb()).toBeNull()

    scroller.scrollTop = 75
    scroller.dispatchEvent(new Event('scroll'))
    runFrames()
    expect(thumb()?.style.getPropertyValue('--ui-scrollbar-progress')).toBe('0.25')
    vi.advanceTimersByTime(500)
    scroller.scrollTop = 150
    scroller.dispatchEvent(new Event('scroll'))
    runFrames()
    vi.advanceTimersByTime(500)
    item.dispatchEvent(pointerEvent('pointerover'))
    expect(thumb()?.style.getPropertyValue('--ui-scrollbar-progress')).toBe('0.5')
    vi.advanceTimersByTime(250)
    expect(thumb()).toBeNull()

    state.setScrollHeight(scroller.clientHeight)
    item.dispatchEvent(pointerEvent('pointerover'))
    scroller.dispatchEvent(new Event('scroll'))
    expect(thumb()).toBeNull()
  })

  it('keeps a scroll-only thumb visible until the drag ends and the idle delay elapses', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    cleanup = installOverlayScrollbars(document)
    const scroller = document.createElement('div')
    scroller.setAttribute('data-ui-scrollbar-scroll-only', '')
    document.body.append(scroller)
    makeScrollable(scroller)
    scroller.dispatchEvent(pointerEvent('pointerover'))
    scroller.dispatchEvent(new Event('scroll'))
    const track = document.querySelector<HTMLElement>('[data-ui-scrollbar-track="y"]')!
    const thumb = track.querySelector('div')!
    track.getBoundingClientRect = () => new DOMRect(0, 0, 8, 100)
    thumb.getBoundingClientRect = () => new DOMRect(0, 0, 8, 25)
    thumb.setPointerCapture = vi.fn()
    thumb.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1 }))
    vi.advanceTimersByTime(1000)
    expect(thumb.isConnected).toBe(true)
    thumb.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: 1 }))
    vi.advanceTimersByTime(750)
    expect(thumb.isConnected).toBe(false)
  })

  it('observes direct children via ResizeObserver and shallow childList without subtree/characterData', async () => {
    cleanup = installOverlayScrollbars(document)
    const wrapper = document.createElement('div')
    const scroller = document.createElement('div')
    const firstChild = document.createElement('div')
    const nested = document.createElement('span')
    nested.textContent = 'initial'
    firstChild.append(nested)
    scroller.append(firstChild)
    wrapper.append(scroller)
    document.body.append(wrapper)
    const state = makeScrollable(scroller, { clientHeight: 100, scrollHeight: 400 })

    scroller.dispatchEvent(pointerEvent('pointerover'))

    const overlay = document.querySelector<HTMLElement>('[data-ui-scrollbar-overlay]')
    expect(overlay).not.toBeNull()
    expect(scroller.hasAttribute('data-ui-scrollbar-active')).toBe(true)

    const targetObserve = mutationCalls.find(call => call.target === scroller)
    expect(targetObserve?.options.childList).toBe(true)
    expect(targetObserve?.options.subtree).toBeFalsy()
    expect(targetObserve?.options.characterData).toBeFalsy()

    const observer = FakeResizeObserver.instances[0]
    expect(observer.observed.has(scroller)).toBe(true)
    expect(observer.observed.has(firstChild)).toBe(true)

    nested.textContent = 'updated'
    await Promise.resolve()
    expect(frames.size).toBe(0)

    const yThumb = overlay!.querySelector<HTMLElement>('[data-ui-scrollbar-track="y"] > div')!
    expect(yThumb.style.getPropertyValue('--ui-scrollbar-extent')).toBe('25%')
    state.setScrollHeight(200)
    observer.trigger()
    runFrames()
    expect(yThumb.style.getPropertyValue('--ui-scrollbar-extent')).toBe('50%')

    const secondChild = document.createElement('div')
    state.setScrollHeight(500)
    scroller.append(secondChild)
    await Promise.resolve()
    expect(observer.observed.has(secondChild)).toBe(true)
    runFrames()
    expect(yThumb.style.getPropertyValue('--ui-scrollbar-extent')).toBe('20%')

    firstChild.remove()
    await Promise.resolve()
    expect(observer.observed.has(firstChild)).toBe(false)
  })

  it('clears the overlay when the active scroller becomes inert or disconnected', async () => {
    cleanup = installOverlayScrollbars(document)
    const wrapper = document.createElement('div')
    const scroller = document.createElement('div')
    wrapper.append(scroller)
    document.body.append(wrapper)
    makeScrollable(scroller, { clientHeight: 100, scrollHeight: 400 })

    scroller.dispatchEvent(pointerEvent('pointerover'))
    expect(document.querySelector('[data-ui-scrollbar-overlay]')).not.toBeNull()

    scroller.setAttribute('inert', '')
    await Promise.resolve()
    runFrames()
    expect(document.querySelector('[data-ui-scrollbar-overlay]')).toBeNull()
    expect(scroller.hasAttribute('data-ui-scrollbar-active')).toBe(false)

    scroller.removeAttribute('inert')
    scroller.dispatchEvent(pointerEvent('pointerover'))
    expect(document.querySelector('[data-ui-scrollbar-overlay]')).not.toBeNull()

    scroller.remove()
    FakeResizeObserver.instances[0].trigger()
    runFrames()
    expect(document.querySelector('[data-ui-scrollbar-overlay]')).toBeNull()
  })

  it('realigns the overlay during and after ancestor CSS transitions and ignores descendant transitions', () => {
    cleanup = installOverlayScrollbars(document)
    const panel = document.createElement('div')
    const wrapper = document.createElement('div')
    const scroller = document.createElement('div')
    const child = document.createElement('button')
    scroller.append(child)
    wrapper.append(scroller)
    panel.append(wrapper)
    document.body.append(panel)

    const state = makeScrollable(scroller, {
      clientHeight: 100,
      scrollHeight: 400,
      rect: { left: 12, top: 16, width: 196, height: 98 },
    })

    let running = false
    const fakeTimeline = {} as DocumentTimeline
    Object.defineProperty(document, 'timeline', { configurable: true, value: fakeTimeline })
    panel.getAnimations = () => running
      ? [{
          playState: 'running',
          timeline: fakeTimeline,
          effect: { getComputedTiming: () => ({ activeDuration: 180 }) },
        } as unknown as Animation]
      : []

    scroller.dispatchEvent(pointerEvent('pointerover'))
    const overlay = document.querySelector<HTMLElement>('[data-ui-scrollbar-overlay]')!
    expect(overlay.style.left).toBe('12px')
    expect(overlay.style.top).toBe('16px')
    expect(overlay.style.width).toBe('196px')
    expect(overlay.style.height).toBe('98px')

    // Descendant transition must not schedule layout updates
    child.dispatchEvent(new Event('transitionrun', { bubbles: true }))
    child.dispatchEvent(new Event('transitionend', { bubbles: true }))
    expect(frames.size).toBe(0)

    // Ancestor starts transitioning: overlay tracks frame-by-frame while animation is running
    running = true
    state.setRect({ left: 6, top: 8, width: 198, height: 99 })
    panel.dispatchEvent(new Event('transitionrun', { bubbles: true }))
    expect(frames.size).toBe(1)
    runFrames()
    expect(overlay.style.left).toBe('6px')
    expect(overlay.style.top).toBe('8px')
    expect(overlay.style.width).toBe('198px')
    expect(overlay.style.height).toBe('99px')
    expect(frames.size).toBe(1)

    // Transition settles: overlay snaps to final rect and stops scheduling frames
    running = false
    state.setRect({ left: 0, top: 0, width: 200, height: 100 })
    panel.dispatchEvent(new Event('transitionend', { bubbles: true }))
    runFrames()
    expect(overlay.style.left).toBe('0px')
    expect(overlay.style.top).toBe('0px')
    expect(overlay.style.width).toBe('200px')
    expect(overlay.style.height).toBe('100px')
    expect(frames.size).toBe(0)
  })

  it('does not loop animation frames for infinite or non-document-timeline ancestor animations', () => {
    cleanup = installOverlayScrollbars(document)
    const panel = document.createElement('div')
    const scroller = document.createElement('div')
    panel.append(scroller)
    document.body.append(panel)
    makeScrollable(scroller)

    const fakeTimeline = {} as DocumentTimeline
    Object.defineProperty(document, 'timeline', { configurable: true, value: fakeTimeline })
    panel.getAnimations = () => [
      {
        playState: 'running',
        timeline: fakeTimeline,
        effect: { getComputedTiming: () => ({ activeDuration: Number.POSITIVE_INFINITY }) },
      } as unknown as Animation,
      {
        playState: 'running',
        timeline: {} as AnimationTimeline,
        effect: { getComputedTiming: () => ({ activeDuration: 100 }) },
      } as unknown as Animation,
    ]

    scroller.dispatchEvent(pointerEvent('pointerover'))
    expect(frames.size).toBe(0)
  })

  it('tracks an ancestor animation that is already running when revealed until animationend', () => {
    cleanup = installOverlayScrollbars(document)
    const drawer = document.createElement('div')
    const scroller = document.createElement('div')
    drawer.append(scroller)
    document.body.append(drawer)

    const state = makeScrollable(scroller, {
      clientHeight: 100,
      scrollHeight: 400,
      rect: { left: 100, top: 0, width: 200, height: 100 },
    })

    let running = true
    const fakeTimeline = {} as DocumentTimeline
    Object.defineProperty(document, 'timeline', { configurable: true, value: fakeTimeline })
    drawer.getAnimations = () => running
      ? [{
          playState: 'running',
          timeline: fakeTimeline,
          effect: { getComputedTiming: () => ({ activeDuration: 220 }) },
        } as unknown as Animation]
      : []

    scroller.dispatchEvent(pointerEvent('pointerover'))
    const overlay = document.querySelector<HTMLElement>('[data-ui-scrollbar-overlay]')!
    expect(overlay.style.left).toBe('100px')
    expect(frames.size).toBe(1)

    state.setRect({ left: 40, top: 0, width: 200, height: 100 })
    runFrames()
    expect(overlay.style.left).toBe('40px')
    expect(frames.size).toBe(1)

    running = false
    state.setRect({ left: 0, top: 0, width: 200, height: 100 })
    drawer.dispatchEvent(new Event('animationend', { bubbles: true }))
    runFrames()
    expect(overlay.style.left).toBe('0px')
    expect(frames.size).toBe(0)
  })

  it('clears immediately when a grandparent becomes inert and resets hover state', async () => {
    cleanup = installOverlayScrollbars(document)
    const visit = document.createElement('div')
    const layout = document.createElement('div')
    const scroller = document.createElement('div')
    layout.append(scroller)
    visit.append(layout)
    document.body.append(visit)
    makeScrollable(scroller, { clientHeight: 100, scrollHeight: 400 })

    scroller.dispatchEvent(pointerEvent('pointerover'))
    expect(document.querySelector('[data-ui-scrollbar-overlay]')).not.toBeNull()
    expect(scroller.hasAttribute('data-ui-scrollbar-active')).toBe(true)

    visit.setAttribute('inert', '')
    await Promise.resolve()
    expect(document.querySelector('[data-ui-scrollbar-overlay]')).toBeNull()
    expect(scroller.hasAttribute('data-ui-scrollbar-active')).toBe(false)
    expect(frames.size).toBe(0)
  })

  it('binds ScrollTimeline directly to the active scroller and reconciles silent scrollHeight changes on scroll', () => {
    const timelines: Array<{ source: Element | null | undefined, axis: string | undefined }> = []
    const cancelled: number[] = []
    class FakeScrollTimeline {
      source: Element | null | undefined
      axis: string | undefined

      constructor(options?: { source?: Element | null, axis?: string }) {
        this.source = options?.source
        this.axis = options?.axis
        timelines.push({ source: this.source, axis: this.axis })
      }
    }
    vi.stubGlobal('ScrollTimeline', FakeScrollTimeline)
    const originalAnimate = HTMLElement.prototype.animate
    let animId = 0
    Object.defineProperty(HTMLElement.prototype, 'animate', {
      configurable: true,
      value: vi.fn(() => {
        const id = ++animId
        return { cancel: () => cancelled.push(id) }
      }),
    })

    try {
      cleanup = installOverlayScrollbars(document)
      const first = document.createElement('div')
      const second = document.createElement('div')
      document.body.append(first, second)
      const firstState = makeScrollable(first, { clientHeight: 100, scrollHeight: 400 })
      makeScrollable(second, { clientHeight: 100, scrollHeight: 500 })

      first.dispatchEvent(pointerEvent('pointerover'))
      expect(timelines).toEqual([
        { source: first, axis: 'x' },
        { source: first, axis: 'y' },
      ])

      const yThumb = document.querySelector<HTMLElement>('[data-ui-scrollbar-track="y"] > div')!
      expect(yThumb.style.getPropertyValue('--ui-scrollbar-extent')).toBe('25%')

      // Unchanged scroll skips scheduling a frame under ScrollTimeline
      first.dispatchEvent(new Event('scroll'))
      expect(frames.size).toBe(0)

      // Silent scrollHeight change without ResizeObserver still reconciles on scroll
      firstState.setScrollHeight(200)
      first.dispatchEvent(new Event('scroll'))
      expect(frames.size).toBe(1)
      runFrames()
      expect(yThumb.style.getPropertyValue('--ui-scrollbar-extent')).toBe('50%')

      // Switching scroller cancels old animations and binds ScrollTimeline directly to the new target
      second.dispatchEvent(pointerEvent('pointerover'))
      expect(cancelled).toEqual([1, 2])
      expect(timelines.slice(2)).toEqual([
        { source: second, axis: 'x' },
        { source: second, axis: 'y' },
      ])
    }
    finally {
      if (originalAnimate)
        Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: originalAnimate })
      else
        Reflect.deleteProperty(HTMLElement.prototype, 'animate')
    }
  })
})
