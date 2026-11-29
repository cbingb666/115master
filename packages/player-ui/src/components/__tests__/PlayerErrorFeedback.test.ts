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

it('提供主操作时优先展示加速转码按钮并保留重试入口', () => {
  const host = document.createElement('div')
  const retry = vi.fn()
  const onAction = vi.fn()
  const app = createApp({
    setup: () => () => h(PlayerErrorFeedback, {
      error: new Error('未转码无法播放'),
      onRetry: retry,
      action: { label: '加速转码', description: '仍需转码', onClick: onAction },
    }),
  })
  app.mount(host)
  try {
    const buttons = Array.from(host.querySelectorAll('button'))
    expect(buttons.map(button => button.textContent?.trim())).toEqual(['加速转码', '重试'])
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('仍需转码')
    buttons[0]!.click()
    buttons[1]!.click()
    expect(onAction).toHaveBeenCalledOnce()
    expect(retry).toHaveBeenCalledOnce()
  }
  finally {
    app.unmount()
  }
})

it('宿主的主操作默认只显示按钮', () => {
  const host = document.createElement('div')
  const onAction = vi.fn()
  const app = createApp({
    setup: () => () => h(PlayerErrorFeedback, {
      error: new Error('会话已过期'),
      action: { label: '重新登录', onClick: onAction },
    }),
  })
  app.mount(host)
  try {
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('无法播放此视频')
    expect(host.querySelector('button')?.textContent?.trim()).toBe('重新登录')
    host.querySelector('button')?.click()
    expect(onAction).toHaveBeenCalledOnce()
  }
  finally {
    app.unmount()
  }
})
