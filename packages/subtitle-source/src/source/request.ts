import type { IRequest, RequestOptions } from '@115master/shared'

const redirects = new Set([301, 302, 303, 307, 308])

/** GM 跨域权限也用于局域网功能，字幕站返回的每一跳都必须在发请求前校验。 */
export async function requestSubtitle(
  request: IRequest,
  href: string,
  origins: readonly string[],
  options: Pick<RequestOptions, 'signal' | 'responseType'>,
) {
  let url = new URL(href)
  for (let hop = 0; hop <= 5; hop++) {
    options.signal?.throwIfAborted()
    if (url.protocol !== 'https:' || url.username || url.password || !origins.includes(url.origin))
      throw new Error('不受信任的字幕地址')

    const response = await request.get(url.href, { ...options, credentials: 'omit', redirect: 'manual' })
    if (response.ok)
      return { response, url }

    void response.body?.cancel().catch(() => {})
    const location = redirects.has(response.status) && response.headers.get('location')
    if (!location)
      throw new Error(`Subtitle request failed: ${response.status}`)
    url = new URL(location, url)
  }
  throw new Error('字幕请求重定向次数过多')
}
