// @vitest-environment jsdom

import { PopupHost } from '@115master/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { I } from '@/icons'
import { actionIcon } from '@/utils/action'
import ActionBar from '../ActionBar'

const apps: ReturnType<typeof createApp>[] = []

beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = () => {}
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.innerHTML = ''
})

describe('actionBar', () => {
  it('uses the shared Tooltip for action labels', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const app = createApp({
      setup: () => () => h(PopupHost, null, {
        default: () => h(ActionBar, {
          groups: [[{
            id: 'download',
            label: '下载',
            leading: actionIcon(I.DOWNLOAD),
            onSelect: () => {},
          }]],
        }),
      }),
    })
    app.mount(host)
    apps.push(app)

    const button = host.querySelector('button')
    button?.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    await nextTick()

    const tooltip = document.body.querySelector('[data-ui-tooltip]')

    expect(button).not.toBeNull()
    expect(tooltip).not.toBeNull()
    expect(tooltip?.textContent).toContain('下载')
    expect(button?.getAttribute('aria-describedby')).toBe(tooltip?.id)
  })

  it('异步操作进行中禁用按钮并阻止重复点击', async () => {
    let finish!: () => void
    const onSelect = vi.fn(() => new Promise<void>(resolve => finish = resolve))
    const host = document.createElement('div')
    document.body.append(host)
    const app = createApp({
      setup: () => () => h(PopupHost, null, {
        default: () => h(ActionBar, {
          groups: [[{
            id: 'delete',
            label: '删除',
            leading: actionIcon(I.DELETE),
            onSelect,
          }]],
        }),
      }),
    })
    app.mount(host)
    apps.push(app)

    const button = host.querySelector<HTMLButtonElement>('button')!
    button.click()
    await nextTick()
    expect(button.disabled).toBe(true)
    button.click()
    expect(onSelect).toHaveBeenCalledTimes(1)

    finish()
    await Promise.resolve()
    await nextTick()
    expect(button.disabled).toBe(false)
  })
})
