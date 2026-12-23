import type { GuardableContext, GuardableRoute } from './writeGuard.ts'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { MASTER_115_COOKIE_ENV, MASTER_115_COOKIE_FILE_ENV } from './cookieEnv.ts'
import { buildPlaywrightCliConfig, resolveDebugPaths, sanitizeChildEnv } from './debugSetup.ts'
import { checkWriteGuard, installWriteGuard, MASTER_115_ALLOW_WRITES_ENV } from './writeGuard.ts'

const require = createRequire(import.meta.url)

async function makeTempDir() {
  const dir = await mkdtemp(join(tmpdir(), '115master-write-guard-'))
  onTestFinished(async () => {
    await rm(dir, { recursive: true, force: true })
  })
  return dir
}

describe('checkWriteGuard', () => {
  it('blocks mutating 115 web, offline, transcode, upload, and OSS requests by default', () => {
    expect(checkWriteGuard({ url: 'https://webapi.115.com/files/add', method: 'POST' }, {}).blocked).toBe(true)
    expect(checkWriteGuard({ url: 'https://webapi.115.com/rb/delete', method: 'POST' }, {}).blocked).toBe(true)
    expect(checkWriteGuard({ url: 'https://webapi.115.com/files/batch_rename', method: 'POST' }, {}).blocked).toBe(true)
    expect(checkWriteGuard({ url: 'https://webapi.115.com/category/shortcut', method: 'POST' }, {}).blocked).toBe(true)
    expect(checkWriteGuard({ url: 'https://clouddownload.115.com/web/', method: 'POST', postData: 'ac=add_task_urls&url[0]=magnet%3A' }, {}).blocked).toBe(true)
    expect(checkWriteGuard({ url: 'https://115.com/web/lixian/?ac=task_del', method: 'POST' }, {}).blocked).toBe(true)
    expect(checkWriteGuard({ url: 'https://115.com/?ct=play&ac=push', method: 'POST' }, {}).blocked).toBe(true)
    expect(checkWriteGuard({ url: 'https://uplb.115.com/4.0/initupload.php', method: 'POST' }, {}).blocked).toBe(true)
    expect(checkWriteGuard({ url: 'https://fhnfile.oss-cn-shenzhen.aliyuncs.com/obj', method: 'PUT' }, {}).blocked).toBe(true)
  })

  it('allows read-only 115 requests and non-115 dev server requests', () => {
    expect(checkWriteGuard({ url: 'https://webapi.115.com/files?cid=0', method: 'GET' }, {}).blocked).toBe(false)
    expect(checkWriteGuard({ url: 'https://webapi.115.com/category/shortcut', method: 'GET' }, {}).blocked).toBe(false)
    expect(checkWriteGuard({ url: 'https://webapi.115.com/files/is_transcoded', method: 'POST' }, {}).blocked).toBe(false)
    expect(checkWriteGuard({ url: 'https://clouddownload.115.com/web/?ac=task_lists', method: 'GET' }, {}).blocked).toBe(false)
    expect(checkWriteGuard({ url: 'https://fhnfile.oss-cn-shenzhen.aliyuncs.com/obj', method: 'GET' }, {}).blocked).toBe(false)
    expect(checkWriteGuard({ url: 'http://127.0.0.1:5247/@vite/client', method: 'GET' }, {}).blocked).toBe(false)
  })

  it('bypasses blocking only when MASTER_115_ALLOW_WRITES=1', () => {
    expect(checkWriteGuard({ url: 'https://webapi.115.com/rb/delete', method: 'POST' }, { [MASTER_115_ALLOW_WRITES_ENV]: '1' }).blocked).toBe(false)
    expect(checkWriteGuard({ url: 'https://webapi.115.com/rb/delete', method: 'POST' }, { [MASTER_115_ALLOW_WRITES_ENV]: 'true' }).blocked).toBe(true)
  })
})

describe('installWriteGuard & initLiveCookies.cjs', () => {
  it('installs route handler once per context and blocks mutating requests with HTTP 403', async () => {
    let registeredHandler: ((route: GuardableRoute) => Promise<void>) | undefined
    const routeSpy = vi.fn(async (_pattern: RegExp, handler: (route: GuardableRoute) => Promise<void>) => {
      registeredHandler = handler
    })
    const context: GuardableContext = { route: routeSpy }

    expect(await installWriteGuard(context, {})).toBe(true)
    expect(await installWriteGuard(context, {})).toBe(false)
    expect(routeSpy).toHaveBeenCalledTimes(1)

    const fulfill = vi.fn(async () => {})
    const cont = vi.fn(async () => {})
    await registeredHandler!({
      request: () => ({ url: () => 'https://webapi.115.com/files/move', method: () => 'POST', postData: () => null }),
      fulfill,
      continue: cont,
    })
    expect(fulfill).toHaveBeenCalledWith(expect.objectContaining({ status: 403 }))
    expect(cont).not.toHaveBeenCalled()

    await registeredHandler!({
      request: () => ({ url: () => 'https://webapi.115.com/files?cid=0', method: () => 'GET', postData: () => null }),
      fulfill,
      continue: cont,
    })
    expect(cont).toHaveBeenCalledTimes(1)
  })

  it('initLiveCookies.cjs refreshes cookies on every tab while installing write-guard only once', async () => {
    const dir = await makeTempDir()
    const envFile = join(dir, 'dummy.env')
    await writeFile(envFile, 'MASTER_115_COOKIE="UID=tab-uid; CID=tab-cid; SEID=tab-seid; KID=tab-kid"\n', { mode: 0o600 })
    await chmod(envFile, 0o600)

    const previousFile = process.env[MASTER_115_COOKIE_FILE_ENV]
    const previousAllow = process.env[MASTER_115_ALLOW_WRITES_ENV]
    process.env[MASTER_115_COOKIE_FILE_ENV] = envFile
    delete process.env[MASTER_115_ALLOW_WRITES_ENV]
    onTestFinished(() => {
      if (previousFile === undefined)
        delete process.env[MASTER_115_COOKIE_FILE_ENV]
      else
        process.env[MASTER_115_COOKIE_FILE_ENV] = previousFile
      if (previousAllow === undefined)
        delete process.env[MASTER_115_ALLOW_WRITES_ENV]
      else
        process.env[MASTER_115_ALLOW_WRITES_ENV] = previousAllow
    })

    const { default: initLiveCookies } = require('./initLiveCookies.cjs') as {
      default: (arg: { page: { context: () => unknown } }) => Promise<void>
    }

    const addCookies = vi.fn(async () => {})
    const route = vi.fn(async () => {})
    const sharedContext = { addCookies, route }

    await initLiveCookies({ page: { context: () => sharedContext } })
    await initLiveCookies({ page: { context: () => sharedContext } })

    expect(route).toHaveBeenCalledTimes(1)
    expect(addCookies).toHaveBeenCalledTimes(2)
    expect(addCookies).toHaveBeenLastCalledWith([
      { name: 'UID', value: 'tab-uid', domain: '.115.com', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' },
      { name: 'CID', value: 'tab-cid', domain: '.115.com', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' },
      { name: 'SEID', value: 'tab-seid', domain: '.115.com', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' },
      { name: 'KID', value: 'tab-kid', domain: '.115.com', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' },
    ])
  })
})

describe('debugSetup helpers', () => {
  it('builds a Playwright CLI config without secret env vars and strips sensitive keys from child env', () => {
    const paths = resolveDebugPaths({ cacheDir: '/tmp/live-debug-fixture' })
    const config = buildPlaywrightCliConfig(paths)

    expect(config).toEqual({
      browser: {
        browserName: 'chromium',
        isolated: false,
        userDataDir: '/tmp/live-debug-fixture/profile',
        launchOptions: {
          channel: 'chromium',
          headless: true,
          args: [
            '--disable-extensions-except=/tmp/live-debug-fixture/scriptcat-1.5.2',
            '--load-extension=/tmp/live-debug-fixture/scriptcat-1.5.2',
          ],
        },
        initPage: [paths.initPagePath],
      },
    })
    expect('env' in config.browser.launchOptions).toBe(false)

    const pinned = buildPlaywrightCliConfig(paths, '/opt/chrome-for-testing/chrome')
    expect(pinned.browser.launchOptions.executablePath).toBe('/opt/chrome-for-testing/chrome')
    expect(pinned.browser.launchOptions.channel).toBeUndefined()

    const sanitized = sanitizeChildEnv({
      PATH: '/usr/bin',
      DEBUG: 'pw:protocol',
      DEBUG_FILE: '/tmp/pw.log',
      PWDEBUG: '1',
      [MASTER_115_COOKIE_ENV]: 'UID=secret',
    })
    expect(sanitized).toEqual({ PATH: '/usr/bin' })
  })
})
