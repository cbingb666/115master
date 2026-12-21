export const landing = 'https://115.com/web/lixian/master/#/drive/0'
export const origin115 = 'https://115.com'
export const lifetime = 30000
export const version = 2
export const encoder = new TextEncoder()

export function randomId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
}

export function isId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f\d]{32}$/.test(value)
}

export function isolatedManager(handler: string, release: string) {
  /** 早期版本不支持 content 注入，其他管理器可能仍在网页环境执行。 */
  const [major, minor, patch] = release.split('.').map(Number)
  return handler === 'ScriptCat' && (major > 1 || (major === 1 && (minor > 5 || (minor === 5 && patch >= 2))))
}

export interface Permit {
  id: string
  expires: number
  raw: string
  bytes: number
  source: string
  target: string
  documentTime: number
}

export function isFresh(expires: number, now = Date.now()) {
  return Number.isSafeInteger(expires) && now < expires && expires <= now + lifetime
}

export function status(text: string) {
  const card = document.createElement('div')
  card.setAttribute('role', 'status')
  card.style.cssText = 'position:fixed;inset:18px 0 auto;margin:auto;width:max-content;max-width:85vw;z-index:var(--ui-z-toast,2147483647);padding:14px 18px;border-radius:14px;background:#202938;color:white;box-shadow:0 8px 32px #1113;font:14px/1.65 system-ui;white-space:pre-line;overflow-wrap:anywhere'
  card.textContent = text
  document.documentElement.append(card)
  const timeout = setTimeout(() => card.remove(), 15000)
  function close() {
    clearTimeout(timeout)
    card.remove()
  }
  card.onclick = close
  return close
}
