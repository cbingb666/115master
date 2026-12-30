import type { IRequest, RequestOptions, ResponseType } from '@115master/shared'
import { buildRequestUrl, InfraError, preparePost } from '@115master/shared'
import { MagnetBudget } from './budget'
import { createNullObject, getNatives } from './natives'

const ORIGIN_115 = 'https://115.com'
const REFERER_115 = 'https://115.com/'
const DEFAULT_TIMEOUT = 10_000

interface AllowedEndpoint {
  readonly method: 'GET' | 'POST'
  readonly origin: string
  readonly pathname: string
}

/**
 * 第三方页面硬编码白名单：仅放行 4 个官方主机、10 种方法与路径组合
 * （覆盖账号校验、原装 FileBrowserDialog 目录浏览/自然排序回退/搜索/文件夹信息、快捷入口、默认与最近保存目录、新建文件夹、添加离线任务；
 * 显式禁止删除、重命名与修改 115 全局目录排序）。
 */
const ALLOWED_ENDPOINTS: readonly AllowedEndpoint[] = Object.freeze([
  { method: 'GET', origin: 'https://my.115.com', pathname: '/' },
  { method: 'GET', origin: 'https://webapi.115.com', pathname: '/files' },
  { method: 'GET', origin: 'https://aps.115.com', pathname: '/natsort/files.php' },
  { method: 'GET', origin: 'https://webapi.115.com', pathname: '/files/search' },
  { method: 'GET', origin: 'https://webapi.115.com', pathname: '/category/shortcut' },
  { method: 'GET', origin: 'https://webapi.115.com', pathname: '/category/get' },
  { method: 'GET', origin: 'https://webapi.115.com', pathname: '/offine/downpath' },
  { method: 'POST', origin: 'https://webapi.115.com', pathname: '/files/add' },
  { method: 'GET', origin: 'https://clouddownload.115.com', pathname: '/web/' },
  { method: 'POST', origin: 'https://clouddownload.115.com', pathname: '/web/' },
])

export function assertAllowedMagnetEndpoint(method: string, target: URL): void {
  if (target.username || target.password)
    throw new InfraError('禁止携带非法的 URL 凭据', target.href)

  const upperMethod = method.toUpperCase()
  const allowed = ALLOWED_ENDPOINTS.some(entry =>
    entry.method === upperMethod
    && entry.origin === target.origin
    && entry.pathname === target.pathname,
  )
  if (!allowed)
    throw new InfraError('禁止访问非白名单 115 磁力接口', target.href)

  if (target.origin === 'https://clouddownload.115.com' && upperMethod === 'GET') {
    const params = target.searchParams
    const page = params.get('page') ?? ''
    if (params.size !== 2 || params.get('ac') !== 'task_lists' || !/^[1-9]\d*$/.test(page) || !Number.isSafeInteger(Number(page)))
      throw new InfraError('禁止访问非白名单任务参数', target.href)
  }

  if (target.origin === 'https://my.115.com' && target.pathname === '/') {
    const ctValues = target.searchParams.getAll('ct')
    const acValues = target.searchParams.getAll('ac')
    if (ctValues.length !== 1 || ctValues[0] !== 'ajax' || acValues.length !== 1 || acValues[0] !== 'get_user_aq')
      throw new InfraError('禁止访问非白名单账号参数', target.href)
  }
}

function parseResponseHeaders(headerStr: string): Record<string, string> {
  const headers = createNullObject<Record<string, string>>()
  if (!headerStr)
    return headers
  for (const line of headerStr.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed)
      continue
    const idx = trimmed.indexOf(':')
    if (idx > 0) {
      const key = trimmed.slice(0, idx).trim().toLowerCase()
      const value = trimmed.slice(idx + 1).trim()
      headers[key] = value
    }
  }
  return headers
}

export class MagnetDirectRequest implements IRequest {
  options: RequestOptions = {
    timeout: DEFAULT_TIMEOUT,
    cache: 'no-cache',
    redirect: 'error',
  }

  constructor(private readonly budget?: MagnetBudget) {}

  async request(url: string, _options: RequestOptions = {}): Promise<ResponseType> {
    return this.budget ? this.budget.run(() => this.send(url, _options), _options.signal ?? undefined) : this.send(url, _options)
  }

  get(url: string, options?: RequestOptions): Promise<ResponseType> {
    return this.request(url, { ...options, method: 'GET' })
  }

  post(url: string, options?: RequestOptions): Promise<ResponseType> {
    return this.request(url, preparePost({ ...this.options, ...options }))
  }

  private async send(url: string, _options: RequestOptions): Promise<ResponseType> {
    const natives = getNatives()
    const gmXhr = natives.gmXmlHttpRequest
    if (typeof gmXhr !== 'function')
      throw new InfraError('GM_xmlhttpRequest 不可用', url)

    const options = { ...this.options, ..._options }
    const method = (options.method || 'GET').toUpperCase()
    const requestUrl = buildRequestUrl(url, options.params, 'set')
    const target = new natives.URL(requestUrl)
    assertAllowedMagnetEndpoint(method, target)

    const headers = createNullObject<Record<string, string>>()
    if (options.headers) {
      const normalized = new Headers(options.headers)
      normalized.forEach((value, key) => {
        const lower = key.toLowerCase()
        if (lower !== 'origin' && lower !== 'referer')
          headers[key] = value
      })
    }
    // 强制覆写 Origin / Referer，避免向 115 泄漏第三方网页 URL
    headers.Origin = ORIGIN_115
    headers.Referer = REFERER_115

    let data: string | undefined
    if (options.body instanceof natives.URLSearchParams || options.body instanceof URLSearchParams) {
      data = options.body.toString()
      if (!Object.keys(headers).some(key => key.toLowerCase() === 'content-type'))
        headers['Content-Type'] = 'application/x-www-form-urlencoded;charset=UTF-8'
    }
    else if (typeof options.body === 'string') {
      data = options.body
    }

    return new Promise<ResponseType>((resolve, reject) => {
      const signal = options.signal
      let settled = false
      let handle: { abort: () => void } | undefined

      const cleanup = () => {
        if (signal)
          natives.call.call(natives.removeEventListener, signal, 'abort', handleAbort)
      }

      const fail = (error: unknown) => {
        if (settled)
          return
        settled = true
        cleanup()
        reject(error)
      }

      function handleAbort() {
        handle?.abort()
        fail(signal?.reason ?? new DOMException('请求已取消', 'AbortError'))
      }

      if (signal?.aborted) {
        handleAbort()
        return
      }
      if (signal)
        natives.call.call(natives.addEventListener, signal, 'abort', handleAbort, { once: true })

      const xhrDetails = createNullObject<Record<string, unknown>>()
      xhrDetails.method = method
      xhrDetails.url = target.href
      xhrDetails.headers = headers
      if (data !== undefined)
        xhrDetails.data = data
      xhrDetails.anonymous = false
      xhrDetails.nocache = true
      xhrDetails.timeout = options.timeout ?? DEFAULT_TIMEOUT
      xhrDetails.redirect = 'error'
      xhrDetails.onload = (rawResponse: {
        status: number
        statusText?: string
        responseText?: string
        response?: unknown
        responseHeaders?: string
        finalUrl?: string
      }) => {
        try {
          if (settled)
            return

          const status = Number(rawResponse.status)
          const parsedHeaders = parseResponseHeaders(rawResponse.responseHeaders ?? '')
          this.budget?.stop(status, parsedHeaders['retry-after'])
          if (!Number.isFinite(status) || status < 200 || status >= 300) {
            fail(new InfraError('115 接口返回非 2xx 状态', target.href, status))
            return
          }

          if (rawResponse.finalUrl) {
            const finalTarget = new natives.URL(rawResponse.finalUrl, target)
            if (finalTarget.origin !== target.origin || finalTarget.pathname !== target.pathname || finalTarget.search !== target.search) {
              fail(new InfraError('115 接口发生非预期重定向', target.href, status))
              return
            }
            try {
              assertAllowedMagnetEndpoint(method, finalTarget)
            }
            catch {
              fail(new InfraError('115 接口发生非预期重定向', target.href, status))
              return
            }
          }

          const textBody = typeof rawResponse.responseText === 'string'
            ? rawResponse.responseText
            : typeof rawResponse.response === 'string'
              ? rawResponse.response
              : ''
          if (this.budget) {
            let json
            try {
              json = natives.jsonParse(textBody)
            }
            catch {
              if (/waf|访问过于频繁|请求被拦截/i.test(textBody))
                this.budget.stop(405, parsedHeaders['retry-after'])
            }
            for (const row of [json, ...Array.isArray(json?.result) ? json.result : []]) {
              for (const code of [row?.errNo, row?.errcode, row?.errno, row?.code, row?.msg_code])
                this.budget.stop(Number(code), parsedHeaders['retry-after'])
            }
          }
          const responseHeaders = new Headers()
          for (const [k, v] of Object.entries(parsedHeaders))
            responseHeaders.append(k, v)

          const response = new Response(textBody, {
            status,
            statusText: rawResponse.statusText ?? '',
            headers: responseHeaders,
          })
          // 锁定 text() 与 json() 为实例自有属性并使用 document-start 快照，防页面篡改 Response.prototype.text / JSON.parse
          Object.defineProperty(response, 'text', {
            value: async () => textBody,
            configurable: true,
          })
          Object.defineProperty(response, 'json', {
            value: async () => natives.jsonParse(textBody),
            configurable: true,
          })
          if (rawResponse.finalUrl) {
            Object.defineProperty(response, 'url', {
              value: rawResponse.finalUrl,
              configurable: true,
            })
          }

          settled = true
          cleanup()
          resolve(response)
        }
        catch (error) {
          fail(error)
        }
      }
      xhrDetails.onerror = () => {
        fail(new InfraError('115 接口网络请求失败', target.href, undefined, true))
      }
      xhrDetails.ontimeout = () => {
        fail(new InfraError('115 接口请求超时', target.href, undefined, true))
      }
      xhrDetails.onabort = () => {
        fail(new DOMException('请求已取消', 'AbortError'))
      }

      handle = gmXhr(xhrDetails as unknown as Parameters<typeof gmXhr>[0])
    })
  }
}

export const magnetBudget = new MagnetBudget()
export const magnetRequest = new MagnetDirectRequest(magnetBudget)
