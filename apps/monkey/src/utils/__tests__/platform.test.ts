import { afterEach, expect, it, vi } from 'vitest'

const userscript = vi.hoisted((): { info?: { userAgentData?: { platform: string } } } => ({}))

vi.mock('$', () => ({
  get GM_info() {
    return userscript.info
  },
}))

afterEach(() => vi.unstubAllGlobals())

it.each([
  { info: undefined, platform: 'MacIntel', expected: true },
  { info: {}, platform: 'Win32', expected: false },
  { info: { userAgentData: { platform: 'macOS' } }, platform: 'Win32', expected: true },
])('detects macOS with metadata $info and browser platform $platform', async ({ info, platform, expected }) => {
  vi.resetModules()
  userscript.info = info
  vi.stubGlobal('navigator', { platform, userAgent: '' })

  const { isMac } = await import('../platform')

  expect(Boolean(isMac)).toBe(expected)
})
