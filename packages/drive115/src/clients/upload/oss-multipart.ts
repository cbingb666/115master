export function isOssHost(url: URL): boolean {
  return url.protocol === 'https:' && !url.port && !url.username && !url.password
    && /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]\.oss-cn-shenzhen\.aliyuncs\.com$/.test(url.hostname)
}

/**
 * 计算 OSS REST API 签名（HMAC-SHA1）
 *
 * @see https://help.aliyun.com/zh/oss/developer-reference/signature-v1
 */
export async function ossSign(
  method: string,
  bucket: string,
  object: string,
  secret: string,
  date: string,
  params: Record<string, string> = {},
  headers: Record<string, string> = {},
): Promise<string> {
  const contentMD5 = headers['Content-MD5'] || ''
  const contentType = headers['Content-Type'] || ''

  const canonicalHeaders = Object.entries(headers)
    .filter(([k]) => k.startsWith('x-oss-'))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k.toLowerCase()}:${v.trim()}`)
    .join('\n')

  const canonicalResource = paramsStr(bucket, object, params)
  const stringToSign = `${method}\n${contentMD5}\n${contentType}\n${date}\n${canonicalHeaders}\n${canonicalResource}`

  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(stringToSign))
  return btoa(String.fromCharCode(...new Uint8Array(sig)))
}

function paramsStr(bucket: string, object: string, params: Record<string, string>): string {
  const qs = Object.entries(params)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => v ? `${k}=${v}` : k)
    .join('&')
  return `/${bucket}/${object}${qs ? `?${qs}` : ''}`
}
