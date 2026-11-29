// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import { PopupHost } from '../../Popup/PopupHost'
import { Tooltip } from '../Tooltip'

const apps: ReturnType<typeof createApp>[] = []

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
})

it('shows a tooltip inside the modal that contains its trigger', async () => {
  const container = document.createElement('div')
  document.body.append(container)
  const app = createApp({
    render: () => h(PopupHost, null, {
      default: () => h('dialog', { 'data-ui-modal-root': '', 'open': true }, [
        h(Tooltip, { content: 'Refresh' }, {
          default: () => h('button', { type: 'button' }, 'Trigger'),
        }),
      ]),
    }),
  })
  apps.push(app)
  app.mount(container)

  const trigger = container.querySelector<HTMLButtonElement>('button')!
  trigger.click()
  await nextTick()

  expect(container.querySelector('[data-ui-modal-root] [role="tooltip"]')?.textContent).toBe('Refresh')
})

describe('tooltip dismissal', () => {
  it('closes on Escape when opened by clicking an enabled trigger', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const app = createApp({
      render: () => h(PopupHost, null, {
        default: () => h(Tooltip, { content: 'Details' }, {
          default: () => h('button', { type: 'button' }, 'Trigger'),
        }),
      }),
    })
    apps.push(app)
    app.mount(container)

    const trigger = container.querySelector<HTMLButtonElement>('button')!
    trigger.click()
    await nextTick()
    expect(container.querySelector('[role="tooltip"]')?.textContent).toContain('Details')

    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    trigger.dispatchEvent(escape)
    await nextTick()
    expect(escape.defaultPrevented).toBe(true)
    expect(container.querySelector('[role="tooltip"]')).toBeNull()
  })

  it('dismisses on outside click without swallowing it and leaves Escape unprevented', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const outsideClick = vi.fn()
    const app = createApp({
      render: () => h(PopupHost, null, {
        default: () => [
          h(Tooltip, { content: 'Details' }, {
            default: () => h('button', { type: 'button' }, 'Trigger'),
          }),
          h('button', { type: 'button', onClick: outsideClick }, 'Outside'),
        ],
      }),
    })
    apps.push(app)
    app.mount(container)

    const [trigger, outside] = [...container.querySelectorAll<HTMLButtonElement>('button')]
    trigger!.click()
    await nextTick()
    expect(container.querySelector('[role="tooltip"]')).not.toBeNull()

    outside!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }))
    outside!.click()
    await nextTick()
    expect(outsideClick).toHaveBeenCalledOnce()
    expect(container.querySelector('[role="tooltip"]')).toBeNull()

    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    outside!.dispatchEvent(escape)
    expect(escape.defaultPrevented).toBe(false)
  })

  it('dismisses when the clicked trigger becomes disabled so Escape is not intercepted', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    const disabled = ref(false)
    const app = createApp({
      render: () => h(PopupHost, null, {
        default: () => [
          h(Tooltip, { content: 'Go back' }, {
            default: () => h('button', {
              type: 'button',
              disabled: disabled.value,
              onClick: () => {
                disabled.value = true
              },
            }, 'Back'),
          }),
          h('button', { type: 'button' }, 'Other'),
        ],
      }),
    })
    apps.push(app)
    app.mount(container)

    const [back, other] = [...container.querySelectorAll<HTMLButtonElement>('button')]
    back!.click()
    await nextTick()
    expect(back!.disabled).toBe(true)
    expect(container.querySelector('[role="tooltip"]')).toBeNull()

    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    other!.dispatchEvent(escape)
    expect(escape.defaultPrevented).toBe(false)
  })
})
