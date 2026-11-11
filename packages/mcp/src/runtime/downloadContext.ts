import { Cookie, CookieJar } from 'tough-cookie'

/** Keep link acquisition and byte transfer independent of the Node default UA. */
export const DOWNLOAD_USER_AGENT = 'node'

interface DownloadAuthorization { jar: CookieJar, expires: number }
const authorizations = new WeakMap<CookieJar, Map<string, DownloadAuthorization>>()
const accountCookie = /^(?:UID|CID|SEID|KID|PHPSESSID|session|sessionid)$/i

export function isDownloadEndpoint(url: URL) {
  return (url.hostname === 'webapi.115.com' && url.pathname === '/files/download')
    || (url.hostname === 'proapi.115.com' && url.pathname === '/app/chrome/downurl')
}

export function isWebDownloadCookie(url: URL, raw: string) {
  const cookie = Cookie.parse(raw)
  return url.hostname === 'webapi.115.com' && url.pathname === '/files/download' && !!cookie && !accountCookie.test(cookie.key)
}

/** Only cookies minted by this download response may accompany its URL. */
export async function captureDownloadAuthorization(owner: CookieJar, url: URL, response: Response) {
  if (url.hostname !== 'webapi.115.com' || url.pathname !== '/files/download' || !response.ok)
    return
  const value: unknown = await response.clone().json().catch(() => undefined)
  if (!value || typeof value !== 'object' || !('file_url' in value) || typeof value.file_url !== 'string')
    return
  const jar = new CookieJar()
  for (const raw of response.headers.getSetCookie()) {
    const cookie = Cookie.parse(raw)
    if (cookie && isWebDownloadCookie(url, raw))
      await jar.setCookie(cookie, url.href, { ignoreError: true })
  }
  let items = authorizations.get(owner)
  if (!items) {
    items = new Map()
    authorizations.set(owner, items)
  }
  for (const [key, item] of items) {
    if (item.expires <= Date.now())
      items.delete(key)
  }
  if (items.size >= 64)
    items.delete(items.keys().next().value!)
  items.set(value.file_url, { jar, expires: Date.now() + 5 * 60_000 })
}

export async function downloadCookieJar(owner: CookieJar, url: string) {
  const item = authorizations.get(owner)?.get(url)
  return item && item.expires > Date.now() ? item.jar.clone() : new CookieJar()
}
