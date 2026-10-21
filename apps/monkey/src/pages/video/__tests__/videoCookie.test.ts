// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest'
import { setVideoCookie } from '..'

const cookie = { name: 'auth', value: 'value', domain: '.115cdn.net', sameSite: 'no_restriction' as const }

afterEach(() => {
  document.body.replaceChildren()
  vi.useRealTimers()
})

it('cookie 桥无回应时超时并移除 iframe', async () => {
  vi.useFakeTimers()
  const pending = setVideoCookie(cookie)
  const result = expect(pending).rejects.toThrow('超时')
  await vi.advanceTimersByTimeAsync(10000)
  expect(document.querySelector('iframe')).toBeNull()
  await result
})

it('退出时中止 Cookie 请求并清理 iframe', async () => {
  const controller = new AbortController()
  const pending = setVideoCookie(cookie, controller.signal)
  const result = expect(pending).rejects.toThrow()
  controller.abort()
  expect(document.querySelector('iframe')).toBeNull()
  await result
})

it('仅接受当前 iframe 的回调，完成后不再响应消息', async () => {
  const pending = setVideoCookie(cookie)
  const iframe = document.querySelector('iframe')!
  const source = iframe.contentWindow!
  const message = (from: Window, data: unknown) => window.dispatchEvent(new MessageEvent('message', {
    origin: 'https://dl.115cdn.net',
    source: from,
    data,
  }))
  message(window, { event: 'set-cookies-callback' })
  expect(document.querySelector('iframe')).toBe(iframe)
  message(source, { event: 'set-cookies-callback' })
  await expect(pending).resolves.toBe('success')
  expect(document.querySelector('iframe')).toBeNull()
  const post = vi.spyOn(source, 'postMessage')
  message(source, { event: 'ready' })
  expect(post).not.toHaveBeenCalled()
})
