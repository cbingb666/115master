// @vitest-environment jsdom
import type { DragScrollOptions } from '../useDragScroll'
import { describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, ref } from 'vue'
import { useDragScroll } from '../useDragScroll'

function dispatchPointer(
  target: EventTarget,
  type: string,
  clientX: number,
  options: { button?: number, pointerType?: string, pointerId?: number, time?: number, clientY?: number } = {},
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY: options.clientY,
    button: options.button ?? 0,
  })
  Object.defineProperty(event, 'pointerType', { value: options.pointerType ?? 'mouse' })
  Object.defineProperty(event, 'pointerId', { value: options.pointerId ?? 1 })
  if (options.time !== undefined)
    Object.defineProperty(event, 'timeStamp', { value: options.time })
  target.dispatchEvent(event)
}

async function mountTrack(options: DragScrollOptions = {}) {
  const root = document.createElement('div')
  document.body.append(root)
  const Host = defineComponent({
    setup() {
      const track = ref<HTMLElement | null>(null)
      useDragScroll(track, options)
      return () => h('div', { ref: track, class: 'track' }, [
        h('button', { type: 'button', class: 'thumb' }, [h('span', { class: 'inner' })]),
      ])
    },
  })
  const app = createApp(Host)
  app.mount(root)
  await Promise.resolve()
  const track = root.querySelector<HTMLElement>('.track')!
  const button = root.querySelector<HTMLButtonElement>('.thumb')!
  Object.defineProperty(track, 'scrollWidth', { configurable: true, value: 800 })
  Object.defineProperty(track, 'clientWidth', { configurable: true, value: 200 })
  let scrollLeft = 100
  Object.defineProperty(track, 'scrollLeft', {
    configurable: true,
    get: () => scrollLeft,
    set: (value) => {
      scrollLeft = Math.max(0, Math.min(600, value))
    },
  })
  const click = vi.fn()
  button.addEventListener('click', click)
  return {
    track,
    button,
    click,
    scrollLeft: () => scrollLeft,
    dispose: () => {
      app.unmount()
      root.remove()
    },
  }
}

describe('useDragScroll', () => {
  it('ignores interactive children by default and keeps their clicks working', async () => {
    const view = await mountTrack()
    dispatchPointer(view.button, 'pointerdown', 200)
    dispatchPointer(window, 'pointermove', 140)
    dispatchPointer(window, 'pointerup', 140)
    expect(view.scrollLeft()).toBe(100)
    view.button.click()
    expect(view.click).toHaveBeenCalledTimes(1)
    view.dispose()
  })

  it('drags from a button when interactive children are enabled and suppresses the follow-up click', async () => {
    const view = await mountTrack({ ignoreInteractive: false })
    dispatchPointer(view.button, 'pointerdown', 200)
    dispatchPointer(window, 'pointermove', 150)
    expect(view.scrollLeft()).toBe(150)
    dispatchPointer(window, 'pointerup', 150)
    view.button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
    expect(view.click).not.toHaveBeenCalled()
    view.button.click()
    expect(view.click).toHaveBeenCalledTimes(1)
    view.dispose()
  })

  it('only starts for the primary mouse button and ignores disabled targets', async () => {
    const view = await mountTrack({ ignoreInteractive: false })
    dispatchPointer(view.track, 'pointerdown', 200, { pointerType: 'touch' })
    dispatchPointer(window, 'pointermove', 150)
    dispatchPointer(window, 'pointerup', 150)
    dispatchPointer(view.track, 'pointerdown', 200, { button: 2 })
    dispatchPointer(window, 'pointermove', 150)
    dispatchPointer(window, 'pointerup', 150)
    expect(view.scrollLeft()).toBe(100)
    view.dispose()

    const disabled = await mountTrack({ enabled: () => false })
    dispatchPointer(disabled.track, 'pointerdown', 200)
    dispatchPointer(window, 'pointermove', 150)
    dispatchPointer(window, 'pointerup', 150)
    expect(disabled.scrollLeft()).toBe(100)
    disabled.dispose()
  })

  it('continues a flick with deceleration and lets a new press take over immediately', async () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] })
    const view = await mountTrack({ inertia: true, ignoreInteractive: false })
    try {
      dispatchPointer(view.button, 'pointerdown', 240, { time: 0 })
      dispatchPointer(window, 'pointermove', 210, { time: 15 })
      dispatchPointer(window, 'pointermove', 180, { time: 30 })
      dispatchPointer(window, 'pointerup', 180, { time: 32 })
      expect(view.scrollLeft()).toBe(160)
      vi.advanceTimersToNextFrame()
      const firstFrame = view.scrollLeft()
      expect(firstFrame).toBeGreaterThan(160)
      vi.advanceTimersToNextFrame()
      expect(view.scrollLeft() - firstFrame).toBeLessThan(firstFrame - 160)

      const interrupted = view.scrollLeft()
      dispatchPointer(view.track, 'pointerdown', 180, { time: 64 })
      vi.advanceTimersByTime(300)
      expect(view.scrollLeft()).toBe(interrupted)
      dispatchPointer(window, 'pointermove', 192, { time: 370 })
      expect(view.scrollLeft()).toBeCloseTo(interrupted - 12)
    }
    finally {
      view.dispose()
      vi.useRealTimers()
    }
  })

  it('stays still after a held release and stops flicking at the edge', async () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] })
    const view = await mountTrack({ inertia: true })
    try {
      dispatchPointer(view.track, 'pointerdown', 240, { time: 0 })
      dispatchPointer(window, 'pointermove', 195, { time: 24 })
      dispatchPointer(window, 'pointerup', 195, { time: 130 })
      vi.advanceTimersByTime(500)
      expect(view.scrollLeft()).toBe(145)

      dispatchPointer(view.track, 'pointerdown', 650, { time: 500 })
      dispatchPointer(window, 'pointermove', 225, { time: 650 })
      dispatchPointer(window, 'pointermove', 215, { time: 670 })
      dispatchPointer(window, 'pointerup', 215, { time: 672 })
      expect(view.scrollLeft()).toBe(580)
      vi.advanceTimersByTime(250)
      expect(view.scrollLeft()).toBe(600)
      view.track.scrollLeft = 500
      vi.advanceTimersByTime(250)
      expect(view.scrollLeft()).toBe(500)
    }
    finally {
      view.dispose()
      vi.useRealTimers()
    }
  })

  it.each([[25, 60], [30, 60], [60, 120], [120, 60], [240, 120]])(
    'keeps the flick distance consistent at %i Hz input and %i Hz frames',
    async (inputHz, frameHz) => {
      const frames = new Map<number, FrameRequestCallback>()
      let nextFrame = 0
      let now = 0
      const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
      vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
        frames.set(++nextFrame, callback)
        return nextFrame
      })
      vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
      const view = await mountTrack({ inertia: true })
      try {
        dispatchPointer(view.track, 'pointerdown', 400, { time: 0 })
        for (let i = 1; i <= inputHz / 5; i++) {
          now = i * 1000 / inputHz
          dispatchPointer(window, 'pointermove', 400 - now * 0.6, { time: now })
        }
        dispatchPointer(window, 'pointerup', 280, { time: now })
        expect(view.scrollLeft()).toBeCloseTo(220)
        let previous = view.scrollLeft()
        for (let i = 1; i <= frameHz; i++) {
          now = 200 + i * 1000 / frameHz
          for (const [id, callback] of [...frames]) {
            frames.delete(id)
            callback(now)
          }
          expect(view.scrollLeft()).toBeGreaterThanOrEqual(previous)
          previous = view.scrollLeft()
        }
        expect(view.scrollLeft()).toBeCloseTo(321, 0)
        expect(frames.size).toBe(0)
      }
      finally {
        view.dispose()
        clock.mockRestore()
        vi.unstubAllGlobals()
      }
    },
  )
})
