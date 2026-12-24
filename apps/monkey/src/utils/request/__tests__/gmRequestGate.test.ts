import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installAccountGate, uninstallAccountGateForTests } from '../accountGate'
import { GMRequest } from '../gmRequest'

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
}))

vi.mock('vite-plugin-monkey/dist/client', () => ({
  GM_info: {},
  GM_xmlhttpRequest: mocks.request,
}))

function memoryStorage() {
  const values = new Map<string, unknown>()
  return {
    get: <T>(key: string) => values.get(key) as T | undefined,
    set: (key: string, value: unknown) => {
      if (value === undefined)
        values.delete(key)
      else
        values.set(key, value)
    },
    remove: (key: string) => { values.delete(key) },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  let now = 1_000_000
  installAccountGate({
    storage: memoryStorage(),
    now: () => now,
    sleep: async (ms: number) => { now += ms },
  })
  mocks.request.mockImplementation((options) => {
    options.onload({
      status: 200,
      statusText: 'OK',
      responseHeaders: 'content-type: application/json\r\n',
      response: JSON.stringify({ state: false, errno: 770004, error: '操作过于频繁' }),
    })
    return { abort: vi.fn() }
  })
})

afterEach(() => {
  uninstallAccountGateForTests()
  vi.clearAllMocks()
})

it('routes GMRequest through the account gate and blocks follow-up requests on 770004', async () => {
  const request = new GMRequest()
  await request.get('https://webapi.115.com/files')
  expect(mocks.request).toHaveBeenCalledOnce()
  await expect(request.get('https://webapi.115.com/files')).rejects.toMatchObject({ code: 590075, retryAfterMs: 2_700_000 })
  expect(mocks.request).toHaveBeenCalledOnce()
})

it('routes alternate GMRequest hosts through the same serialized gate', async () => {
  mocks.request.mockImplementation((options) => {
    options.onload({ status: 200, statusText: 'OK', responseHeaders: 'content-type: application/json\r\n', response: '{"state":true}' })
    return { abort: vi.fn() }
  })
  const request = new GMRequest()
  await request.get('https://webapi.115.com/files')
  await request.get('https://my.115.com/?ct=ajax&ac=get_user_aq')
  expect(mocks.request).toHaveBeenCalledTimes(2)
})
