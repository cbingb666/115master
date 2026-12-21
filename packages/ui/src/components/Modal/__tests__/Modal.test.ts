// @vitest-environment jsdom

import { createModalService, Modal, ModalHost } from '@115master/ui'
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

async function mount(closeOnEscape = true) {
  const container = document.createElement('div')
  document.body.append(container)
  const open = ref(true)
  const close = vi.fn()
  const keydown = vi.fn()
  const app = createApp({
    setup: () => () => h(ModalHost, null, {
      default: () => h(Modal, {
        'open': open.value,
        'label': 'Edit name',
        closeOnEscape,
        'onUpdate:open': (value: boolean) => open.value = value,
        'onClose': close,
        'onKeydown': keydown,
      }, { default: () => h('input', { 'aria-label': 'Name', 'value': 'Draft' }) }),
    }),
  })
  apps.push(app)
  app.mount(container)
  await vi.waitFor(() => expect(container.querySelector('dialog')?.open).toBe(true))
  await nextTick()
  return { dialog: container.querySelector('dialog')!, input: container.querySelector('input')!, open, close, keydown }
}

it.each(['event', 'composition', 'keyCode'] as const)('keeps IME Escape available to the input using %s state', async (source) => {
  const modal = await mount()
  if (source !== 'event')
    modal.input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
  if (source === 'keyCode')
    modal.input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))

  const escape = new KeyboardEvent('keydown', {
    key: 'Escape',
    bubbles: true,
    cancelable: true,
    isComposing: source === 'event',
    keyCode: source === 'keyCode' ? 229 : 27,
  })
  modal.input.dispatchEvent(escape)
  await nextTick()
  expect(modal.open.value).toBe(true)
  expect(modal.input.value).toBe('Draft')
  expect(modal.close).not.toHaveBeenCalled()
  expect(modal.keydown).not.toHaveBeenCalled()
  expect(escape.defaultPrevented).toBe(false)

  modal.input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
  modal.dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
  expect(modal.open.value).toBe(true)
  modal.input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', bubbles: true }))
  modal.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  await nextTick()
  expect(modal.open.value).toBe(false)
  expect(modal.close).toHaveBeenCalledExactlyOnceWith('escape')
})

it('protects native cancellation through composition end even when the input stops bubbling', async () => {
  const modal = await mount()
  for (const type of ['compositionstart', 'compositionend', 'keydown'])
    modal.input.addEventListener(type, event => event.stopPropagation())

  modal.input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
  const composingCancel = new Event('cancel', { cancelable: true })
  modal.dialog.dispatchEvent(composingCancel)
  expect(composingCancel.defaultPrevented).toBe(true)
  expect(modal.open.value).toBe(true)

  modal.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  modal.input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
  modal.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, repeat: true }))
  const cancel = new Event('cancel', { cancelable: true })
  modal.dialog.dispatchEvent(cancel)
  await nextTick()
  expect(cancel.defaultPrevented).toBe(true)
  expect(modal.open.value).toBe(true)
  expect(modal.close).not.toHaveBeenCalled()

  modal.input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', bubbles: true }))
  modal.dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
  await nextTick()
  expect(modal.open.value).toBe(false)
  expect(modal.close).toHaveBeenCalledExactlyOnceWith('escape')
})

it('clears unfinished composition when reopened', async () => {
  const modal = await mount()
  modal.input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
  modal.open.value = false
  await vi.waitFor(() => expect(modal.dialog.open).toBe(false))
  modal.open.value = true
  await vi.waitFor(() => expect(modal.dialog.open).toBe(true))
  modal.dialog.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await nextTick()
  expect(modal.open.value).toBe(false)
  expect(modal.close).toHaveBeenCalledExactlyOnceWith('escape')
})

it('preserves the disabled Escape policy after composition', async () => {
  const modal = await mount(false)
  modal.input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
  modal.input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
  modal.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  modal.dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
  await nextTick()
  expect(modal.open.value).toBe(true)
  expect(modal.close).not.toHaveBeenCalled()
})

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

it('reports invalid render functions after render and closes a stack in LIFO order', async () => {
  const onError = vi.fn()
  const service = createModalService({
    messages: { confirm: 'OK', cancel: 'Cancel', inputLabel: 'Input', requiredError: 'Required' },
    onError,
  })
  const container = document.createElement('div')
  document.body.append(container)
  const app = createApp({ setup: () => () => h(ModalHost, { service }) })
  apps.push(app)
  expect(service.mounted).toBe(false)
  app.mount(container)
  expect(service.mounted).toBe(true)
  const invalid = service.open({ title: () => '' })
  await expect(invalid.closed).rejects.toThrow('accessible')
  expect(onError).toHaveBeenCalledOnce()
  const order: string[] = []
  const outcomes = []
  for (const label of ['first', 'second', 'third']) {
    const onOpened = vi.fn()
    const handle = service.open({ label, onOpened, keepPreviousVisible: true })
    outcomes.push(handle.closed.then(({ reason }) => order.push(`${label}:${reason}`)))
    await vi.waitFor(() => expect(onOpened).toHaveBeenCalledOnce())
  }
  service.closeAll()
  await Promise.all(outcomes)
  expect(order).toEqual(['third:close-all', 'second:close-all', 'first:close-all'])
  await nextTick()
  expect(container.querySelector('dialog')).toBeNull()
})

it('destroys a closing dialog immediately and preserves its first close reason', async () => {
  const service = createModalService({
    messages: { confirm: 'OK', cancel: 'Cancel', inputLabel: 'Input', requiredError: 'Required' },
    onError: (cause) => { throw cause },
  })
  const container = document.body.appendChild(document.createElement('div'))
  const app = createApp({ render: () => h(ModalHost, { service }) })
  apps.push(app)
  app.mount(container)
  const onOpened = vi.fn()
  const handle = service.open({ title: 'Move files', onOpened })
  await vi.waitFor(() => expect(onOpened).toHaveBeenCalledOnce())

  handle.close()
  handle.destroy()
  await nextTick()
  expect(container.querySelector('dialog')).toBeNull()
  await expect(handle.closed).resolves.toEqual({ reason: 'programmatic' })
})
