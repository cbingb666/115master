// @vitest-environment jsdom

import { Drawer, ModalHost, Popup, PopupHost, Tooltip } from '@115master/ui'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'

const apps: ReturnType<typeof createApp>[] = []

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
})

async function mount(kind: 'popup' | 'drawer' | 'tooltip') {
  const container = document.createElement('div')
  document.body.append(container)
  const open = ref(true)
  const close = vi.fn()
  const received = vi.fn()
  const app = createApp({
    setup() {
      const field = () => h('input', { 'aria-label': 'Draft', 'value': 'Draft', 'onKeydown': received })
      const props = () => ({
        'open': open.value,
        'aria-label': 'Edit draft',
        'onUpdate:open': (value: boolean) => open.value = value,
        'onClose': close,
      })
      return () => h(PopupHost, null, {
        default: () => h(ModalHost, null, {
          default: () => kind === 'tooltip'
            ? h(Tooltip, { content: 'Draft details' }, { default: field })
            : kind === 'popup'
              ? h(Popup, { ...props(), point: { x: 10, y: 10 } }, { default: field })
              : h(Drawer, { ...props(), modal: false }, { default: field }),
        }),
      })
    },
  })
  apps.push(app)
  app.mount(container)
  await vi.waitFor(() => expect(container.querySelector('input')).not.toBeNull())
  const input = container.querySelector('input')!
  input.focus()
  const present = () => kind === 'tooltip'
    ? !!container.querySelector('[role="tooltip"]')
    : kind === 'popup'
      ? !!container.querySelector('[data-ui-popup]')
      : !!container.querySelector('dialog')?.open
  await vi.waitFor(() => expect(present()).toBe(true))
  return { input, present, received, close }
}

it.each(['popup', 'drawer', 'tooltip'] as const)('%s keeps IME Escape available to the input and accepts the next normal Escape', async (kind) => {
  const view = await mount(kind)
  for (const source of ['event', 'composition', 'keyCode']) {
    if (source !== 'event')
      view.input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    if (source === 'keyCode')
      view.input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    const escape = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
      isComposing: source === 'event',
      keyCode: source === 'keyCode' ? 229 : 27,
    })
    view.received.mockClear()
    view.input.dispatchEvent(escape)
    await nextTick()
    expect(view.present()).toBe(true)
    expect(escape.defaultPrevented).toBe(false)
    expect(view.received).toHaveBeenCalledOnce()
    expect(view.input.value).toBe('Draft')
    expect(view.close).not.toHaveBeenCalled()
    view.input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    view.input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', bubbles: true }))
  }

  view.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  await vi.waitFor(() => expect(view.present()).toBe(false))
  if (kind !== 'tooltip')
    expect(view.close).toHaveBeenCalledExactlyOnceWith('escape')
})

it('does not let an unfinished composition in a removed input block another field', async () => {
  const view = await mount('drawer')
  view.input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
  view.input.remove()
  const outside = document.createElement('input')
  document.body.append(outside)
  outside.focus()
  outside.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  await vi.waitFor(() => expect(view.present()).toBe(false))
  expect(view.close).toHaveBeenCalledExactlyOnceWith('escape')
})
