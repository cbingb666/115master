// @vitest-environment jsdom

import { createModalService, ModalHost, Popup, PopupHost } from '@115master/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'

const apps: ReturnType<typeof createApp>[] = []

beforeEach(() => {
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

function createService() {
  return createModalService({
    messages: {
      confirm: '确认',
      cancel: '取消',
      inputLabel: '输入',
      requiredError: '必填',
    },
    onError: () => {},
  })
}

describe('popup with ModalHost', () => {
  it('defers Escape and outside clicks to an active modal outside the popup and resumes afterward', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const service = createService()
    const popupOpen = ref(true)
    const popupClose = vi.fn()
    const confirm = vi.fn()
    const app = createApp({
      setup: () => () => h(PopupHost, null, {
        default: () => h(ModalHost, { service }, {
          default: () => h(Popup, {
            'open': popupOpen.value,
            'point': { x: 16, y: 16 },
            'aria-label': 'Filter panel',
            'onUpdate:open': (value: boolean) => popupOpen.value = value,
            'onClose': popupClose,
          }, {
            default: () => h('div', 'Draft content'),
          }),
        }),
      }),
    })
    apps.push(app)
    app.mount(container)
    await vi.waitFor(() => expect(container.querySelector('[data-ui-popup]')).not.toBeNull())

    const handle = service.open({
      title: 'Edit tag',
      content: () => h('input', { 'aria-label': 'Tag name', 'value': 'Movie' }),
      onConfirm: confirm,
    })
    await vi.waitFor(() => expect(container.querySelector('dialog')?.open).toBe(true))
    await nextTick()

    const confirmButton = [...container.querySelectorAll('dialog button')]
      .find(button => button.textContent?.includes('确认')) as HTMLButtonElement | undefined
    if (!confirmButton)
      throw new Error('确认按钮未渲染')

    confirmButton.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1 }))
    confirmButton.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 1 }))
    confirmButton.click()
    await handle.closed
    await nextTick()

    expect(confirm).toHaveBeenCalledOnce()
    expect(popupOpen.value).toBe(true)
    expect(popupClose).not.toHaveBeenCalled()

    const escapeHandle = service.open({
      title: 'Delete tag',
      content: 'Confirm delete?',
    })
    await vi.waitFor(() => expect(container.querySelector('dialog')?.open).toBe(true))
    await nextTick()

    const dialog = container.querySelector('dialog')!
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await escapeHandle.closed
    await nextTick()

    expect(popupOpen.value).toBe(true)
    expect(popupClose).not.toHaveBeenCalled()

    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await nextTick()

    expect(popupOpen.value).toBe(false)
    expect(popupClose).toHaveBeenCalledExactlyOnceWith('escape')
  })

  it('keeps handling Escape and outside clicks when the popup is teleported inside the active modal', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const service = createService()
    const menuOpen = ref(false)
    const menuClose = vi.fn()
    const target = ref<HTMLElement>()
    const app = createApp({
      setup: () => () => h(PopupHost, null, {
        default: () => h(ModalHost, { service }, {
          default: () => h(Popup, {
            'open': menuOpen.value,
            'point': { x: 20, y: 20 },
            'to': target.value,
            'aria-label': 'Row actions',
            'onUpdate:open': (value: boolean) => menuOpen.value = value,
            'onClose': menuClose,
          }, {
            default: () => h('button', { type: 'button' }, '编辑'),
          }),
        }),
      }),
    })
    apps.push(app)
    app.mount(container)

    service.open({
      title: 'Tag files',
      content: () => h('div', { class: 'modal-body' }, 'Body'),
    })
    await vi.waitFor(() => expect(container.querySelector('dialog')?.open).toBe(true))
    const dialog = container.querySelector('dialog')!
    target.value = dialog
    menuOpen.value = true
    await vi.waitFor(() => expect(dialog.querySelector('[data-ui-popup]')).not.toBeNull())

    const popup = dialog.querySelector<HTMLElement>('[data-ui-popup]')!
    popup.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await nextTick()

    expect(menuOpen.value).toBe(false)
    expect(menuClose).toHaveBeenCalledExactlyOnceWith('escape')
    expect(dialog.open).toBe(true)
  })
})
