import type { IRequest } from '@115master/shared'
import { expect, it, vi } from 'vitest'
import { UserApiClient } from '../clients/user/client.ts'
import { Crypto115 } from '../core/crypto.ts'

it.each([
  [{ state: 1, data: { open_life: 1, locus: 1 } }, 'enabled'],
  [{ state: true, code: 0, data: { code: '0', open_life: 1, locus: 1 } }, 'enabled'],
  [{ state: 1, code: 'ERROR', data: { open_life: 1, locus: 1 } }, 'unknown'],
  [{ state: true, data: { code: 403, open_life: 1, locus: 1 } }, 'unknown'],
  [{ state: true, errNo: 0, code: 403, data: { open_life: 1, locus: 1 } }, 'unknown'],
  [{ state: true, code: false, data: { open_life: 1, locus: 1 } }, 'unknown'],
  [{ state: true, data: { open_life: 0, locus: 1 } }, 'disabled'],
  [{ state: 1, data: { open_life: 1, locus: 0 } }, 'hidden'],
  [{ state: 1, data: { open_life: 1 } }, 'unknown'],
  [{ state: '1', data: { open_life: 1, locus: 1 } }, 'unknown'],
  [{ state: 1, data: { open_life: '1', locus: 1 } }, 'unknown'],
  [{ state: true, data: { open_life: 1, locus: true } }, 'unknown'],
  [{ state: '0', data: { open_life: 1, locus: 1 } }, 'unknown'],
  [{ state: 0, code: 40106009 }, 'expired'],
] as const)('最近操作开关 %j 只接受明确状态', async (body, expected) => {
  const get = vi.fn(async () => Response.json(body))
  const request: IRequest = { get, post: vi.fn(), request: vi.fn() }
  const client = new UserApiClient({ fetchRequest: request, proApiRequest: request, crypto115: new Crypto115() })
  const signal = new AbortController().signal
  expect(await client.getRecentPrivacy(signal)).toBe(expected)
  expect(get).toHaveBeenCalledWith('https://life.115.com/api/1.0/web/26.0/calendar/recent_operations_getoption', expect.objectContaining({ signal }))
  expect(request.post).not.toHaveBeenCalled()
})
