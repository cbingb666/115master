import type { IRequest, IRequestCache, RequestOptions, ResponseType } from '@115master/shared'
import { buildRequestUrl, InfraError, preparePost } from '@115master/shared'
import { GM_info, GM_xmlhttpRequest } from 'vite-plugin-monkey/dist/client'
import { httpRequestCache } from '@/utils/cache/httpCache'
import { withAccountGate } from './accountGate'

type GMRequestOptions = RequestOptions & { maxResponseBytes?: number, cookie?: string, managerRedirect?: boolean }

/** 默认请求选项 */
const DEFAULT_OPTIONS: RequestOptions = {
  cacheStatus: [200],
  cache: 'no-cache',
}

function isChrome() {
  return GM_info?.userAgentData?.brands?.some(brand => brand.brand === 'Google Chrome') ?? false
}

/** GM实现 */
export class GMRequest implements IRequest {
  /** 请求选项 */
  options: RequestOptions = {}
  /** 缓存实例 */
  private cache?: IRequestCache

  constructor(options: RequestOptions = {}, cache?: IRequestCache) {
    this.options = {
      ...DEFAULT_OPTIONS,
      ...options,
    }
    this.cache = cache
  }

  async request(
    url: string,
    _options: GMRequestOptions = {},
  ): Promise<ResponseType> {
    const options = { ...this.options, ..._options }
    const requestUrl = buildRequestUrl(url, options.params, 'set')
    const target = new URL(requestUrl)
    const trusted = target.protocol === 'https:' && (target.hostname === '115.com' || target.hostname.endsWith('.115.com'))
    const anonymous = options.credentials === 'omit'
      || (options.credentials === 'same-origin' ? target.origin !== location.origin : !trusted && options.credentials !== 'include')
    const redirect = options.redirect ?? (options.managerRedirect ? undefined : isChrome() ? 'manual' : 'follow')

    /** 检查是否启用缓存 */
    const useCache = options.cache !== 'no-cache' && this.cache

    // 如果启用缓存，尝试从缓存中获取响应
    if (useCache) {
      const cachedResponse = await this.cache!.get(requestUrl, options)
      if (cachedResponse) {
        return cachedResponse
      }
    }

    const perform = () => new Promise<ResponseType>((resolve, reject) => {
      const signal = options.signal
      let settled = false
      let request: ReturnType<typeof GM_xmlhttpRequest> | undefined

      function cleanup() {
        signal?.removeEventListener('abort', handleAbort)
      }

      function fail(error: unknown) {
        if (settled)
          return
        settled = true
        cleanup()
        reject(error)
      }

      function handleAbort() {
        request?.abort()
        fail(signal?.reason ?? new DOMException('请求已取消', 'AbortError'))
      }

      if (signal?.aborted) {
        handleAbort()
        return
      }
      signal?.addEventListener('abort', handleAbort, { once: true })

      const limit = options.maxResponseBytes
      function exceedsLimit(bytes: number) {
        if (limit === undefined || !(bytes > limit))
          return false
        fail(new RangeError('响应内容超出大小限制'))
        return true
      }

      const requestHeaders = new Headers(options.headers)
      let requestData: BodyInit | undefined = options.body as BodyInit | undefined
      if (requestData instanceof URLSearchParams) {
        requestData = requestData.toString()
        if (!requestHeaders.has('content-type'))
          requestHeaders.set('content-type', 'application/x-www-form-urlencoded;charset=UTF-8')
      }

      request = GM_xmlhttpRequest({
        method: options.method || 'GET',
        url: requestUrl,
        anonymous,
        ...(options.cookie === undefined ? {} : { cookie: options.cookie }),
        headers: Object.fromEntries(requestHeaders),
        data: requestData,
        timeout: options.timeout || 5000,
        responseType: options.responseType,
        nocache: !useCache,
        redirect,
        onprogress: limit === undefined
          ? undefined
          : ({ loaded, total, lengthComputable }) => {
              if (exceedsLimit(lengthComputable ? Math.max(loaded, total) : loaded))
                request?.abort()
            },
        onload: async (rawResponse) => {
          try {
            if (redirect === 'error' && rawResponse.finalUrl) {
              const finalTarget = new URL(rawResponse.finalUrl, target)
              if (finalTarget.origin !== target.origin || finalTarget.pathname !== target.pathname) {
                fail(new InfraError('请求发生非预期重定向', requestUrl, undefined, true))
                return
              }
            }

            /** 解析响应头 */
            const headers = this.parseResponseHeaders(
              rawResponse.responseHeaders,
            )

            if (settled || exceedsLimit(Number(headers['content-length'] ?? 0))
              || (rawResponse.response instanceof ArrayBuffer && exceedsLimit(rawResponse.response.byteLength))) {
              return
            }

            /** 创建Headers对象 */
            const responseHeaders = new Headers()
            Object.entries(headers).forEach(([key, value]) => {
              responseHeaders.append(key, value)
            })

            const response = new Response(rawResponse.response, {
              status: rawResponse.status,
              statusText: rawResponse.statusText,
              headers: responseHeaders,
            })
            if (rawResponse.finalUrl) {
              Object.defineProperty(response, 'url', {
                value: rawResponse.finalUrl,
                configurable: true,
              })
            }

            // 如果启用缓存，将响应存入缓存
            if (useCache)
              await this.cache!.set(requestUrl, response.clone(), options)
            if (settled)
              return
            settled = true
            cleanup()
            resolve(response)
          }
          catch (error) {
            fail(error)
          }
        },
        onerror: (e) => {
          fail(new InfraError('请求失败', requestUrl, undefined, true, e.error))
        },
        ontimeout: () => {
          fail(new InfraError('请求超时', requestUrl, undefined, true))
        },
        onabort: () => fail(new DOMException('请求已取消', 'AbortError')),
      })
    })
    return withAccountGate(requestUrl, {
      method: options.method || 'GET',
      signal: options.signal ?? undefined,
      timeout: options.timeout,
    }, perform)
  }

  get(url: string, options?: GMRequestOptions): Promise<ResponseType> {
    return this.request(url, { ...options, method: 'GET' })
  }

  post(url: string, options?: RequestOptions): Promise<ResponseType> {
    return this.request(url, preparePost({ ...this.options, ...options }))
  }

  /**
   * 获取缓存管理器
   * @returns 缓存管理器实例
   */
  getCache(): IRequestCache | undefined {
    return this.cache
  }

  private parseResponseHeaders(headerStr: string): Record<string, string> {
    const headers: Record<string, string> = {}
    if (!headerStr)
      return headers

    const headerPairs = headerStr.split('\n')
    for (let i = 0; i < headerPairs.length; i++) {
      const headerPair = headerPairs[i].trim()
      if (headerPair) {
        const index = headerPair.indexOf(':')
        if (index > 0) {
          const key = headerPair.substring(0, index).trim()
          const val = headerPair.substring(index + 1).trim()
          headers[key.toLowerCase()] = val
        }
      }
    }
    return headers
  }
}

/** 带缓存的 GMRequest 实例 */
export const GMRequestInstance = new GMRequest({}, httpRequestCache)
