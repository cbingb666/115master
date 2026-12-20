// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'
import GalleryTimeline from '../GalleryTimeline'

it('长廊轨道仅横拖时提交一次，单点与纵滑不跳转，键盘步进 5 秒', () => {
  const onSeek = vi.fn()
  const app = createApp(() => h(GalleryTimeline, { duration: 100, elapsed: 32, filename: 'coast.mp4', onSeek }))
  const host = document.createElement('div')
  app.mount(host)
  const slider = host.querySelector<HTMLElement>('[role=slider]')!
  slider.setPointerCapture = vi.fn()
  slider.getBoundingClientRect = () => new DOMRect(10, 0, 200, 16)
  function drag(x: number, y: number) {
    for (const type of ['pointerdown', 'pointermove', 'pointerup']) {
      const start = type === 'pointerdown'
      slider.dispatchEvent(new PointerEvent(type, {
        isPrimary: true,
        pointerId: 1,
        clientX: start ? 20 : x,
        clientY: start ? 5 : y,
      }))
    }
  }
  drag(20, 5)
  drag(24, 40)
  expect(onSeek).not.toHaveBeenCalled()
  drag(150, 4)
  expect(onSeek).toHaveBeenCalledExactlyOnceWith(70)
  for (const key of ['ArrowLeft', 'ArrowRight', 'Home', 'End'])
    slider.dispatchEvent(new KeyboardEvent('keydown', { key }))
  expect(onSeek.mock.calls.flat()).toEqual([70, 27, 37, 0, 100])
  app.unmount()
})

it('只在单指横拖进度时阻止惯性滚动，保留下一次封面点按', () => {
  const onSeek = vi.fn()
  const app = createApp(() => h(GalleryTimeline, { duration: 8, elapsed: 0, filename: 'coast.mp4', onSeek }))
  const host = document.createElement('div')
  app.mount(host)
  const slider = host.querySelector<HTMLElement>('[role=slider]')!
  slider.setPointerCapture = vi.fn()
  slider.getBoundingClientRect = () => new DOMRect(0, 0, 100, 16)
  function pointer(type: string, clientX = 18, clientY = 8) {
    slider.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', pointerId: 1, isPrimary: true, clientX, clientY }))
  }
  function move(touches = 1) {
    const event = Object.assign(new Event('touchmove', { cancelable: true, bubbles: true }), { touches: Array.from({ length: touches }) })
    slider.dispatchEvent(event)
    return event.defaultPrevented
  }

  pointer('pointerdown')
  pointer('pointermove', 19, 40)
  expect(move()).toBe(false)
  pointer('pointercancel')
  pointer('pointerdown')
  pointer('pointermove', 75)
  expect(move()).toBe(true)
  pointer('pointerup', 75)
  expect(onSeek).toHaveBeenCalledExactlyOnceWith(6)
  expect(move()).toBe(false)

  pointer('pointerdown')
  pointer('pointermove', 75)
  expect(move(2)).toBe(false)
  pointer('pointerup', 75)
  expect(onSeek).toHaveBeenCalledTimes(1)

  pointer('pointerdown')
  pointer('pointermove', 75)
  pointer('pointercancel')
  expect(move()).toBe(false)
  expect(onSeek).toHaveBeenCalledTimes(1)
  app.unmount()
})
