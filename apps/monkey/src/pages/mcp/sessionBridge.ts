import { GM_cookie, GM_xmlhttpRequest } from '$'
import { isPrivateIpv4, openBridgeMessage, sealBridgeMessage } from '@115master/shared/mcpBridge'

const AUTH_COOKIES = new Set(['UID', 'CID', 'SEID', 'KID'])

interface BridgeCookie {
  name: string
  value: string
  domain: string
  path: string
  secure: boolean
  httpOnly: boolean
  expirationDate?: number
}

interface BridgeRequest {
  port: number
  token: string
  host?: string
  id?: string
}

type CookieCallback = (cookies: unknown, error?: unknown) => void
type ScriptCatCookieApi = (action: 'list', details: { domain: string }, callback: CookieCallback) => void

export function parseBridgeRequest(port: unknown, token: unknown, host?: unknown, id?: unknown): BridgeRequest | undefined {
  if (typeof port !== 'string' || !/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)
    return
  if (typeof token !== 'string' || !/^[\w-]{43}$/.test(token))
    return
  if (host !== undefined || id !== undefined) {
    if (!isPrivateIpv4(host) || typeof id !== 'string' || !/^[\w-]{22}$/.test(id))
      return
    return { port: Number(port), token, host, id }
  }
  return { port: Number(port), token }
}

function isAuthCookie(value: unknown): value is BridgeCookie {
  if (!value || typeof value !== 'object')
    return false

  const { name, domain, path, value: content, secure, httpOnly, expirationDate } = value as Partial<BridgeCookie>
  return typeof name === 'string'
    && AUTH_COOKIES.has(name)
    && typeof content === 'string'
    && content.length > 0
    && typeof domain === 'string'
    && /^\.?(?:[a-z0-9-]+\.)*115\.com$/i.test(domain)
    && typeof path === 'string'
    && path.startsWith('/')
    && typeof secure === 'boolean'
    && typeof httpOnly === 'boolean'
    && (expirationDate === undefined || (Number.isFinite(expirationDate) && expirationDate > Date.now() / 1000))
}

function cookieAccessError(cause: unknown) {
  const message = typeof cause === 'string'
    ? cause
    : cause && typeof cause === 'object' && 'message' in cause && typeof cause.message === 'string'
      ? cause.message
      : ''
  // Match known manager errors without exposing arbitrary error payloads or Cookie data.
  if (message === 'permission confirm timeout')
    return new Error('脚本管理器的 Cookie 授权窗口已超时。请重新发起连接，并在弹出的授权窗口中确认允许。')
  if (message === 'permission denied' || message === 'permission not allowed')
    return new Error('脚本管理器已拒绝 Cookie 权限。请在 115Master 脚本设置中允许访问 115.com 的 Cookie，再重新发起连接。')
  if (message === 'hostname must be in the definition of connect' || message === 'permission not requested' || message === 'grant is undefined')
    return new Error('脚本管理器未授予所需的 Cookie 或 115.com 权限。请更新并启用包含 MCP bridge 的 115Master 脚本。')
  if (message === 'Invalid Argument Type')
    return new Error('脚本管理器不接受 Cookie 查询参数。请更新脚本管理器和 115Master 后重试。')
  return new Error('无法读取 115 登录凭据。请检查脚本管理器的 Cookie 权限后重新发起连接，或使用独立登录页。')
}

async function listSessionCookies() {
  const manager = GM_cookie as typeof GM_cookie | ScriptCatCookieApi | undefined
  const details = { domain: '115.com' }
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Error('等待 Cookie 授权超时。请在脚本管理器中允许读取 115 Cookie，然后重新发起连接。')
  const unsupported = new Error('当前脚本管理器无法读取登录 Cookie。请检查权限或换用支持此权限的 ScriptCat 或 Tampermonkey。')
  try {
    return await new Promise<BridgeCookie[]>((resolve, reject) => {
      const callback: CookieCallback = (values, error) => {
        if (error) {
          reject(cookieAccessError(error))
          return
        }
        if (!Array.isArray(values)) {
          reject(new Error('脚本管理器返回了不兼容的 Cookie 数据。请更新脚本管理器后重试，或使用独立登录页。'))
          return
        }
        resolve(values.filter(isAuthCookie).map(({ name, value, domain, path, secure, httpOnly, expirationDate }) => ({
          name,
          value,
          domain,
          path,
          secure,
          httpOnly,
          expirationDate,
        })))
      }

      timer = setTimeout(() => reject(timedOut), 60_000)
      try {
        if (manager && 'list' in manager && typeof manager.list === 'function') {
          manager.list(details, callback)
        }
        else if (typeof manager === 'function') {
          manager('list', details, callback)
        }
        else {
          reject(unsupported)
        }
      }
      catch (cause) {
        reject(cookieAccessError(cause))
      }
    })
  }
  finally {
    clearTimeout(timer)
  }
}

export async function transferMcpSession({ port, token, host, id }: BridgeRequest, signal: AbortSignal) {
  if (!parseBridgeRequest(String(port), token, host, id))
    throw new Error('连接链接无效，请从 MCP 重新发起连接。')
  if (host && !globalThis.crypto?.subtle)
    throw new Error('浏览器无法加密登录凭据。请在 HTTPS 的 115Master 页面中重试。')
  if (signal.aborted)
    return
  const cookies = await listSessionCookies()
  if (signal.aborted)
    return
  if (!cookies.length)
    throw new Error('没有可用的 115 登录凭据。请确认已登录 115，且脚本管理器允许读取 HttpOnly Cookie。')
  if (typeof GM_xmlhttpRequest !== 'function')
    throw new TypeError('当前脚本管理器无法访问本机服务。请换用支持跨域请求的脚本管理器。')

  const origin = new URL(`http://${host || '127.0.0.1'}:${port}`).origin
  const url = `${origin}/bridge${host ? `/${id}` : ''}`
  const context = `115master-mcp:bridge:v1:${origin}:${id}`
  const envelope = host ? await sealBridgeMessage(token, `${context}:request`, { cookies }) : undefined
  if (signal.aborted)
    return
  const destination = host ? '局域网 MCP' : '本机 MCP'
  const unavailable = new Error(host
    ? `无法连接局域网 MCP（${host}:${port}）。请确认登录命令仍在运行、两台设备互通，且防火墙和脚本管理器允许访问此地址。`
    : '无法连接本机 MCP。请确认它仍在运行，重新发起连接后再试。')
  let cleanup: (() => void) | undefined
  await new Promise<void>((resolve, reject) => {
    let request: ReturnType<typeof GM_xmlhttpRequest>
    try {
      request = GM_xmlhttpRequest({
        method: 'POST',
        url,
        anonymous: true,
        redirect: 'error',
        timeout: 60000,
        headers: {
          ...(!host ? { Authorization: `Bearer ${token}` } : {}),
          'Content-Type': 'application/json',
        },
        data: JSON.stringify(envelope || { cookies }),
        onload({ status, finalUrl, responseText }) {
          if (finalUrl && finalUrl !== url) {
            reject(unavailable)
          }
          else if (status >= 200 && status < 300) {
            if (envelope) {
              void (async () => {
                if (signal.aborted || typeof responseText !== 'string' || responseText.length > 90_000)
                  throw new Error('Invalid response')
                const receipt = await openBridgeMessage(token, `${context}:response:${envelope.iv}`, JSON.parse(responseText))
                if (!receipt || typeof receipt !== 'object' || !('authenticated' in receipt) || receipt.authenticated !== true)
                  throw new Error('Invalid response')
                resolve()
              })().catch(() => reject(new Error('无法验证局域网 MCP 的连接结果。请在 MCP 所在设备运行 status 检查登录状态，必要时重新发起连接。')))
            }
            else {
              resolve()
            }
          }
          else if (status === 400 || status === 401) {
            reject(new Error(`${destination} 无法验证登录凭据。请在浏览器重新登录 115，然后重新发起连接。`))
          }
          else if (status === 403 || status === 409 || status === 410) {
            reject(new Error(`${destination} 未接受此次连接。请重新发起连接并检查 115 登录状态。`))
          }
          else {
            reject(unavailable)
          }
        },
        onerror: () => reject(unavailable),
        ontimeout: () => reject(new Error(`等待${destination}响应超时。请检查脚本管理器的地址访问授权和网络，然后重新发起连接。`)),
        onabort: () => reject(unavailable),
      })
    }
    catch {
      reject(unavailable)
      return
    }

    function abort() {
      request?.abort()
      reject(unavailable)
    }

    signal.addEventListener('abort', abort, { once: true })
    cleanup = () => signal.removeEventListener('abort', abort)
  }).finally(() => cleanup?.())
}
