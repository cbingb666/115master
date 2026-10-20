// @vitest-environment jsdom

import { PopupHost } from '@115master/ui'
import { afterEach, expect, it } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import SourceWarning from '../SourceWarning.vue'

const apps: ReturnType<typeof createApp>[] = []
afterEach(() => apps.splice(0).forEach(app => app.unmount()))

it('仅在发生降级后显示警告，点击后才展示提示，再次点击收起', async () => {
  const warning = ref('')
  const host = document.createElement('div')
  const app = createApp({ setup: () => () => h(PopupHost, null, { default: () => h(SourceWarning, { warning: warning.value }) }) })
  apps.push(app)
  app.mount(host)
  expect(host.querySelector('button')).toBeNull()
  warning.value = '检测到视频严重丢帧'
  await nextTick()
  const button = host.querySelector<HTMLButtonElement>('button[aria-label="查看播放降级提示"]')!
  expect(button).not.toBeNull()
  expect(host.textContent).not.toContain(warning.value)
  button.click()
  await nextTick()
  await nextTick()
  expect(host.textContent).toContain(warning.value)
  expect(button.getAttribute('aria-expanded')).toBe('true')
  button.click()
  await nextTick()
  expect(host.textContent).not.toContain(warning.value)
  warning.value = ''
  await nextTick()
  expect(host.querySelector('button')).toBeNull()
})
