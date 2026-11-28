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
  const remaining = ref(options.remaining ?? 5)
  const duration = ref(options.duration ?? 5)
  const nextEpisode = ref<NextEpisodeInfo | undefined>(options.nextEpisode)
  const onCancel = options.onCancel ?? vi.fn()
  const onNext = options.onNext ?? vi.fn()

  const app = createApp({
    setup: () => () => visible.value
      ? h(NextEpisodeCountdown, {
          remaining: remaining.value,
          duration: duration.value,
          nextEpisode: nextEpisode.value,
          autofocus: options.autofocus,
          onCancel,
          onNext,
        })
      : null,
  })
  app.mount(host)
  disposers.push(() => app.unmount())

  return { host, visible, remaining, duration, nextEpisode, onCancel, onNext }
}

function findNextButton(host: HTMLElement) {
  return Array.from(host.querySelectorAll('button')).find(
    button => button.textContent?.trim() === '下一集',
  )
}

function findRingCircle(host: HTMLElement) {
  return host.querySelector<SVGCircleElement>('circle[pathLength="100"]')
}

describe('自动连播倒计时组件', () => {
  it('展示独立进度条、完整屏幕阅读器状态、下一集文件名与播放列表位置', () => {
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
    expect(progress?.closest('button')).toBeNull()
    expect(progress?.getAttribute('aria-valuemin')).toBe('0')
    expect(progress?.getAttribute('aria-valuemax')).toBe('5')
    expect(progress?.getAttribute('aria-valuenow')).toBe('4')
    expect(progress?.getAttribute('aria-valuetext')).toBe('剩余 4 秒')
    expect(progress?.textContent?.trim()).toBe('4')

    const dialButton = host.querySelector<HTMLButtonElement>('button[title="立即播放下一集"]')
    expect(dialButton?.getAttribute('aria-label')).toBe('立即播放下一集，剩余 4 秒')
    expect(dialButton?.querySelector('span[aria-hidden="true"]')?.textContent?.trim()).toBe('4')

    const statuses = host.querySelectorAll('[role="status"]')
    expect(statuses).toHaveLength(1)
    expect(statuses[0].getAttribute('aria-live')).toBe('polite')
    expect(statuses[0].getAttribute('aria-atomic')).toBe('true')
    expect(statuses[0].textContent).toBe('即将播放下一集：第02集 命运之夜.mp4，第 2 项，共 12 项')

    const position = host.querySelector('[aria-label="第 2 项，共 12 项"]')
    expect(position?.textContent).toBe('2 / 12')
    expect(host.textContent).toContain('第02集 命运之夜.mp4')
  })

  it('缺少 nextEpisode 或标题为空白时降级为单行状态提示', () => {
    const missing = mountCountdown({
      remaining: 3,
      duration: 5,
    })

    const progress = missing.host.querySelector('[role="progressbar"][aria-label="自动播放下一集倒计时"]')
    expect(progress?.getAttribute('aria-valuenow')).toBe('3')
    expect(progress?.getAttribute('aria-valuemax')).toBe('5')

    const status = missing.host.querySelector('[role="status"]')
    expect(status?.textContent?.trim()).toBe('即将播放下一集')
    expect(missing.host.textContent).not.toContain('/')

    const blankTitle = mountCountdown({
      remaining: 3,
      duration: 5,
      nextEpisode: {
        title: '   ',
        position: { current: 2, total: 12 },
      },
    })

    const blankStatus = blankTitle.host.querySelector('[role="status"]')
    expect(blankStatus?.textContent).toBe('即将播放下一集')
    expect(blankTitle.host.textContent).not.toContain('2 / 12')
    expect(blankTitle.host.querySelector('p')?.textContent).toBe('即将播放下一集')
  })

  it('将零时长和越界剩余秒数安全钳制在有效范围', () => {
    const zeroDuration = mountCountdown({ remaining: 5, duration: 0 })
    const zeroProgress = zeroDuration.host.querySelector('[role="progressbar"]')
    const zeroRing = findRingCircle(zeroDuration.host)
    expect(zeroProgress?.getAttribute('aria-valuemin')).toBe('0')
    expect(zeroProgress?.getAttribute('aria-valuemax')).toBe('0')
    expect(zeroProgress?.getAttribute('aria-valuenow')).toBe('0')
    expect(zeroProgress?.getAttribute('aria-valuetext')).toBe('剩余 0 秒')
    expect(zeroRing?.style.getPropertyValue('--duration')).toBe('0s')
    expect(zeroRing?.style.getPropertyValue('--remaining')).toBe('0')
    expect(zeroRing?.className.baseVal).toContain('ringStatic')

    const underflow = mountCountdown({ remaining: -2, duration: 5 })
    expect(underflow.host.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('0')
    expect(underflow.host.querySelector('[role="progressbar"]')?.getAttribute('aria-valuetext')).toBe('剩余 0 秒')
    expect(findRingCircle(underflow.host)?.style.getPropertyValue('--remaining')).toBe('0')

    const overflow = mountCountdown({ remaining: 9, duration: 5 })
    expect(overflow.host.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('5')
    expect(overflow.host.querySelector('[role="progressbar"]')?.getAttribute('aria-valuetext')).toBe('剩余 5 秒')
    expect(findRingCircle(overflow.host)?.style.getPropertyValue('--remaining')).toBe('100')
  })

  it('remaining 响应式递减时同步更新 aria-valuenow 与 --remaining，且中途挂载通过 --delay 保留进度', async () => {
    const { host, remaining } = mountCountdown({ remaining: 5, duration: 5 })
    const progress = host.querySelector('[role="progressbar"]')
    const ring = findRingCircle(host)
    const dialButton = host.querySelector<HTMLButtonElement>('button[title="立即播放下一集"]')

    expect(progress?.getAttribute('aria-valuenow')).toBe('5')
    expect(ring?.style.getPropertyValue('--remaining')).toBe('100')
    expect(ring?.style.getPropertyValue('--delay')).toBe('0s')
    expect(dialButton?.getAttribute('aria-label')).toBe('立即播放下一集，剩余 5 秒')

    remaining.value = 3
    await nextTick()

    expect(progress?.getAttribute('aria-valuenow')).toBe('3')
    expect(progress?.getAttribute('aria-valuetext')).toBe('剩余 3 秒')
    expect(ring?.style.getPropertyValue('--remaining')).toBe('60')
    expect(ring?.style.getPropertyValue('--delay')).toBe('0s')
    expect(dialButton?.getAttribute('aria-label')).toBe('立即播放下一集，剩余 3 秒')

    const midMount = mountCountdown({ remaining: 2, duration: 5 })
    const midRing = findRingCircle(midMount.host)
    expect(midRing?.style.getPropertyValue('--duration')).toBe('5s')
    expect(midRing?.style.getPropertyValue('--delay')).toBe('-3s')
    expect(midRing?.style.getPropertyValue('--remaining')).toBe('40')
  })

  it('点击表盘或下一集按钮触发 next，dock 内非 Escape 按键仅阻止冒泡而不取消或阻止默认行为', () => {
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

    const dialButton = host.querySelector<HTMLButtonElement>('button[title="立即播放下一集"]')
    const cancelButton = host.querySelector<HTMLButtonElement>('button[aria-label="取消自动播放"]')
    const nextButton = findNextButton(host)

    expect(dialButton).not.toBeNull()
    expect(cancelButton).not.toBeNull()
    expect(nextButton).toBeDefined()

    dialButton!.click()
    nextButton!.click()
    expect(onNext).toHaveBeenCalledTimes(2)

    cancelButton!.click()
    expect(onCancel).toHaveBeenCalledTimes(1)

    const spaceEvent = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
    nextButton!.dispatchEvent(spaceEvent)
    nextButton!.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }))
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(spaceEvent.defaultPrevented).toBe(false)
    expect(parentKeydown).not.toHaveBeenCalled()
    expect(parentKeyup).not.toHaveBeenCalled()

    const escapeEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    nextButton!.dispatchEvent(escapeEvent)
    nextButton!.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', bubbles: true }))
    expect(onCancel).toHaveBeenCalledTimes(2)
    expect(escapeEvent.defaultPrevented).toBe(true)
    expect(parentKeydown).not.toHaveBeenCalled()
    expect(parentKeyup).not.toHaveBeenCalled()
  })

  it('文档级 Escape 在焦点位于 dock 外时也可取消，并避让可编辑控件与已打开的 dialog', async () => {
    const { visible, onCancel } = mountCountdown({ remaining: 5, duration: 5 })

    const outsideButton = document.createElement('button')
    const input = document.createElement('input')
    const editable = document.createElement('div')
    editable.setAttribute('contenteditable', 'true')
    const dialog = document.createElement('dialog')
    document.body.append(outsideButton, input, editable, dialog)

    const inputEscape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    input.dispatchEvent(inputEscape)
    expect(onCancel).not.toHaveBeenCalled()
    expect(inputEscape.defaultPrevented).toBe(false)

    const editableEscape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    editable.dispatchEvent(editableEscape)
    expect(onCancel).not.toHaveBeenCalled()
    expect(editableEscape.defaultPrevented).toBe(false)

    dialog.setAttribute('open', '')
    const dialogEscape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    outsideButton.dispatchEvent(dialogEscape)
    expect(onCancel).not.toHaveBeenCalled()
    expect(dialogEscape.defaultPrevented).toBe(false)

    dialog.removeAttribute('open')
    const preventedEscape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    preventedEscape.preventDefault()
    outsideButton.dispatchEvent(preventedEscape)
    expect(onCancel).not.toHaveBeenCalled()

    const outsideEscape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    outsideButton.dispatchEvent(outsideEscape)
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(outsideEscape.defaultPrevented).toBe(true)

    visible.value = false
    await nextTick()
    outsideButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('仅在下一集按钮持有焦点时展示 Enter 快捷键提示', async () => {
    const { host } = mountCountdown({
      remaining: 5,
      duration: 5,
      autofocus: false,
      nextEpisode: { title: 'B.mp4' },
    })

    const nextButton = findNextButton(host)!
    const cancelButton = host.querySelector<HTMLButtonElement>('button[aria-label="取消自动播放"]')!
    const hints = () => Array.from(host.querySelectorAll('kbd')).map(node => node.textContent)

    expect(hints()).toEqual(['Esc'])

    nextButton.focus()
    await nextTick()
    expect(hints()).toEqual(['Esc', 'Enter'])

    cancelButton.focus()
    await nextTick()
    expect(hints()).toEqual(['Esc'])
  })

  it('autofocus 控制初始聚焦与卸载恢复边界', async () => {
    const trigger = document.createElement('button')
    trigger.textContent = '触发按钮'
    document.body.append(trigger)
    trigger.focus()

    const noAuto = mountCountdown({
      remaining: 5,
      duration: 5,
      autofocus: false,
      nextEpisode: { title: 'B.mp4' },
    })
    expect(document.activeElement).toBe(trigger)
    noAuto.visible.value = false
    await nextTick()

    const autoRestore = mountCountdown({
      remaining: 5,
      duration: 5,
      autofocus: true,
      nextEpisode: { title: 'B.mp4' },
    })
    const nextButton = findNextButton(autoRestore.host)
    expect(nextButton).toBeDefined()
    expect(document.activeElement).toBe(nextButton)
    await nextTick()
    expect(Array.from(autoRestore.host.querySelectorAll('kbd')).map(node => node.textContent)).toEqual(['Esc', 'Enter'])

    autoRestore.visible.value = false
    await nextTick()
    expect(document.activeElement).toBe(trigger)

    const outside = document.createElement('button')
    outside.textContent = '外部按钮'
    document.body.append(outside)
    const movedOutside = mountCountdown({
      remaining: 5,
      duration: 5,
      autofocus: true,
    })
    outside.focus()
    movedOutside.visible.value = false
    await nextTick()
    expect(document.activeElement).toBe(outside)

    trigger.focus()
    const disconnectedPrev = mountCountdown({
      remaining: 5,
      duration: 5,
      autofocus: true,
    })
    trigger.remove()
    disconnectedPrev.visible.value = false
    await nextTick()
    expect(document.activeElement).not.toBe(trigger)
  })
})
