import type { GM_xmlhttpRequest as Request } from 'vite-plugin-monkey/dist/client'
import PKG from '../../package.json'

const aboutLinks = new Set([
  PKG.homepage,
  `${PKG.homepage}/releases`,
  `${PKG.homepage}/releases/latest/download/115master.user.js`,
  `${PKG.bugs.url}/new/choose`,
  PKG.funding,
])
const feedbackForm = `${PKG.bugs.url}/new`
const mockScriptVersion = typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('scriptVersion')?.trim() || '0.0.0-mock'
  : '0.0.0-mock'

export { GM_addValueChangeListener, GM_getValue, GM_removeValueChangeListener, GM_setValue } from '../../testing/gmValues'

export const GM_info = {
  script: {
    name: '115Master 本地演示',
    version: mockScriptVersion,
    author: '115Master',
    description: '虚构数据，每次刷新重置',
    homepage: '',
    supportURL: '',
  },
  userAgentData: { platform: navigator.platform, brands: [] },
  scriptHandler: 'Local mock',
  version: '0.0.0',
}

export const unsafeWindow = globalThis

export function GM_openInTab(value: string) {
  const url = new URL(value, location.href)
  if (url.hostname === '115.com' && url.hash.startsWith('#/')) {
    url.href = `${location.origin}/${location.search}${url.hash}`
  }
  const isAllowedExternalLink = aboutLinks.has(url.href) || `${url.origin}${url.pathname}` === feedbackForm
  if (url.origin !== location.origin && url.protocol !== 'blob:' && !isAllowedExternalLink)
    throw new Error(`本地演示不支持外部页面 ${url.origin}`)
  const tab = window.open(url.href, '_blank', 'noopener')
  return { close: () => tab?.close(), closed: !tab }
}

export function GM_notification(message: string | { text?: string }) {
  window.dispatchEvent(new CustomEvent('mock:notification', { detail: typeof message === 'string' ? message : message.text }))
}

export function GM_registerMenuCommand(caption: string, _onClick: () => void): string {
  return caption
}

export function GM_unregisterMenuCommand(_captionOrId: string | number) {}

export function GM_xmlhttpRequest(details: Parameters<typeof Request>[0]) {
  const controller = new AbortController()
  const url = new URL(details.url, location.href)
  if (url.origin === 'https://api.themoviedb.org' && url.pathname === '/3/authentication') {
    const timer = setTimeout(() => {
      if (controller.signal.aborted)
        return
      const rejected = new Headers(details.headers).get('authorization') === 'Bearer mock-source-invalid'
      const body = JSON.stringify({ success: !rejected })
      const event = {
        status: rejected ? 401 : 200,
        statusText: rejected ? 'Unauthorized' : 'OK',
        response: body,
        responseText: body,
        responseXML: null,
        responseHeaders: `content-type: application/json\r\ncontent-length: ${body.length}`,
        finalUrl: url.href,
        readyState: 4,
        context: details.context,
      } satisfies Parameters<NonNullable<typeof details.onload>>[0]
      details.onload?.call(event, event)
    }, 0)
    return {
      abort: () => {
        clearTimeout(timer)
        controller.abort()
        details.onabort?.()
      },
    }
  }
  const libreDmm = ['www.libredmm.com', 'pics.dmm.co.jp', 'awsimgsrc.dmm.co.jp'].includes(url.hostname)
    && new URLSearchParams(location.search).has('libreDmm')
  const requestUrl = libreDmm ? `${location.origin}/mock-film-refresh/${url.host}${url.pathname}` : url.href
  if (!libreDmm && url.origin !== location.origin && url.protocol !== 'blob:')
    throw new Error(`本地演示未实现请求 ${details.method ?? 'GET'} ${url.origin}${url.pathname}`)
  const timeout = details.timeout ? setTimeout(() => controller.abort(new DOMException('本地请求超时', 'TimeoutError')), details.timeout) : undefined
  void fetch(requestUrl, { method: details.method, body: details.data, headers: details.headers, signal: controller.signal })
    .then(async (response) => {
      const body = details.responseType === 'arraybuffer'
        ? await response.arrayBuffer()
        : details.responseType === 'blob'
          ? await response.blob()
          : details.responseType === 'json' ? await response.json() : await response.text()
      const event = {
        status: response.status,
        statusText: response.statusText,
        response: body,
        responseText: typeof body === 'string' ? body : '',
        responseXML: null,
        responseHeaders: [...response.headers].map(([key, value]) => `${key}: ${value}`).join('\r\n'),
        finalUrl: libreDmm ? url.href : response.url,
        readyState: 4,
        context: details.context,
      } satisfies Parameters<NonNullable<typeof details.onload>>[0]
      details.onload?.call(event, event)
    })
    .catch((error: unknown) => {
      const event = {
        status: 0,
        statusText: '',
        response: '',
        responseText: '',
        responseXML: null,
        responseHeaders: '',
        readyState: 4,
        error: error instanceof Error ? error.message : String(error),
      } satisfies Parameters<NonNullable<typeof details.onerror>>[0]
      if (controller.signal.aborted) {
        if (controller.signal.reason instanceof DOMException && controller.signal.reason.name === 'TimeoutError')
          details.ontimeout?.()
        else
          details.onabort?.()
      }
      else {
        details.onerror?.call(event, event)
      }
    })
    .finally(() => clearTimeout(timeout))
  return { abort: () => controller.abort() }
}

function unsupportedCookies(): never {
  throw new Error('本地演示不提供真实登录凭据或 MCP 会话授权')
}

export const GM_cookie = { list: unsupportedCookies, set: unsupportedCookies, delete: unsupportedCookies }
