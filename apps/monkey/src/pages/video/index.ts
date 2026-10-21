import { GM_cookie } from '$'
import { Share } from '@115master/drive115'

export function setVideoCookie(cookieDetail: Parameters<typeof GM_cookie.set>[0] & {
  sameSite: 'no_restriction'
}, signal?: AbortSignal) {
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
  window.parent.postMessage(
    {
      event: 'ready',
    },
    Share.CONSTANT.URL_115.NORMAL,
  )
  window.addEventListener('message', (event) => {
    if (event.origin === Share.CONSTANT.URL_115.NORMAL && event.data.event === 'set-cookies') {
      GM_cookie.set(event.data.data, (error) => {
        window.parent.postMessage(
          {
            event: 'set-cookies-callback',
            data: error,
          },
          Share.CONSTANT.URL_115.NORMAL,
        )
      })
    }
  })
}
