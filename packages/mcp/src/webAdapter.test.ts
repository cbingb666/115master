import { afterEach, expect, it, vi } from 'vitest'
import { adapter } from '../web/authAdapter.ts'

afterEach(() => vi.unstubAllGlobals())

it('cancels the local QR finalization request when its mode is abandoned', async () => {
  const controller = new AbortController()
  const fetch = vi.fn<typeof globalThis.fetch>((_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
  }))
  vi.stubGlobal('fetch', fetch)
  const result = adapter.loginQrcode('fixture-qr', controller.signal)
  controller.abort()
  expect(fetch.mock.calls[0]?.[1]?.signal).toBe(controller.signal)
  await expect(result).rejects.toMatchObject({ name: 'AbortError' })
})
