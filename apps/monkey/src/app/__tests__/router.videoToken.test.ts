// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://dl.115cdn.net/video/token"}

import { expect, it } from 'vitest'

it('保留 CDN 原画授权页的地址', async () => {
  await import('../router')

  expect(window.location.href).toBe('https://dl.115cdn.net/video/token')
})
