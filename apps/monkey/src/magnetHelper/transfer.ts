import type { ToastHandle } from '@115master/ui'
import type { Permit } from './channel'
import type { Receipt } from './feedback'
import { GM, GM_addValueChangeListener, GM_getTabs, GM_info, GM_openInTab, GM_saveTab } from '$'
import { directKey, encoder, isFresh, isId, isolatedManager, landing, lifetime, masterPath, origin115, probeEvent, randomId, stateEvent, version } from './channel'
import { showReceipt, toast } from './feedback'
import { ready, receive, registerRevocation } from './receiver'

const wake = 'magnet.wake.v3'
interface Receiver {
  target: string
  documentTime: number
  awake: number
  replies: Record<string, 'claimed' | Receipt>
}
interface Tab {
  receiver?: Receiver
  offer?: Permit
  opening?: { id: string, until: number }
}

const tab: Tab = {}
let sending = false
const save = () => GM_saveTab(tab)
const tabs = () => new Promise<Tab[]>(resolve => GM_getTabs<Tab>(map => resolve(Object.values(map).filter(Boolean))))
const pause = () => new Promise(resolve => setTimeout(resolve, 250))

function supported() {
  return isolatedManager(GM_info.scriptHandler, GM_info.version) && typeof GM_saveTab === 'function'
    && typeof GM_getTabs === 'function' && typeof GM_addValueChangeListener === 'function'
}

/** 仅在明确点击下载后发起。站外只读取路由提示，授权本身始终由接收页核验。 */
export async function send(raw: string) {
  if (sending)
    return
  if (!supported()) {
    toast().warning('请使用脚本猫 1.5.2 或更高版本，或复制链接手动添加')
    return
  }
  sending = true
  const id = randomId()
  const start = Date.now()
  const expires = start + lifetime
  const source = location.origin
  const controller = new AbortController()
  let progress: ToastHandle | undefined
  let selected: Receiver | undefined
  let claimed = false
  function clear() {
    delete tab.opening
    delete tab.offer
    save()
  }
  /** 管理器回调也可能中断。即使没有任何回执，也按时移除原串并结束 loading。 */
  const deadline = setTimeout(() => {
    controller.abort()
    sending = false
    clear()
    showReceipt(selected ? 'unknown' : 'unavailable', progress)
  }, lifetime)
  window.addEventListener('pagehide', () => {
    clearTimeout(deadline)
    sending = false
    controller.abort()
    progress?.destroy()
    clear()
  }, { signal: controller.signal })
  try {
    const direct = await GM.getValue(directKey, false) === true
    if (controller.signal.aborted)
      return
    let popup: Window | null = null
    let firstTarget: string | undefined
    if (direct) {
      progress = toast().loading('正在连接 115Master…', { closable: false })
    }
    else {
      popup = window.open(landing, '_blank')
      if (!popup) {
        toast().warning('请允许浏览器打开授权页，或复制链接手动添加')
        return
      }
      window.addEventListener('message', (e) => {
        if (e.isTrusted && e.source === popup && e.origin === origin115 && e.data?.reply === id && e.data.version === version && isId(e.data.target))
          firstTarget = e.data.target
      }, { signal: controller.signal })
    }
    while (isFresh(expires) && !controller.signal.aborted) {
      if (popup?.closed)
        break
      if (!claimed) {
        if (popup && !firstTarget)
          popup.postMessage({ hello: id, version }, origin115)
        await GM.setValue(wake, randomId())
      }
      const peers = await tabs()
      if (!isFresh(expires) || controller.signal.aborted)
        break
      const receivers = peers.flatMap(peer => peer.receiver ? [peer.receiver] : [])
      if (!selected) {
        const endpoint = receivers.find(r => r.awake >= start && (direct || r.target === firstTarget))
        if (endpoint) {
          selected = endpoint
          tab.offer = {
            id,
            source,
            expires,
            raw,
            direct,
            bytes: encoder.encode(raw).length,
            target: endpoint.target,
            documentTime: endpoint.documentTime,
          }
          save()
          progress?.update({ content: '正在提交离线任务…' })
        }
        else if (Date.now() - start > 10000) {
          break
        }
        else if (direct && !receivers.length && !tab.opening && Date.now() - start > 800
          && !peers.some(peer => (peer.opening?.until ?? 0) > Date.now())) {
          // 没有可复用的专页才创建非激活页。保留为后续请求的接收端，不关闭用户标签。
          tab.opening = { id, until: start + 10000 }
          save()
          // 并发来源先发布开页意向，再选一个发起者，避免为同一批请求多开。
          await pause()
          const peers = await tabs()
          if (!controller.signal.aborted && isFresh(expires) && !peers.some(peer => peer.receiver)
            && !peers.some(peer => peer.opening && peer.opening.until > Date.now() && peer.opening.id < id)) {
            GM_openInTab(landing, { active: false, insert: true })
          }
        }
      }
      else {
        /** 发送后绝不换目标或补投，回执必须来自同一文档、同一操作。 */
        const reply = receivers.find(r => r.target === selected?.target && r.documentTime === selected.documentTime)?.replies[id]
        if (reply && reply !== 'claimed') {
          if (direct)
            showReceipt(reply, progress)
          return
        }
        if (reply === 'claimed') {
          if (!direct)
            return
          if (!claimed)
            clear()
          claimed = true
        }
      }
      await pause()
    }
    if (!controller.signal.aborted)
      showReceipt(selected ? 'unknown' : direct ? 'unavailable' : 'disconnected', progress)
  }
  catch {
    if (!controller.signal.aborted)
      showReceipt(selected ? 'unknown' : 'unavailable', progress)
  }
  finally {
    clearTimeout(deadline)
    if (!controller.signal.aborted) {
      controller.abort()
      sending = false
      clear()
    }
  }
}

/** 偏好页的公开展示信号不传递请求、链接、授权材料或账号。 */
function reportState() {
  if (location.origin !== origin115 || location.pathname !== masterPath)
    return
  void GM.getValue(directKey, false).then((direct) => {
    document.dispatchEvent(new CustomEvent(stateEvent, {
      detail: JSON.stringify({ version, release: GM_info.script.version, direct, supported: supported() }),
    }))
  })
}

export function listen() {
  if (location.origin !== origin115 || location.pathname !== masterPath || window !== window.top)
    return
  document.addEventListener(probeEvent, reportState)
  if (!supported())
    return
  GM_addValueChangeListener(directKey, reportState)
  registerRevocation()
  const receiver: Receiver = { target: randomId(), documentTime: performance.timeOrigin, awake: 0, replies: {} }
  const opener = window.opener
  let welcome: { id: string, origin: string } | undefined
  if (opener && (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming)?.type === 'navigate') {
    window.addEventListener('message', (event) => {
      if (!ready() || !event.isTrusted || event.source !== opener || !/^https?:\/\//.test(event.origin)
        || event.data?.version !== version || !isId(event.data.hello) || Date.now() - performance.timeOrigin > 12000) {
        return
      }
      welcome = { id: event.data.hello, origin: event.origin }
      opener.postMessage({ reply: welcome.id, version, target: receiver.target }, event.origin)
    })
  }
  function leave() {
    delete tab.receiver
    welcome = undefined
    save()
  }
  window.addEventListener('pagehide', leave)
  window.addEventListener('hashchange', leave)
  GM_addValueChangeListener(wake, async () => {
    if (!ready())
      return
    receiver.awake = Date.now()
    tab.receiver = receiver
    save()
    for (const { offer } of await tabs()) {
      if (!offer || !ready() || offer.target !== receiver.target || offer.documentTime !== receiver.documentTime
        || !isId(offer.id) || !isFresh(offer.expires) || receiver.replies[offer.id]) {
        continue
      }
      if (!offer.direct && (welcome?.id !== offer.id || welcome.origin !== offer.source))
        continue
      receiver.replies[offer.id] = 'claimed'
      save()
      let progress: ToastHandle | undefined
      const result = await receive(offer, offer.id, () => {
        if (!offer.direct)
          progress = toast().loading('正在提交离线任务…', { closable: false })
      })
      receiver.replies[offer.id] = result
      save()
      if (!offer.direct && ready())
        showReceipt(result, progress)
      else
        progress?.destroy()
      setTimeout(() => {
        delete receiver.replies[offer.id]
        save()
      }, lifetime)
    }
  })
}
