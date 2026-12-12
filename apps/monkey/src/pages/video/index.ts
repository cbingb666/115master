import { GM_cookie, GM_info } from '$'
import { Share } from '@115master/drive115'

interface VideoCookie {
  name: string
  value: string
  expirationDate: number
}

export function setVideoCookie(cookieDetail: VideoCookie, signal?: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason)
      return
    }
    const iframe = document.createElement('iframe')
    iframe.src = `${Share.CONSTANT.URL_115.DL}/video/token`
    iframe.style.display = 'none'
    const timer = setTimeout(() => finish(new Error('原画授权超时，请重试')), 10000)

    function finish(error?: unknown) {
      clearTimeout(timer)
      window.removeEventListener('message', message)
      signal?.removeEventListener('abort', abort)
      iframe.remove()
      if (error) {
        reject(error)
        return
      }
      resolve('success')
    }

    function abort() {
      finish(signal?.reason ?? new Error('原画授权已取消'))
    }

    function message(event: MessageEvent) {
      if (event.origin !== Share.CONSTANT.URL_115.DL || event.source !== iframe.contentWindow)
        return
      if (event.data?.event === 'ready') {
        iframe.contentWindow?.postMessage({ event: 'set-cookies', data: cookieDetail }, Share.CONSTANT.URL_115.DL)
      }
      if (event.data?.event === 'set-cookies-callback')
        finish(event.data.data)
    }

    window.addEventListener('message', message)
    signal?.addEventListener('abort', abort, { once: true })
    iframe.onerror = () => finish(new Error('原画授权页面加载失败，请重试'))
    document.body.appendChild(iframe)
  })
}

export function videoTokenPage() {
  const origin = Share.CONSTANT.URL_115.NORMAL
  function reply(success: boolean) {
    window.parent.postMessage({
      event: 'set-cookies-callback',
      data: success ? undefined : '原画授权失败',
    }, origin)
  }

  window.addEventListener('message', (event) => {
    if (event.origin !== origin || event.source !== window.parent || event.data?.event !== 'set-cookies')
      return
    const { name, value, expirationDate }: Partial<VideoCookie> = event.data.data ?? {}
    const expires = new Date(typeof expirationDate === 'number' ? expirationDate * 1000 : 0)
    if (typeof name !== 'string' || !/^[\w.-]+$/.test(name)
      || typeof value !== 'string' || !value || /[;\r\n]/.test(value)
      || !Number.isFinite(expires.getTime()) || expires.getTime() <= Date.now()) {
      reply(false)
      return
    }

    try {
      // 脚本猫 1.5.2 的 GM_cookie.set 会丢弃 SameSite，跨站请求不会携带授权。
      if (GM_info?.scriptHandler === 'ScriptCat') {
        const pair = `${name}=${value}`
        document.cookie = `${pair}; Domain=115cdn.net; Path=/; Secure; SameSite=None; Partitioned; Expires=${expires.toUTCString()}`
        reply(document.cookie.split('; ').includes(pair))
        return
      }

      const details = { name, value, expirationDate, domain: '.115cdn.net', path: '/', secure: true, sameSite: 'no_restriction' }
      GM_cookie.set(details, error => reply(!error))
    }
    catch {
      reply(false)
    }
  })
  window.parent.postMessage({ event: 'ready' }, origin)
}
