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

function makeScrollable(el: HTMLElement, options: { clientHeight?: number, scrollHeight?: number, overflowY?: string } = {}) {
  let scrollHeight = options.scrollHeight ?? 400
  const clientHeight = options.clientHeight ?? 100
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
    left: 0,
    top: 0,
    right: 200,
    bottom: clientHeight,
    width: 200,
    height: clientHeight,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  })
  return {
    setScrollHeight(value: number) {
      scrollHeight = value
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
  document.body.innerHTML = ''
  document.documentElement.removeAttribute('data-ui-overlay-scrollbars')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('installOverlayScrollbars', () => {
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
})
