'use strict'

/**
 * Playwright CLI `browser.initPage` hook loaded inside the CLI Node daemon.
 * Injects HttpOnly `.115.com` cookies from `.env.local` (or `MASTER_115_COOKIE_FILE`)
 * and installs the idempotent read-only write guard on the BrowserContext.
 */
async function initLiveCookies({ page }) {
  const [
    { loadLiveCookiesFromFile, resolveCookieFilePath },
    { installWriteGuard },
  ] = await Promise.all([
    import('./cookieEnv.ts'),
    import('./writeGuard.ts'),
  ])

  const context = page.context()
  await installWriteGuard(context)

  const cookieFile = resolveCookieFilePath()
  const loaded = await loadLiveCookiesFromFile(cookieFile)
  if (!loaded.ok)
    throw new Error(`[115master-live-debug] ${loaded.code}: ${loaded.message}`)

  await context.addCookies(loaded.cookies)
}

module.exports = {
  default: initLiveCookies,
  initLiveCookies,
}
