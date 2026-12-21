import type { Permit } from './channel'
import { GM_getTabs, GM_getValue, GM_info, GM_registerMenuCommand, GM_saveTab, GM_setValue } from '$'
import { encoder, isFresh, isId, isolatedManager, landing, lifetime, origin115, randomId, seal, status, version } from './channel'

const pairing = 'magnet.pair.v1'
const manual = '请复制链接，在 115Master「离线下载」中手动添加。'
const disconnected = `未连接到 115Master。请检查两个脚本及站点权限。\n${manual}`
let sending = false

interface Pair {
  id: string
  key: string
}

interface Tab {
  pairId?: string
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
  const pairId = GM_getValue<Pair>(pairing)?.id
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
    // 扩展管理的标签数据，仅同一助手实例可读；网页消息中没有原文或配对密钥。
    GM_saveTab({
      pairId,
      offer: {
        id,
        source,
        target: event.data.target,
        documentTime: event.data.documentTime,
        expires,
        raw: pairId ? raw : '',
        bytes: encoder.encode(raw).length,
      },
    } satisfies Tab)
  }, { signal: controller.signal })
}

export function listen() {
  if (!supported() || location.href !== landing)
    return
  GM_registerMenuCommand('115Master Magnet Helper · 录入配对码', () => {
    const key = window.prompt('仅粘贴由本页 115Master 脚本菜单生成的配对码。请勿使用他人提供的配对码。')
    if (isId(key)) {
      GM_setValue(pairing, { key, id: randomId() } satisfies Pair)
      status('已保存配对码。请返回资源页重新发起下载。')
    }
  })
  const opener = window.opener
  if (!opener || (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming)?.type !== 'navigate')
    return
  const target = randomId()
  const controller = new AbortController()
  let pending: Permit | undefined
  let pairId: string | undefined
  let requested = false
  let offered = false
  let timeout: ReturnType<typeof setTimeout>
  const stop = (text?: string) => {
    if (controller.signal.aborted)
      return
    controller.abort()
    clearTimeout(timeout)
    if (text)
      status(text)
  }
  timeout = setTimeout(() => stop(offered ? '未收到主端回执，请在原账号核对任务。' : disconnected), 12000)
  for (const type of ['pagehide', 'hashchange', 'popstate'])
    window.addEventListener(type, () => stop(), { signal: controller.signal })
  window.addEventListener('message', async (event) => {
    if (!event.isTrusted || location.href !== landing)
      return
    const msg = event.data
    if (event.source === opener && /^https?:\/\//.test(event.origin) && isId(msg?.hello) && !requested) {
      requested = true
      opener.postMessage({ reply: msg.hello, version, target, documentTime: performance.timeOrigin }, event.origin)
      const check = () => {
        if (pending || controller.signal.aborted)
          return
        GM_getTabs<Tab>((tabs) => {
          if (pending || controller.signal.aborted || location.href !== landing)
            return
          const tab = Object.values(tabs).find(tab => tab?.offer?.id === msg.hello)
          const offer = tab?.offer
          if (!offer || offer.documentTime !== performance.timeOrigin || offer.target !== target || offer.source !== event.origin || !isFresh(offer.expires)) {
            setTimeout(check, 200)
            return
          }
          pairId = tab?.pairId
          pending = offer
          GM_saveTab({ received: offer.id })
          const request = () => {
            if (controller.signal.aborted || offered)
              return
            window.postMessage({ request: offer.id, version }, origin115)
            setTimeout(request, 300)
          }
          request()
        })
      }
      check()
    }
    if (event.source !== document.defaultView || event.origin !== origin115 || !pending || msg?.operation !== pending.id)
      return
    if (msg.version !== version)
      return stop('请更新 115Master 和 115Master Magnet Helper。')
    if (msg.received && offered)
      return stop()
    if (msg.denied)
      return stop(`未授权。请从 115Master 脚本菜单配对。\n${manual}`)
    if (!isId(msg.challenge) || offered)
      return
    const pair = GM_getValue<Pair>(pairing)
    if (!isId(pair?.key) || pair.id !== pairId)
      return stop(`请先通过脚本菜单完成 115Master Magnet Helper 配对。\n${manual}`)
    offered = true
    const packet = await seal(pair.key, msg.challenge, pending).catch(() => null)
    if (packet && !controller.signal.aborted && location.href === landing && isFresh(pending.expires))
      window.postMessage({ packet, version, id: pending.id }, origin115)
    else
      stop(`交接已失效。\n${manual}`)
  }, { signal: controller.signal })
}
