export const landing = 'https://115.com/web/lixian/master/#/drive/0'
export const origin115 = 'https://115.com'
export const lifetime = 30000
export const version = 3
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
  direct: boolean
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

export const directKey = 'magnet.direct.v3'
export const probeEvent = '115master:magnet-probe'
export const stateEvent = '115master:magnet-state'
export const masterPath = new URL(landing).pathname
