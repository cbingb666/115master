import { afterEach, expect, it, vi } from 'vitest'

const info = vi.hoisted(() => ({ scriptHandler: '' }))
vi.mock('$', () => ({ GM_info: info }))

afterEach(() => vi.unstubAllGlobals())

it.each([
  ['ScriptCat', '115Browser/36', 2],
  ['ScriptCat', 'Chrome/130', undefined],
  ['Tampermonkey', '115Browser/36', undefined],
] as const)('在 %s 和 %s 下选择原画请求重试次数', async (handler, userAgent, retries) => {
  vi.resetModules()
  info.scriptHandler = handler
  vi.stubGlobal('navigator', { platform: 'test', userAgent })
  const { videoDriverOptions } = await import('../driverOptions')
  expect(videoDriverOptions.avPlayerIoLoaderOptions?.retryCount).toBe(retries)
  expect(videoDriverOptions.requestCredentials).toBe('include')
})
