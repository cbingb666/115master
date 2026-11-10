import type { IRequest, RequestOptions } from '@115master/shared'
import type { CookieJar } from 'tough-cookie'
import { AsyncLocalStorage } from 'node:async_hooks'
import { Share } from '@115master/drive115'
import { InfraError } from '@115master/shared'

const requestSignal = new AsyncLocalStorage<AbortSignal | undefined>()
const apiHosts = new Set<string>(Object.values(Share.CONSTANT.HOST_115))
const downloadSuffixes = ['.115.com', '.115cdn.net', '.115vod.com', '.anxia.com']
const ossBucketHost = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]\.oss-cn-shenzhen\.aliyuncs\.com$/
const redirectStatuses = new Set([301, 302, 303, 307, 308])
const safeRedirectHeaders = new Set(['accept', 'accept-encoding', 'accept-language', 'range', 'user-agent'])
const formContentType = 'application/x-www-form-urlencoded'

export function runWithSignal<T>(signal: AbortSignal | undefined, fn: () => T): T {
  return requestSignal.run(signal, fn)
}

function requestUrl(input: string, base?: URL): URL {
  let url: URL
  try {
    url = new URL(input, base)
  }
  catch {
    throw new InfraError('Invalid 115 request URL', '')
  }

  const { hostname } = url
  if (url.protocol !== 'https:' || url.port || url.username || url.password
    || !(apiHosts.has(hostname) || downloadSuffixes.some(suffix => hostname.endsWith(suffix)) || ossBucketHost.test(hostname))) {
    throw new InfraError('Unsupported 115 request origin', '')
  }

  return url
}

function encodeBody(data: unknown, headers: Headers): BodyInit {
  const contentType = headers.get('content-type')?.toLowerCase() ?? formContentType
  if (contentType.includes('application/json'))
    return JSON.stringify(data)
  if (contentType.includes('multipart/form-data')) {
    const form = new FormData()
    for (const [key, value] of Object.entries(data as object)) {
      if (value instanceof Blob)
        form.append(key, value)
      else
        form.append(key, String(value))
    }
    headers.delete('content-type')
    return form
  }
  if (contentType.includes(formContentType))
    return new URLSearchParams(data as Record<string, string>)

  return String(data)
}

function combineSignals(signal?: AbortSignal | null, timeout?: number): AbortSignal | undefined {
  const signals = [requestSignal.getStore(), signal]
  if (timeout !== undefined)
    signals.push(AbortSignal.timeout(timeout))
  const active = signals.filter(item => item != null)
  return active.length ? AbortSignal.any(active) : undefined
}

export class NodeRequest implements IRequest {
  constructor(
    readonly jar: CookieJar,
    private readonly options: { onCookiesChanged?: () => Promise<void> } = {},
  ) {}

  get(url: string, options?: RequestOptions): Promise<Response> {
    return this.request(url, { ...options, method: 'GET' })
  }

  post(url: string, options?: RequestOptions): Promise<Response> {
    return this.request(url, { ...options, method: 'POST' })
  }

  async request(input: string, options: RequestOptions = {}): Promise<Response> {
    let url = requestUrl(input)
    if (options.params) {
      for (const [key, value] of Object.entries(options.params)) {
        if (value != null)
          url.searchParams.append(key, String(value))
      }
    }

    let method = options.method?.toUpperCase() ?? 'GET'
    let headers = new Headers(options.headers)
    headers.delete('cookie')
    headers.delete('host')
    headers.delete('proxy-authorization')

    let body = options.body
    if (method !== 'GET' && method !== 'HEAD' && body == null && options.data != null)
      body = encodeBody(options.data, headers)
    if (method === 'POST' && typeof body === 'string' && !headers.has('content-type'))
      headers.set('content-type', `${formContentType}; charset=UTF-8`)

    const signal = combineSignals(options.signal, options.timeout)
    const redirects = options.redirect ?? 'follow'
    const allowCookies = options.credentials !== 'omit'
    for (let hop = 0; ; hop++) {
      signal?.throwIfAborted()
      const useCookies = allowCookies && !ossBucketHost.test(url.hostname)
      const requestHeaders = new Headers(headers)
      if (useCookies) {
        const cookies = await this.jar.getCookieString(url.href)
        if (cookies)
          requestHeaders.set('cookie', cookies)
      }

      let response: Response
      try {
        const init: RequestInit & { duplex?: 'half' } = {
          method,
          headers: requestHeaders,
          body,
          signal,
          redirect: 'manual',
        }
        if (body instanceof ReadableStream)
          init.duplex = 'half'
        response = await fetch(url, init)
      }
      catch {
        signal?.throwIfAborted()
        throw new InfraError('115 request failed', url.origin, undefined, true)
      }

      try {
        if (useCookies) {
          let changed = false
          for (const value of response.headers.getSetCookie()) {
            const cookie = await this.jar.setCookie(value, url.href, { ignoreError: true })
            changed ||= cookie !== undefined
          }
          if (changed)
            await this.options.onCookiesChanged?.()
        }
      }
      catch (error) {
        void response.body?.cancel().catch(() => {})
        throw error
      }

      const location = response.headers.get('location')
      if (!redirectStatuses.has(response.status) || !location || redirects === 'manual')
        return response

      void response.body?.cancel().catch(() => {})
      if (hop === 10 || redirects === 'error')
        throw new InfraError('115 request redirect rejected', url.origin)

      const nextUrl = requestUrl(location, url)
      if (((response.status === 301 || response.status === 302) && method === 'POST')
        || (response.status === 303 && method !== 'GET' && method !== 'HEAD')) {
        method = 'GET'
        body = undefined
        for (const header of ['content-type', 'content-length', 'content-encoding', 'content-language', 'content-location'])
          headers.delete(header)
      }

      if (nextUrl.origin !== url.origin) {
        if (method !== 'GET' && method !== 'HEAD')
          throw new InfraError('Cross-origin 115 request redirect rejected', url.origin)
        headers = new Headers([...headers].filter(([name]) => safeRedirectHeaders.has(name)))
      }
      if (body instanceof ReadableStream)
        throw new InfraError('Streaming 115 request cannot be redirected', url.origin)

      url = nextUrl
    }
  }
}
