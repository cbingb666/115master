import type { Permit } from './channel'
import { GM_getTabs, GM_info, GM_saveTab } from '$'
import { encoder, isFresh, isId, isolatedManager, landing, lifetime, origin115, randomId, status, version } from './channel'

import { receive, registerRevocation } from './receiver'

const manual = '请复制链接，在 115Master「离线下载」中手动添加。'
const disconnected = `未连接到 115Master。请检查两个脚本及站点权限。\n${manual}`
let sending = false

interface Tab {
  offer?: Permit
  received?: string
}

function supported() {
  return isolatedManager(GM_info.scriptHandler, GM_info.version) && typeof GM_saveTab === 'function' && typeof GM_getTabs === 'function'
}

export function send(raw: string) {
  if (sending)
    return
  if (!supported()) {
    status(`当前管理器未验证隔离能力。\n${manual}`)
    return
  }
  const id = randomId()
  const expires = Date.now() + lifetime
  const popup = window.open(landing, '_blank')
  if (!popup) {
    status(`请检查浏览器的弹窗权限。\n${manual}`)
    return
  }
  sending = true
  const source = location.origin
  const controller = new AbortController()
  let sent = false
  let timer: ReturnType<typeof setInterval>
  function finish(message?: string) {
    if (controller.signal.aborted)
      return
    controller.abort()
    clearInterval(timer)
    sending = false
    GM_saveTab({})
    if (message)
      status(message)
  }
  timer = setInterval(() => {
    if (!isFresh(expires) || popup.closed || location.origin !== source) {
      finish(sent ? '交接结果未知，请先在原账号核对任务，勿重复添加。' : disconnected)
      return
    }
    if (!sent) {
      if (Date.now() > expires - lifetime + 10000)
        finish(disconnected)
      else
        popup.postMessage({ hello: id, version }, origin115)
      return
    }
    GM_getTabs<Tab>((tabs) => {
      if (Object.values(tabs).some(tab => tab?.received === id))
        finish()
    })
  }, 250)
  window.addEventListener('pagehide', () => finish(), { signal: controller.signal })
  window.addEventListener('message', (event) => {
    if (!event.isTrusted || sent || Date.now() > expires - lifetime + 10000 || event.source !== popup || event.origin !== origin115 || event.data?.reply !== id || !isFresh(expires))
      return
    if (event.data.version !== version) {
      finish('请更新 115Master 和 115Master Magnet Helper。')
      return
    }
    if (!isId(event.data.target))
      return
    sent = true
    // 扩展管理的标签数据，仅同一助手实例可读；网页消息中没有原文或授权材料。
    GM_saveTab({
      offer: {
        id,
        source,
        target: event.data.target,
        documentTime: event.data.documentTime,
        expires,
        raw,
        bytes: encoder.encode(raw).length,
      },
    } satisfies Tab)
  }, { signal: controller.signal })
}

export function listen() {
  if (!supported() || location.href !== landing)
    return
  registerRevocation()
  const opener = window.opener
  if (!opener || (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming)?.type !== 'navigate')
    return
  const target = randomId()
  const controller = new AbortController()
  const { signal } = controller
  let requested = false
  const timeout = setTimeout(() => controller.abort(), 12000)
  signal.addEventListener('abort', () => clearTimeout(timeout))
  for (const type of ['pagehide', 'hashchange', 'popstate'])
    window.addEventListener(type, () => controller.abort(), { signal })
  window.addEventListener('message', (event) => {
    if (!event.isTrusted || event.source !== opener || !/^https?:\/\//.test(event.origin)
      || location.href !== landing || requested || !isId(event.data?.hello)) {
      return
    }
    requested = true
    const id = event.data.hello
    const check = () => {
      if (signal.aborted || location.href !== landing)
        return
      if (document.documentElement?.dataset.masterMagnet !== String(version)) {
        setTimeout(check, 150)
        return
      }
      opener.postMessage({ reply: id, version, target, documentTime: performance.timeOrigin }, event.origin)
      const claim = () => {
        if (signal.aborted)
          return
        GM_getTabs<Tab>((tabs) => {
          if (signal.aborted || location.href !== landing)
            return
          const offer = Object.values(tabs).find(tab => tab?.offer?.id === id)?.offer
          if (!offer || offer.target !== target || offer.source !== event.origin || offer.documentTime !== performance.timeOrigin) {
            setTimeout(claim, 150)
            return
          }
          controller.abort()
          GM_saveTab({ received: id })
          void receive(offer, id)
        })
      }
      claim()
    }
    check()
  }, { signal })
}
