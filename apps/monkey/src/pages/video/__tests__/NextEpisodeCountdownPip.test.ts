// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref, Teleport } from 'vue'
import NextEpisodeCountdown from '../components/NextEpisodeCountdown'

const disposers: (() => void)[] = []
afterEach(() => disposers.splice(0).reverse().forEach(dispose => dispose()))

it('自动连播倒计时挂载到小窗时聚焦并恢复小窗内焦点', async () => {
  const iframe = document.createElement('iframe')
  document.body.append(iframe)
  const pipWindow = iframe.contentWindow!
  const pipDoc = pipWindow.document
  const trigger = pipDoc.createElement('button')
  const host = pipDoc.createElement('div')
  pipDoc.body.append(trigger, host)
  trigger.focus()
  const show = ref(true)
  const onCancel = vi.fn()
  const app = createApp({
    setup: () => () => show.value
      ? h(Teleport, { to: host }, [h(NextEpisodeCountdown, { remaining: 5, duration: 5, autofocus: true, onCancel })])
      : null,
  })
  app.mount(document.createElement('div'))
  disposers.push(() => {
    app.unmount()
    iframe.remove()
  })

  await nextTick()
  const nextBtn = Array.from(host.querySelectorAll('button')).find(btn => btn.textContent?.includes('下一集'))!
  expect(pipDoc.activeElement).toBe(nextBtn)
  nextBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  expect(onCancel).toHaveBeenCalledOnce()

  show.value = false
  await nextTick()
  expect(pipDoc.activeElement).toBe(trigger)
})
