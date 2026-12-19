// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openLightbox } from '../openLightbox'

const slide = { kind: 'custom' as const, render: () => {} }
const animate = Element.prototype.animate
const { showModal, close } = HTMLDialogElement.prototype

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
  Element.prototype.animate = function () {
    const cancel = this.classList.contains('ui-lightbox__slide')
    return {
      get finished(): Promise<Animation> {
        return cancel ? Promise.reject(new DOMException('Cancelled', 'AbortError')) : Promise.resolve(this)
      },
      cancel() {},
      finish() {},
    } as Animation
  }
})

afterEach(() => {
  Element.prototype.animate = animate
  HTMLDialogElement.prototype.showModal = showModal
  HTMLDialogElement.prototype.close = close
  document.body.replaceChildren()
})

it('destroys exactly once if the closing animation is cancelled', async () => {
  const onDestroy = vi.fn()
  const viewer = openLightbox([slide], { onDestroy })
  viewer.close()
  await Promise.resolve()
  viewer.close()
  expect(onDestroy).toHaveBeenCalledOnce()
  expect(viewer.element.isConnected).toBe(false)
})

it('destroys when the dialog has lost its open attribute without a close event', () => {
  const onDestroy = vi.fn()
  const viewer = openLightbox([slide], { onDestroy })
  viewer.element.closest('dialog')!.removeAttribute('open')
  viewer.close()
  expect(onDestroy).toHaveBeenCalledOnce()
  expect(viewer.element.isConnected).toBe(false)
})

it('moves forward on PageDown and back on PageUp', () => {
  const viewer = openLightbox([slide, slide, slide], { transition: 'none', slideTransition: 'none', startIndex: 1 })
  viewer.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true }))
  expect(viewer.index).toBe(2)
  viewer.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true }))
  expect(viewer.index).toBe(1)
  viewer.destroy()
})

it('keeps the selected slide mounted when its index changes and retires it when removed', () => {
  const cleanup = vi.fn()
  const render = vi.fn(() => cleanup)
  const selected = { kind: 'custom' as const, render }
  const viewer = openLightbox([selected], { transition: 'none' })
  viewer.setSlides([slide, selected, slide], 1)
  expect(viewer.index).toBe(1)
  expect(viewer.element.querySelector('.ui-lightbox__counter')?.textContent).toBe('2/3')
  expect(render).toHaveBeenCalledOnce()
  expect(cleanup).not.toHaveBeenCalled()
  viewer.setSlides([slide, slide], 1)
  expect(cleanup).toHaveBeenCalledOnce()
  viewer.destroy()
})
