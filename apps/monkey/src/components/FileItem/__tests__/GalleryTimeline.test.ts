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
