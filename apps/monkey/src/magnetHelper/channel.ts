export const landing = 'https://115.com/web/lixian/master/#/drive/0'
export const origin115 = 'https://115.com'
export const lifetime = 30000
export const version = 4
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

export const masterPath = new URL(landing).pathname
export const probeEvent = '115master:magnet-probe'
export const stateEvent = '115master:magnet-state'
export const probePath = '/web/lixian/master/?magnet-probe='

export function isFresh(expires: number, now = Date.now()) {
  return Number.isSafeInteger(expires) && now < expires && expires <= now + lifetime
}

export interface Folder {
  cid: string
  name: string
}

export interface Listing {
  uid: string
  path: Folder[]
  folders: Folder[]
  nextOffset?: number
}

export type Operation
  = | { kind: 'quick', raw: string, bytes: number }
    | { kind: 'list', uid?: string, cid: string, offset: number }
    | { kind: 'submit', uid: string, cid: string, urls: string[] }

export type Permit = Operation & {
  id: string
  expires: number
  target: string
  documentTime: number
}

export function directoryKey(uid: string) {
  return `115master.magnet.folder.${uid}`
}

export function validCid(cid: unknown): cid is string {
  return typeof cid === 'string' && /^(?:0|[1-9]\d*)$/.test(cid)
}
