// @vitest-environment jsdom

import type { PlayerWarning } from '../SourceWarning'
import { PopupHost } from '@115master/ui'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import SourceWarning from '../SourceWarning'

const apps: ReturnType<typeof createApp>[] = []
afterEach(() => apps.splice(0).forEach(app => app.unmount()))

it('点击警告按钮后可同时查看播放恢复、字幕和音频问题', async () => {
  const warnings = ref<PlayerWarning[]>([])
  const host = document.createElement('div')
  const app = createApp({ setup: () => () => h(PopupHost, null, { default: () => h(SourceWarning, { warnings: warnings.value }) }) })
  apps.push(app)
  app.mount(host)
  expect(host.querySelector('button')).toBeNull()
  warnings.value = [{ kind: 'playback', message: '已切换到其他播放方式', cause: new Error('视频严重丢帧') }]
  await nextTick()
  const button = host.querySelector<HTMLButtonElement>('button[aria-label="查看播放警告"]')!
  expect(button).not.toBeNull()
  expect(host.textContent).not.toContain('已切换到其他播放方式')
  button.click()
  await nextTick()
  await nextTick()
  expect(host.textContent).toContain('已切换到其他播放方式')
  warnings.value = [...warnings.value, { kind: 'subtitle', message: '字幕渲染失败', cause: undefined }, { kind: 'audio', message: '音轨切换失败', cause: undefined }]
  await nextTick()
  expect(host.textContent).toContain('字幕渲染失败')
  expect(host.textContent).toContain('音轨切换失败')
  expect(button.getAttribute('aria-expanded')).toBe('true')
  button.click()
  await nextTick()
  expect(button.getAttribute('aria-expanded')).toBe('false')
  await vi.waitFor(() => expect(host.textContent).not.toContain('已切换到其他播放方式'))
  warnings.value = []
  await nextTick()
  expect(host.querySelector('button')).toBeNull()
})
