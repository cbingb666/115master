import type { DataCache, IRequestCache, RequestOptions } from '@115master/shared'
import { appLogger } from '@/utils/logger'
import { DATA_CACHE_NAMESPACES, HTTP_CACHE_TTL_MS } from './const'
import { dataCache } from './twoLayerCache'

/** 可序列化的响应数据 */
export interface SerializableResponse {
  body: string | ArrayBuffer | null
  status: number
  statusText: string
  headers: Record<string, string>
  url: string
  type: string
  redirected: boolean
}

function generateCacheKey(url: string, options: RequestOptions = {}): string {
  const method = options.method || 'GET'
  let key = `${method}:${url}`
  if (options.params)
    key += `:params:${JSON.stringify(options.params)}`
  if (options.body) {
    try {
      const bodyStr = typeof options.body === 'string' ? options.body : JSON.stringify(options.body)
      key += `:body:${bodyStr}`
    }
    catch {
      key += `:body:${typeof options.body}`
    }
  }
  return key
}

async function serializeResponse(response: Response): Promise<SerializableResponse> {
  const cloned = response.clone()
  const headers: Record<string, string> = {}
  cloned.headers.forEach((value, key) => {
    headers[key] = value
  })

  let body: string | ArrayBuffer | null = null
  if (!cloned.bodyUsed) {
    const contentType = cloned.headers.get('content-type') || ''
    if (
      contentType.includes('application/json')
      || contentType.includes('text/')
      || contentType.includes('application/javascript')
      || contentType.includes('application/xml')
    ) {
      body = await cloned.text()
    }
    else {
      body = await cloned.arrayBuffer()
    }
  }

  return {
    body,
    status: cloned.status,
    statusText: cloned.statusText,
    headers,
    url: cloned.url,
    type: cloned.type,
    redirected: cloned.redirected,
  }
}

function deserializeResponse(serialized: SerializableResponse): Response {
  const headers = new Headers()
  Object.entries(serialized.headers).forEach(([key, value]) => {
    headers.append(key, value)
  })
  return new Response(serialized.body, {
    status: serialized.status,
    statusText: serialized.statusText,
    headers,
  })
}

/** 基于数据缓存层 `http` 命名空间的轻量请求缓存 */
export class HttpRequestCache implements IRequestCache {
  private readonly logger = appLogger.sub('HttpRequestCache')

  constructor(
    private readonly cache: DataCache = dataCache,
    private readonly defaultTtlMs: number = HTTP_CACHE_TTL_MS,
  ) {}

  async get(url: string, options: RequestOptions = {}): Promise<Response | null> {
    const key = generateCacheKey(url, options)
    const serialized = await this.cache.get<SerializableResponse>(DATA_CACHE_NAMESPACES.http, key)
    if (!serialized)
      return null
    return deserializeResponse(serialized)
  }

  async set(url: string, response: Response, options: RequestOptions = {}): Promise<void> {
    const cacheStatus = options.cacheStatus || [200]
    if (!cacheStatus.includes(response.status))
      return

    try {
      const key = generateCacheKey(url, options)
      const serialized = await serializeResponse(response)
      const ttlMs = options.cacheTime || this.defaultTtlMs
      await this.cache.set(DATA_CACHE_NAMESPACES.http, key, serialized, { ttlMs })
    }
    catch {
      this.logger.error('缓存响应失败')
    }
  }

  async remove(url: string, options: RequestOptions = {}): Promise<void> {
    const key = generateCacheKey(url, options)
    await this.cache.remove(DATA_CACHE_NAMESPACES.http, key)
  }

  async clear(): Promise<void> {
    await this.cache.clearNamespace(DATA_CACHE_NAMESPACES.http)
  }
}

/** 请求层共用的 HTTP 缓存实例 */
export const httpRequestCache = new HttpRequestCache()
