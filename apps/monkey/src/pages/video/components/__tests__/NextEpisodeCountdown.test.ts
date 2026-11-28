// @vitest-environment jsdom

import type { NextEpisodeInfo } from '../NextEpisodeCountdown'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import NextEpisodeCountdown from '../NextEpisodeCountdown'

const disposers: (() => void)[] = []

afterEach(() => {
  while (disposers.length)
    disposers.pop()?.()
  document.body.replaceChildren()
})

interface MountOptions {
  remaining?: number
  duration?: number
  nextEpisode?: NextEpisodeInfo
  autofocus?: boolean
  onCancel?: () => void
  onNext?: () => void
}

function mountCountdown(options: MountOptions = {}) {
  const host = document.createElement('div')
  document.body.append(host)
  const visible = ref(true)
  const onCancel = options.onCancel ?? vi.fn()
  const onNext = options.onNext ?? vi.fn()

  const app = createApp({
    setup: () => () => visible.value
      ? h(NextEpisodeCountdown, {
          remaining: options.remaining ?? 5,
          duration: options.duration ?? 5,
          nextEpisode: options.nextEpisode,
          autofocus: options.autofocus,
          onCancel,
          onNext,
        })
      : null,
  })
  app.mount(host)
  disposers.push(() => app.unmount())

  return { host, visible, onCancel, onNext }
}

describe('自动连播倒计时组件', () => {
  it('展示倒计时进度、下一集文件名与播放列表位置', () => {
    const { host } = mountCountdown({
      remaining: 4,
      duration: 5,
      nextEpisode: {
        title: '第02集 命运之夜.mp4',
        position: { current: 2, total: 12 },
      },
    })

    const progress = host.querySelector('[role="progressbar"][aria-label="自动播放下一集倒计时"]')
    expect(progress).not.toBeNull()
    expect(progress?.getAttribute('aria-valuenow')).toBe('4')
    expect(progress?.getAttribute('aria-valuemax')).toBe('5')
    expect(progress?.textContent).toContain('4')

    const status = host.querySelector('[role="status"]')
    expect(status?.textContent).toContain('即将播放下一集')
    expect(status?.textContent).toContain('2 / 12')
    expect(host.textContent).toContain('第02集 命运之夜.mp4')
  })

  it('缺少 nextEpisode 时仅显示简洁状态提示', () => {
    const { host } = mountCountdown({
      remaining: 3,
      duration: 5,
    })

    const progress = host.querySelector('[role="progressbar"][aria-label="自动播放下一集倒计时"]')
    expect(progress?.getAttribute('aria-valuenow')).toBe('3')
    expect(progress?.getAttribute('aria-valuemax')).toBe('5')

    const status = host.querySelector('[role="status"]')
    expect(status?.textContent?.trim()).toBe('即将播放下一集')
    expect(status?.textContent).not.toContain('/')
  })

  it('点击表盘或下一集按钮触发 next，点击取消或按 Escape 触发 cancel 且阻止键盘事件冒泡', () => {
    const parentKeydown = vi.fn()
    const parentKeyup = vi.fn()
    const { host, onNext, onCancel } = mountCountdown({
      remaining: 5,
      duration: 5,
      nextEpisode: {
        title: 'B.mp4',
        position: { current: 2, total: 2 },
      },
    })
    host.addEventListener('keydown', parentKeydown)
    host.addEventListener('keyup', parentKeyup)

    const dialButton = host.querySelector<HTMLButtonElement>('button[aria-label="立即播放下一集"]')
    const cancelButton = host.querySelector<HTMLButtonElement>('button[aria-label="取消自动播放"]')
    const nextButton = Array.from(host.querySelectorAll('button')).find(
      button => button.textContent?.trim() === '下一集',
    )

    expect(dialButton).not.toBeNull()
    expect(cancelButton).not.toBeNull()
    expect(nextButton).toBeDefined()

    dialButton!.click()
    nextButton!.click()
    expect(onNext).toHaveBeenCalledTimes(2)

    cancelButton!.click()
    expect(onCancel).toHaveBeenCalledTimes(1)

    const escapeEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    nextButton!.dispatchEvent(escapeEvent)
    nextButton!.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', bubbles: true }))
    expect(onCancel).toHaveBeenCalledTimes(2)
    expect(escapeEvent.defaultPrevented).toBe(true)
    expect(parentKeydown).not.toHaveBeenCalled()
    expect(parentKeyup).not.toHaveBeenCalled()
  })

  it('autofocus 在挂载时聚焦下一集按钮，并在卸载后恢复先前焦点', async () => {
    const trigger = document.createElement('button')
    trigger.textContent = '触发按钮'
    document.body.append(trigger)
    trigger.focus()
    expect(document.activeElement).toBe(trigger)

    const { host, visible } = mountCountdown({
      remaining: 5,
      duration: 5,
      autofocus: true,
      nextEpisode: { title: 'B.mp4' },
    })

    const nextButton = Array.from(host.querySelectorAll('button')).find(
      button => button.textContent?.trim() === '下一集',
    )
    expect(nextButton).toBeDefined()
    expect(document.activeElement).toBe(nextButton)

    visible.value = false
    await nextTick()
    expect(document.activeElement).toBe(trigger)
  })
})
