import { expect, it, vi } from 'vitest'
import { Crypto115 } from '../core/crypto.ts'
import { Drive115 } from '../drive115.ts'

it.each([
  { is_new: true, is_set: true },
  { is_new: false, is_set: true },
  { is_new: false, is_set: false },
])('exposes security key status %j through the user client', async (data) => {
  const get = vi.fn().mockResolvedValue(new Response(JSON.stringify({ state: true, data })))
  const request = { get, post: vi.fn(), request: vi.fn() }
  const api = new Drive115({ fetchRequest: request, proApiRequest: request, crypto115: new Crypto115() })
  const signal = new AbortController().signal

  const result = await api.user.getSecurityKeyStatus(signal)

  expect(result.data).toEqual(data)
  expect(get).toHaveBeenCalledWith('https://passportapi.115.com/app/1.0/web/8.2/user/security_key_status', { signal })
})
