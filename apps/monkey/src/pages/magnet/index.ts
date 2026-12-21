import { MASTER_BASE_URL } from '@/constants'

/** v1.6.1 起，主站和视频授权页使用同一个相对模板，浏览器按来源分别保存。 */
const HANDLER_PATH = '/web/lixian/master/magnet/'
const MIGRATION_KEY = '115Master_magnet_retirement_v1'
const MAX_FAILURES = 3

type ProtocolNavigator = Navigator & {
  unregisterProtocolHandler?: (scheme: string, url: string) => void | Promise<void>
}

function readAttempt() {
  let failures = 0
  for (const storage of ['localStorage', 'sessionStorage'] as const) {
    try {
      const value = window[storage].getItem(MIGRATION_KEY)
      if (value === 'attempted')
        return value
      const count = Number(value)
      if (Number.isInteger(count) && count <= MAX_FAILURES)
        failures = Math.max(failures, count)
    }
    catch {
      // 站点存储不可用时仍尝试注销。
    }
  }
  return failures
}

function recordAttempt(value: string) {
  try {
    localStorage.setItem(MIGRATION_KEY, value)
  }
  catch {
    try {
      sessionStorage.setItem(MIGRATION_KEY, value)
    }
    catch {
      // 两种存储均不可用时，无法跨页去重。
    }
  }
}

async function unregisterLegacyHandler() {
  const failures = readAttempt()
  if (failures === 'attempted' || failures >= MAX_FAILURES)
    return

  try {
    const browser = navigator as ProtocolNavigator
    if (typeof browser.unregisterProtocolHandler !== 'function')
      return
    const result = browser.unregisterProtocolHandler('magnet', `${HANDLER_PATH}?url=%s`)
    if (result)
      await result
    // 标准返回 undefined，只能记录已尝试，无法判断用户是否曾注册或浏览器是否已移除。
    recordAttempt('attempted')
  }
  catch {
    recordAttempt(String(failures + 1))
  }
}

function showRetirementNotice() {
  const page = document.createElement('main')
  page.style.cssText = 'max-width: 32rem; margin: 10vh auto; padding: 1.5rem; font: 16px/1.65 system-ui; color: #242932'
  const title = document.createElement('h1')
  title.style.fontSize = '1.4rem'
  title.textContent = '115Master 已停止接管磁力链接'
  const message = document.createElement('p')
  message.textContent = '未创建下载任务。如需下载，请回到原网页复制磁力链接，再粘贴到 115Master 的「离线下载」窗口。'
  const help = document.createElement('p')
  help.textContent = `若仍跳到这里，请在浏览器设置中搜索「协议处理程序」，仅移除 magnet 下的 ${location.hostname}。Chrome 可打开 chrome://settings/handlers。`
  const link = document.createElement('a')
  link.href = `${MASTER_BASE_URL}/#/drive`
  link.rel = 'noreferrer'
  link.textContent = '打开 115Master 文件列表'
  page.append(title, message, help, link)
  document.title = title.textContent
  document.body.style.background = 'white'
  document.body.replaceChildren(page)
}

/** 在路由、登录和默认入口跳转之前处理，避免路由保存或转发旧参数。 */
function retireMagnetHandler() {
  const { origin, pathname, hash } = location
  if (origin !== 'https://115.com' && origin !== 'https://dl.115cdn.net')
    return false

  if (window === window.top && window.isSecureContext && window.origin === origin) {
    try {
      sessionStorage.removeItem('magnetTask')
    }
    catch {
      // 不读取旧任务，也不让存储权限阻止注销。
    }
    void unregisterLegacyHandler()
  }

  const relay = pathname === HANDLER_PATH.slice(0, -1) || pathname.startsWith(HANDLER_PATH)
  const forwarded = location.href.startsWith(MASTER_BASE_URL)
    && /^#\/(?:drive(?:\/[^?]*)?)?\?/.test(hash)
    && new URLSearchParams(hash.slice(hash.indexOf('?') + 1)).has('offline_url')
  if (!relay && !forwarded)
    return false

  try {
    history.replaceState(null, '', HANDLER_PATH)
  }
  catch {
    // 即使无法清理地址栏，也不启动应用或向下一页发送来源。
  }
  if (document.readyState === 'loading')
    window.addEventListener('DOMContentLoaded', showRetirementNotice, { once: true })
  else
    showRetirementNotice()
  return true
}

export const retiredMagnetPage = retireMagnetHandler()
