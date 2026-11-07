// @vitest-environment jsdom

import { Modal, ModalHost } from '@115master/ui'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'

const apps: ReturnType<typeof createApp>[] = []

beforeEach(() => {
  // jsdom does not implement the native dialog top layer.
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: {
      configurable: true,
      value(this: HTMLDialogElement) { this.open = true },
    },
    close: {
      configurable: true,
      value(this: HTMLDialogElement) { this.open = false },
    },
  })
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
})

async function mount() {
  const container = document.createElement('div')
  document.body.append(container)
  const open = ref(true)
  const close = vi.fn()
  const app = createApp({
    setup: () => () => h(ModalHost, null, {
      default: () => h(Modal, {
        'open': open.value,
        'label': 'Edit name',
        'onUpdate:open': (value: boolean) => open.value = value,
        'onClose': close,
      }, { default: () => h('input', { 'aria-label': 'Name', 'value': 'Draft' }) }),
    }),
  })
  apps.push(app)
  app.mount(container)
  await vi.waitFor(() => expect(container.querySelector('dialog')?.open).toBe(true))
  await nextTick()
  return { dialog: container.querySelector('dialog')!, input: container.querySelector('input')!, open, close }
}

function pointer(target: Element, type: string) {
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1 }))
}

it.each(['inside-out', 'outside-in', 'cancelled'] as const)('ignores a %s gesture and accepts the next backdrop click', async (gesture) => {
  const modal = await mount()
  pointer(gesture === 'inside-out' ? modal.input : modal.dialog, 'pointerdown')
  pointer(gesture === 'outside-in' ? modal.input : modal.dialog, gesture === 'cancelled' ? 'pointercancel' : 'pointerup')
  modal.dialog.click()
  await nextTick()
  expect(modal.open.value).toBe(true)
  expect(modal.input.value).toBe('Draft')
  expect(modal.close).not.toHaveBeenCalled()

  pointer(modal.dialog, 'pointerdown')
  pointer(modal.dialog, 'pointerup')
  modal.dialog.click()
  await nextTick()
  expect(modal.open.value).toBe(false)
  expect(modal.close).toHaveBeenCalledExactlyOnceWith('backdrop')
})

it('discards an unfinished backdrop gesture when reopened', async () => {
  const modal = await mount()
  pointer(modal.dialog, 'pointerdown')
  modal.open.value = false
  await vi.waitFor(() => expect(modal.dialog.open).toBe(false))
  modal.open.value = true
  await vi.waitFor(() => expect(modal.dialog.open).toBe(true))
  pointer(modal.dialog, 'pointerup')
  modal.dialog.click()
  await nextTick()
  expect(modal.open.value).toBe(true)
  expect(modal.close).not.toHaveBeenCalled()
})

it('reopens when closing is interrupted', async () => {
  const modal = await mount()
  modal.dialog.style.transitionDuration = '300ms'
  modal.dialog.style.transitionDelay = '0ms'
  modal.open.value = false
  await vi.waitFor(() => expect(modal.dialog.dataset.uiModalState).toBe('closing'))
  modal.open.value = true
  await vi.waitFor(() => expect(modal.dialog.dataset.uiModalState).toBe('open'))
  expect(modal.dialog.open).toBe(true)
  expect(modal.input.value).toBe('Draft')
  modal.open.value = false
  await vi.waitFor(() => expect(modal.dialog.open).toBe(false))
})
