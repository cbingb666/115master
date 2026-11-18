// @vitest-environment jsdom

import { expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'
import PlayerErrorFeedback from '../PlayerErrorFeedback'

it('终态错误显示在播放器内，可展开详情并重试', () => {
  const host = document.createElement('div')
  const retry = vi.fn()
  const error = new Error('无法加载媒体')
  const app = createApp({ setup: () => () => h(PlayerErrorFeedback, { error, onRetry: retry }) })
  app.mount(host)
  try {
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('无法播放此视频')
    const details = host.querySelector('details')
    const playerShortcut = vi.fn((event: Event) => event.preventDefault())
    host.addEventListener('keydown', playerShortcut)
    host.addEventListener('keyup', playerShortcut)
    for (const control of host.querySelectorAll('summary, button')) {
      for (const type of ['keydown', 'keyup']) {
        const space = new KeyboardEvent(type, { code: 'Space', key: ' ', bubbles: true, cancelable: true })
        expect(control.dispatchEvent(space)).toBe(true)
      }
    }
    expect(playerShortcut).not.toHaveBeenCalled()
    expect(details?.open).toBe(false)
    details?.querySelector('summary')?.click()
    expect(details?.open).toBe(true)
    expect(details?.querySelector('pre')?.textContent).toContain(error.message)
    details?.querySelector('summary')?.click()
    expect(details?.open).toBe(false)
    expect(host.querySelector('[role="alert"]')).not.toBeNull()
    host.querySelector('button')?.click()
    expect(retry).toHaveBeenCalledOnce()
  }
  finally {
    app.unmount()
  }
})
