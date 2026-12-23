'use strict'

/**
 * Playwright CLI `browser.initPage` hook loaded inside the CLI Node daemon.
 * Injects HttpOnly `.115.com` cookies from `MASTER_115_COOKIE_FILE` or
 * `~/.config/115master/live-cookie.env` and installs the idempotent read-only write guard.
 */
async function initLiveCookies({ page }) {
  const [
    { loadLiveCookies },
    { installWriteGuard },
  ] = await Promise.all([
    import('./cookieEnv.ts'),
    import('./writeGuard.ts'),
  ])

  const context = page.context()
  await installWriteGuard(context)

  const loaded = await loadLiveCookies()
  if (!loaded.ok)
    throw new Error(`[115master-live-debug] ${loaded.code}: ${loaded.message}`)

  await context.addCookies(loaded.cookies)
}

module.exports = {
  default: initLiveCookies,
  initLiveCookies,
}
