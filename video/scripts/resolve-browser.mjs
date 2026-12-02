import { existsSync } from 'node:fs'
import process from 'node:process'

/**
 * 跨平台解析系统 Chrome 路径；若未找到则返回 undefined，回退至 Playwright 自带 Chromium。
 */
export function resolveBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean)

  return candidates.find(p => existsSync(p))
}
