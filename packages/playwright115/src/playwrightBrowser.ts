import type { BrowserContext, Page, Worker } from 'playwright'
import type { CookieJar } from 'tough-cookie'
import process from 'node:process'
import { isJsDelivrHost } from '@115master/shared/cdn'
import { Cookie } from 'tough-cookie'
import { installPlaywrightRequestGate } from './requestGate.ts'

export interface PlaywrightBrowserOptions {
  profileDir: string
  extensionDirs: string[]
  prepareProfile?: (profile: BrowserContext, extension: Worker) => Promise<void>
}

type SpaceStatus = 'loaded' | 'login_required' | 'extension_not_ready' | 'dependency_not_ready' | 'unconfirmed'
type BrowserCookie = Parameters<BrowserContext['addCookies']>[0][number]
interface OpenSpaceOptions {
  inspectDependencies?: boolean
  onLoaded?: (page: Page) => Promise<void>
}

const spaceUrl = new URL('https://115.com/web/lixian/master/#/drive')
const loginNames = new Set(['UID', 'CID', 'SEID', 'KID'])
const readyFiles = '#my-app section[aria-label="文件内容"][aria-busy="false"] :is([data-file-list-total], [data-file-list-empty])'
const missingDependency = /\b(?:Vue|localforage) is not defined\b/

function isSpaceUrl(url: string): boolean {
  const { origin, pathname } = new URL(url)
  return origin === spaceUrl.origin && pathname === spaceUrl.pathname
}

async function browserCookies(jar: CookieJar): Promise<BrowserCookie[]> {
  const snapshot = await jar.serialize()
  const cookies: BrowserCookie[] = []
  for (const item of snapshot.cookies) {
    const cookie = Cookie.fromJSON(item)
    if (!cookie?.domain || !loginNames.has(cookie.key) || !cookie.value)
      continue
    const domain = cookie.domain.replace(/^\./, '')
    const expiry = cookie.expiryTime()
    if ((domain !== '115.com' && !domain.endsWith('.115.com')) || (expiry !== undefined && expiry <= Date.now()))
      continue
    cookies.push({
      name: cookie.key,
      value: cookie.value,
      domain: cookie.hostOnly ? domain : `.${domain}`,
      path: cookie.path || '/',
      secure: true,
      httpOnly: cookie.httpOnly,
      ...(expiry !== undefined && Number.isFinite(expiry) ? { expires: expiry / 1000 } : {}),
    })
  }
  return cookies
}

export class PlaywrightBrowser {
  private readonly options: PlaywrightBrowserOptions
  private profile?: Promise<BrowserContext>
  private session?: BrowserContext
  private closed = false

  constructor(options: PlaywrightBrowserOptions) {
    this.options = options
  }

  static async canImport(jar: CookieJar): Promise<boolean> {
    return (await browserCookies(jar)).length > 0
  }

  hasSession(): boolean {
    return !!this.session
  }

  async accept(jar: CookieJar, valid: () => boolean): Promise<void> {
    let candidate: BrowserContext | undefined
    try {
      const browser = (await this.setup()).browser()
      if (!browser || this.closed || !valid())
        throw new Error('Browser session unavailable')
      const cookies = await browserCookies(jar)
      if (!cookies.length || !valid())
        throw new Error('Browser session unavailable')
      candidate = await browser.newContext({ acceptDownloads: false })
      await installPlaywrightRequestGate(candidate)
      await candidate.addCookies(cookies)
      if (this.closed || !valid())
        throw new Error('Browser session unavailable')

      const previous = this.session
      const accepted = candidate
      accepted.once('close', () => {
        if (this.session === accepted)
          this.session = undefined
      })
      this.session = accepted
      candidate = undefined
      await previous?.close().catch(() => undefined)
    }
    catch {
      throw new Error('无法将登录态导入无痕 Chromium。请重新发起授权。')
    }
    finally {
      await candidate?.close().catch(() => undefined)
    }
  }

  async openSpace(signal: AbortSignal, options?: OpenSpaceOptions): Promise<{ status: SpaceStatus }> {
    const context = this.session
    if (!context)
      return { status: 'login_required' }
    let page: Page | undefined
    let reachedSpace = false
    let dependencyFailed = false
    const checkDependency = (message: string) => {
      if (missingDependency.test(message))
        dependencyFailed = true
    }
    const closePage = () => {
      void page?.close().catch(() => undefined)
    }
    signal.addEventListener('abort', closePage, { once: true })
    try {
      signal.throwIfAborted()
      page = await context.newPage()
      signal.throwIfAborted()
      await page.bringToFront()
      if (options?.inspectDependencies) {
        page.on('console', entry => checkDependency(entry.text()))
        page.on('pageerror', error => checkDependency(error.message))
        page.on('requestfailed', (request) => {
          if (isJsDelivrHost(new URL(request.url()).hostname))
            dependencyFailed = true
        })
      }
      const filesLoaded = page.waitForResponse(async (response) => {
        const { origin, pathname } = new URL(response.url())
        const isFileList = (origin === 'https://webapi.115.com' && pathname === '/files')
          || (origin === 'https://aps.115.com' && pathname === '/natsort/files.php')
        if (!isFileList || !response.ok())
          return false
        const body: unknown = await response.json().catch(() => undefined)
        return !!body && typeof body === 'object'
          && 'state' in body && (body.state === true || body.state === 1)
          && 'data' in body && Array.isArray(body.data)
      }, { timeout: 40_000 }).then(() => true, () => false)
      reachedSpace = !!(await page.goto(spaceUrl.href, { waitUntil: 'domcontentloaded', timeout: 20_000 }))?.ok()
      const state = await page.waitForFunction(({ origin, pathname, selector }) => {
        if (location.origin !== origin || location.pathname !== pathname)
          return 'unconfirmed'
        if (location.hash.startsWith('#/login') && document.title === '登录 · 115Master')
          return 'login_required'
        const rows = document.querySelectorAll(selector)
        return [...rows].some(node => node.getClientRects().length > 0) ? 'loaded' : false
      }, { origin: spaceUrl.origin, pathname: spaceUrl.pathname, selector: readyFiles }, { timeout: 25_000 })
      const status = await state.jsonValue()
      await state.dispose()
      if (status === 'loaded') {
        if (!await filesLoaded)
          return { status: 'unconfirmed' }
        await page.locator(readyFiles).first().waitFor({ state: 'visible', timeout: 8_000 })
        if (!isSpaceUrl(page.url()))
          return { status: 'unconfirmed' }
        await options?.onLoaded?.(page)
      }
      return { status: status || 'unconfirmed' }
    }
    catch {
      if (page && reachedSpace && !signal.aborted && isSpaceUrl(page.url()) && await page.locator('#my-app').count().catch(() => -1) === 0)
        return { status: dependencyFailed ? 'dependency_not_ready' : 'extension_not_ready' }
      return { status: 'unconfirmed' }
    }
    finally {
      signal.removeEventListener('abort', closePage)
      await page?.close().catch(() => undefined)
    }
  }

  async close(): Promise<void> {
    this.closed = true
    this.session = undefined
    const profile = await this.profile?.catch(() => undefined)
    await profile?.close().catch(() => undefined)
  }

  private async setup(): Promise<BrowserContext> {
    if (this.closed)
      throw new Error('无痕 Chromium 已关闭。')
    this.profile ??= this.launchProfile().catch(() => {
      this.profile = undefined
      throw new Error('无法启动 Chromium。请确认 Playwright 已安装，且提供了干净的脚本管理器配置。')
    })
    return this.profile
  }

  private async launchProfile(): Promise<BrowserContext> {
    const { DEBUG: _debug, DEBUG_FILE: _file, PWDEBUG: _pw, ...env } = process.env
    const { chromium } = await import('playwright')
    const paths = this.options.extensionDirs.join(',')
    const profile = await chromium.launchPersistentContext(this.options.profileDir, {
      env,
      channel: 'chromium',
      headless: true,
      acceptDownloads: false,
      args: [
        ...(this.options.prepareProfile ? ['--lang=en-US'] : []),
        ...(paths ? [`--disable-extensions-except=${paths}`, `--load-extension=${paths}`] : []),
      ],
    })
    try {
      await installPlaywrightRequestGate(profile)
      const existing = await profile.cookies(['https://115.com/', 'https://my.115.com/'])
      if (existing.some(cookie => loginNames.has(cookie.name)))
        throw new Error('Persistent profile contains a 115 session')
      const worker = profile.serviceWorkers().find(worker => worker.url().startsWith('chrome-extension://'))
        ?? await profile.waitForEvent('serviceworker', { predicate: worker => worker.url().startsWith('chrome-extension://'), timeout: 10_000 })
      await worker.evaluate(() => true)
      await this.options.prepareProfile?.(profile, worker)
      profile.once('close', () => {
        this.profile = undefined
      })
      return profile
    }
    catch (error) {
      await profile.close().catch(() => undefined)
      throw error
    }
  }
}
