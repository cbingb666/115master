import type { GuardableContext } from './writeGuard.ts'
import { setTimeout } from 'node:timers/promises'
import { loadLiveCookies } from './cookieEnv.ts'
import { installPlaywrightRequestGate } from './requestGate.ts'
import { installWriteGuard } from './writeGuard.ts'

export const LOOPBACK_PERMISSION_ORIGINS = [
  'https://115.com',
  'https://dl.115cdn.net',
] as const

export const DEFAULT_USERSCRIPTS_READY_TIMEOUT_MS = 8_000
export const DEFAULT_USERSCRIPTS_POLL_INTERVAL_MS = 100

const SCRIPTCAT_WELCOME_TAB_PATTERN = /^https:\/\/docs\.scriptcat\.org\/.*install_comple/i

export interface LiveInitCdpSession {
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>
  detach?: () => Promise<void>
}

export interface LiveInitBrowser {
  newBrowserCDPSession?: () => Promise<LiveInitCdpSession>
}

export interface LiveInitWorker {
  url: () => string
  evaluate: <T>(fn: () => T | Promise<T>) => Promise<T>
}

export interface LiveInitTab {
  url: () => string
  isClosed?: () => boolean
  close: () => Promise<void>
}

export interface LiveInitContext extends GuardableContext {
  addCookies: (cookies: unknown[]) => Promise<void>
  browser?: () => LiveInitBrowser | null
  newCDPSession?: (page: LiveInitPage) => Promise<LiveInitCdpSession>
  once?: (event: 'close', listener: () => void) => unknown
  serviceWorkers?: () => LiveInitWorker[]
  waitForEvent?: (
    event: 'serviceworker',
    options?: { predicate?: (worker: LiveInitWorker) => boolean, timeout?: number },
  ) => Promise<LiveInitWorker>
  pages?: () => LiveInitTab[]
}

export interface LiveInitPage {
  context: () => LiveInitContext
}

export interface LiveInitOptions {
  timeoutMs?: number
  pollIntervalMs?: number
}

const loopbackPermissionReady = new WeakMap<object, Promise<boolean>>()
const userScriptsReady = new WeakMap<object, Promise<boolean>>()

export function isScriptCatWelcomeUrl(url: string): boolean {
  return SCRIPTCAT_WELCOME_TAB_PATTERN.test(url)
}

/** Close stray ScriptCat post-install welcome tabs without touching the active debug page. */
export async function closeStrayWelcomeTabs(
  context: Pick<LiveInitContext, 'pages'>,
  excludePage?: unknown,
): Promise<number> {
  if (typeof context.pages !== 'function')
    return 0

  let closed = 0
  for (const tab of context.pages()) {
    if (tab === excludePage || tab.isClosed?.())
      continue
    if (!isScriptCatWelcomeUrl(tab.url()))
      continue
    try {
      await tab.close()
      closed++
    }
    catch {
      // Ignore races where the tab closed concurrently.
    }
  }
  return closed
}

/**
 * Idempotently grant Chromium Local Network Access (`loopback-network`) permission
 * once per BrowserContext so 115 pages can load Vite dev modules from 127.0.0.1.
 *
 * NOTE: Chromium scopes `Browser.setPermission` overrides to the CDP session lifetime
 * (detaching resets them). Prefer a browser-level CDP session kept alive until context close
 * so closing the first tab does not revoke the permission for later tabs.
 */
export async function grantLoopbackNetworkPermissions(
  context: Pick<LiveInitContext, 'browser' | 'newCDPSession' | 'once'>,
  page: LiveInitPage,
): Promise<boolean> {
  const browser = typeof context.browser === 'function' ? context.browser() : null
  const canOpenBrowserCdp = typeof browser?.newBrowserCDPSession === 'function'
  const canOpenPageCdp = typeof context.newCDPSession === 'function'
  if (!canOpenBrowserCdp && !canOpenPageCdp)
    return false

  const existing = loopbackPermissionReady.get(context)
  if (existing)
    return existing

  const task = (async () => {
    const cdp = canOpenBrowserCdp
      ? await browser!.newBrowserCDPSession!()
      : await context.newCDPSession!(page)
    let granted = false
    for (const origin of LOOPBACK_PERMISSION_ORIGINS) {
      try {
        await cdp.send('Browser.setPermission', {
          origin,
          permission: { name: 'loopback-network' },
          setting: 'granted',
        })
        granted = true
      }
      catch {
        // Older Chromium builds may not define `loopback-network`; keep non-fatal.
      }
    }
    if (!granted) {
      await cdp.detach?.().catch(() => undefined)
      return false
    }
    context.once?.('close', () => {
      void cdp.detach?.().catch(() => undefined)
    })
    return true
  })()

  loopbackPermissionReady.set(context, task)
  try {
    return await task
  }
  catch (error) {
    loopbackPermissionReady.delete(context)
    throw error
  }
}

async function countRegisteredUserScripts(worker: LiveInitWorker): Promise<number> {
  try {
    const count = await worker.evaluate(async () => {
      const ext = (globalThis as {
        chrome?: {
          userScripts?: {
            getScripts?: () => Promise<unknown[]>
          }
        }
      }).chrome
      if (!ext?.userScripts || typeof ext.userScripts.getScripts !== 'function')
        return 0
      const scripts = await ext.userScripts.getScripts()
      return Array.isArray(scripts) ? scripts.length : 0
    })
    return typeof count === 'number' && Number.isFinite(count) ? count : 0
  }
  catch {
    return 0
  }
}

/**
 * Idempotently wait once per BrowserContext for any MV3 script manager extension
 * service worker to start and report >= 1 script via `chrome.userScripts.getScripts()`.
 */
export async function waitForExtensionUserScripts(
  context: Pick<LiveInitContext, 'serviceWorkers' | 'waitForEvent'>,
  options: LiveInitOptions = {},
): Promise<boolean> {
  if (typeof context.serviceWorkers !== 'function')
    return false

  const existing = userScriptsReady.get(context)
  if (existing)
    return existing

  const timeoutMs = Math.max(0, options.timeoutMs ?? DEFAULT_USERSCRIPTS_READY_TIMEOUT_MS)
  const pollIntervalMs = Math.max(10, options.pollIntervalMs ?? DEFAULT_USERSCRIPTS_POLL_INTERVAL_MS)

  const task = (async () => {
    const deadline = Date.now() + timeoutMs
    while (true) {
      let workers = context.serviceWorkers!().filter(worker => worker.url().startsWith('chrome-extension://'))
      if (!workers.length && typeof context.waitForEvent === 'function') {
        const remaining = deadline - Date.now()
        if (remaining <= 0)
          return false
        const arrived = await context.waitForEvent('serviceworker', {
          predicate: worker => worker.url().startsWith('chrome-extension://'),
          timeout: remaining,
        }).catch(() => undefined)
        if (!arrived)
          return false
        workers = context.serviceWorkers!().filter(worker => worker.url().startsWith('chrome-extension://'))
        if (!workers.length)
          workers = [arrived]
      }

      for (const worker of workers) {
        if (await countRegisteredUserScripts(worker) >= 1)
          return true
      }

      const remaining = deadline - Date.now()
      if (remaining <= 0)
        return false
      await setTimeout(Math.min(pollIntervalMs, remaining))
    }
  })()

  userScriptsReady.set(context, task)
  return task
}

/** Full Playwright CLI `browser.initPage` hook entrypoint. */
export async function initLiveDebugPage(page: LiveInitPage, options?: LiveInitOptions): Promise<void> {
  const context = page.context()
  await installWriteGuard(context)
  await installPlaywrightRequestGate(context)

  const loaded = await loadLiveCookies()
  if (!loaded.ok)
    throw new Error(`[115master-live-debug] ${loaded.code}: ${loaded.message}`)

  await context.addCookies(loaded.cookies)
  await grantLoopbackNetworkPermissions(context, page)
  await waitForExtensionUserScripts(context, options)
  await closeStrayWelcomeTabs(context, page)
}
