import type { IRequest } from '@115master/shared'
import { expect, it, vi } from 'vitest'
import { UserApiClient } from '../clients/user/client.ts'
import { Crypto115 } from '../core/crypto.ts'

it('账号核验可静默接收失效错误，普通调用仍通知全局处理器', async () => {
  const get = vi.fn(async () => new Response(null, { status: 401 }))
  const request: IRequest = { get, post: vi.fn(), request: vi.fn() }
  const onError = vi.fn()
  const client = new UserApiClient({ fetchRequest: request, proApiRequest: request, crypto115: new Crypto115(), onError })

  await expect(client.getUserAq({}, { silentGlobalError: true })).rejects.toMatchObject({ action: 'relogin' })
  expect(onError).not.toHaveBeenCalled()
  await expect(client.getUserAq()).rejects.toMatchObject({ action: 'relogin' })
  expect(onError).toHaveBeenCalledOnce()
})

it('账号核验传递取消信号，已取消的 401 不触发全局登录', async () => {
  const controller = new AbortController()
  const get = vi.fn(async () => {
    controller.abort()
    return new Response(null, { status: 401 })
  })
  const request: IRequest = { get, post: vi.fn(), request: vi.fn() }
  const onError = vi.fn()
  const client = new UserApiClient({ fetchRequest: request, proApiRequest: request, crypto115: new Crypto115(), onError })

  await expect(client.getUserAq({}, { signal: controller.signal })).rejects.toBe(controller.signal.reason)
  expect(get).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ signal: controller.signal }))
  expect(onError).not.toHaveBeenCalled()
})
