export function parseResourceUrl(value: string, origin = globalThis.location?.origin): URL {
  const url = new URL(value)
  if (url.protocol === 'http:' || url.protocol === 'https:')
    return url
  if (url.protocol === 'blob:' && origin && origin !== 'null' && url.origin === origin)
    return url
  throw new Error('资源链接无效')
}
