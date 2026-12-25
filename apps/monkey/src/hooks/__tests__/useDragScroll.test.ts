// @vitest-environment jsdom
import type { DragScrollOptions } from '../useDragScroll'
import { describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, ref } from 'vue'
import { useDragScroll } from '../useDragScroll'

function dispatchPointer(
  target: EventTarget,
  type: string,
  clientX: number,
  options: { button?: number, pointerType?: string, pointerId?: number } = {},
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    button: options.button ?? 0,
  })
  Object.defineProperty(event, 'pointerType', { value: options.pointerType ?? 'mouse' })
  Object.defineProperty(event, 'pointerId', { value: options.pointerId ?? 1 })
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
      scrollLeft = value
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
    view.button.click()
    expect(view.click).not.toHaveBeenCalled()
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
})
