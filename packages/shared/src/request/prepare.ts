import type { RequestOptions } from './types.ts'

export function buildRequestUrl(url: string, params?: unknown, mode: 'append' | 'set' = 'append'): string {
  if (!params)
    return url
  const target = new URL(url)
  for (const [key, value] of Object.entries(params)) {
    if (value != null)
      target.searchParams[mode](key, String(value))
  }
  return target.href
}

/** 字段名不区分大小写，FormData 的 boundary 由浏览器生成。 */
export function preparePost(options: RequestOptions): RequestOptions {
  const { data, ...init } = options
  const headers = new Headers(options.headers)
  const type = headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  let body = init.body
  if (body == null && data != null) {
    if (type === 'application/json') {
      body = JSON.stringify(data)
    }
    else if (type === 'multipart/form-data') {
      const form = new FormData()
      for (const [key, value] of Object.entries(data))
        form.append(key, value as string | Blob)
      body = form
    }
    else if (!type || type === 'application/x-www-form-urlencoded') {
      body = new URLSearchParams(data as Record<string, string>)
    }
    else {
      body = String(data)
    }
  }
  if (body instanceof FormData)
    headers.delete('content-type')
  else if (!type && (typeof body === 'string' || body instanceof URLSearchParams))
    headers.set('content-type', 'application/x-www-form-urlencoded; charset=UTF-8')
  return { ...init, method: 'POST', body, headers }
}
