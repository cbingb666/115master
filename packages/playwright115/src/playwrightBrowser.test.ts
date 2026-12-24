import process from 'node:process'
import { CookieJar } from 'tough-cookie'
import { afterEach, expect, it, vi } from 'vitest'
import { PlaywrightBrowser } from './playwrightBrowser.ts'

const { launch } = vi.hoisted(() => ({ launch: vi.fn() }))

vi.mock('playwright', () => ({ chromium: { launchPersistentContext: launch } }))

afterEach(() => {
  launch.mockReset()
  vi.unstubAllEnvs()
})

function context() {
  return {
    addCookies: vi.fn().mockResolvedValue(undefined),
    route: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    once: vi.fn(),
  }
}

it('installs imported cookies only in the accepted nonpersistent context', async () => {
  const accepted = context()
  const rejected = context()
  const newContext = vi.fn().mockResolvedValueOnce(accepted).mockResolvedValueOnce(rejected)
  const setup = {
    ...context(),
    cookies: vi.fn().mockResolvedValue([]),
    browser: () => ({ newContext }),
    serviceWorkers: () => [{
      url: () => 'chrome-extension://synthetic-extension/background.js',
      evaluate: vi.fn().mockResolvedValue(true),
    }],
  }
  launch.mockResolvedValue(setup)
  vi.stubEnv('DEBUG', 'pw:protocol')
  vi.stubEnv('DEBUG_FILE', '/example/fixture-debug.log')
  vi.stubEnv('PWDEBUG', '1')
  const jar = new CookieJar()
  await jar.setCookie('UID=fixture-session; Domain=.115.com; Path=/; Secure; HttpOnly', 'https://115.com')
  const browser = new PlaywrightBrowser({ profileDir: '/example/fixture-profile', extensionDirs: [] })
  try {
    await expect(browser.accept(jar, () => true)).resolves.toBeUndefined()
    expect(process.env.DEBUG).toBe('pw:protocol')
    expect(process.env.DEBUG_FILE).toBe('/example/fixture-debug.log')
    expect(process.env.PWDEBUG).toBe('1')
    for (const key of ['DEBUG', 'DEBUG_FILE', 'PWDEBUG'])
      expect(launch.mock.calls[0][1].env).not.toHaveProperty(key)
    expect(browser.hasSession()).toBe(true)
    expect(setup.addCookies).not.toHaveBeenCalled()
    expect(accepted.addCookies).toHaveBeenCalledWith([expect.objectContaining({
      name: 'UID',
      value: 'fixture-session',
      domain: '.115.com',
      secure: true,
      httpOnly: true,
    })])

    let authorized = true
    rejected.addCookies.mockImplementationOnce(async () => {
      authorized = false
    })
    await expect(browser.accept(jar, () => authorized)).rejects.toThrow('无法将登录态导入无痕 Chromium')
    expect(rejected.close).toHaveBeenCalledOnce()
    expect(accepted.close).not.toHaveBeenCalled()
    expect(browser.hasSession()).toBe(true)
  }
  finally {
    await browser.close()
  }
  expect(setup.close).toHaveBeenCalledOnce()
  expect(browser.hasSession()).toBe(false)
})
