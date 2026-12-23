'use strict'

/**
 * Playwright CLI `browser.initPage` hook loaded inside the CLI Node daemon.
 * Injects HttpOnly `.115.com` cookies from `MASTER_115_COOKIE`, `MASTER_115_CREDENTIALS_FILE`,
 * or `~/.config/115master/credentials.env`, installs the idempotent read-only write guard,
 * grants Chromium Local Network Access (`loopback-network`) permission, waits for MV3
 * `chrome.userScripts` readiness on cold start, and closes stray ScriptCat welcome tabs.
 */
async function initLiveCookies({ page }) {
  const { initLiveDebugPage } = await import('./liveInit.ts')
  await initLiveDebugPage(page)
}

module.exports = {
  default: initLiveCookies,
  initLiveCookies,
}
