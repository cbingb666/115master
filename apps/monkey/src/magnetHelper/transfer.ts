import type { Operation, Permit } from './channel'
import type { Reply } from './receiver'
import { GM, GM_addValueChangeListener, GM_getTabs, GM_info, GM_openInTab, GM_saveTab } from '$'
import { encoder, isFresh, isId, isolatedManager, landing, lifetime, masterPath, origin115, probeEvent, probePath, randomId, stateEvent, version } from './channel'
import { showReceipt, toast } from './feedback'
import { ready, receive } from './receiver'

const wake = 'magnet.wake.v4'
interface Receiver {
  target: string
  documentTime: number
  awake: number
  replies: Record<string, 'claimed' | Reply>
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

export function available() {
  if (supported())
    return true
  toast().warning('请使用脚本猫 1.5.2 或更高版本，或复制链接手动添加')
  return false
}

export async function send(raw: string) {
  if (sending || !available())
    return
  const progress = toast().loading('正在连接 115Master…', { closable: false })
  const result = await exchange({ kind: 'quick', raw, bytes: encoder.encode(raw).length }, () => progress.update({ content: '正在提交离线任务…' }))
  showReceipt(typeof result === 'string' ? result : 'unknown', progress)
}

/** 单次请求只交给一个文档。目录和链接只经过同一助手的私有标签数据。 */
export async function exchange(operation: Operation, onOffer?: () => void): Promise<Reply> {
  if (sending)
    return 'busy'
  sending = true
  const id = randomId()
  const start = Date.now()
  const expires = start + lifetime
  let selected: Receiver | undefined
  let claimed = false
  const controller = new AbortController()
  const live = () => !controller.signal.aborted && isFresh(expires)
  const failure = () => selected && operation.kind !== 'list' ? 'unknown' : 'unavailable'
  function clear() {
    delete tab.opening
    delete tab.offer
    save()
  }
  async function route(): Promise<Reply> {
    while (live()) {
      if (!claimed)
        await GM.setValue(wake, randomId())
      const peers = await tabs()
      if (!live())
        break
      const receivers = peers.flatMap(peer => peer.receiver ? [peer.receiver] : [])
      if (!selected) {
        const endpoint = receivers.find(r => r.awake >= start)
        if (endpoint) {
          selected = endpoint
          tab.offer = { ...operation, id, expires, target: endpoint.target, documentTime: endpoint.documentTime }
          save()
          onOffer?.()
        }
        else if (Date.now() - start > 10000) {
          break
        }
        else if (!receivers.length && !tab.opening && Date.now() - start > 800
          && !peers.some(peer => (peer.opening?.until ?? 0) > Date.now())) {
          tab.opening = { id, until: start + 10000 }
          save()
          await pause()
          const peers = await tabs()
          if (live() && !peers.some(peer => peer.receiver)
            && !peers.some(peer => peer.opening && peer.opening.until > Date.now() && peer.opening.id < id)) {
            GM_openInTab(landing, { active: false, insert: true })
          }
        }
      }
      else {
        const reply = receivers.find(r => r.target === selected?.target && r.documentTime === selected.documentTime)?.replies[id]
        if (reply && reply !== 'claimed')
          return reply
        if (reply === 'claimed' && !claimed) {
          clear()
          claimed = true
        }
      }
      await pause()
    }
    return failure()
  }
  const deadline = setTimeout(() => controller.abort(), lifetime)
  const stop = () => controller.abort()
  window.addEventListener('pagehide', stop)
  try {
    return await Promise.race([
      route(),
      new Promise<Reply>(resolve => controller.signal.addEventListener('abort', () => resolve(failure()))),
    ])
  }
  catch {
    return failure()
  }
  finally {
    clearTimeout(deadline)
    window.removeEventListener('pagehide', stop)
    controller.abort()
    sending = false
    clear()
  }
}

function state() {
  return { version, release: GM_info.script.version, supported: supported() }
}

export function listen() {
  if (location.origin !== origin115 || location.pathname !== masterPath)
    return
  if (window !== window.top) {
    const nonce = new URL(location.href).searchParams.get('magnet-probe')
    if (isId(nonce) && location.href === origin115 + probePath + nonce)
      window.parent.postMessage({ nonce, ...state() }, origin115)
    return
  }
  document.addEventListener(probeEvent, () => document.dispatchEvent(new CustomEvent(stateEvent, { detail: JSON.stringify(state()) })))
  if (!supported())
    return
  const receiver: Receiver = { target: randomId(), documentTime: performance.timeOrigin, awake: 0, replies: {} }
  function leave() {
    delete tab.receiver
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
      receiver.replies[offer.id] = 'claimed'
      save()
      const result = await receive(offer, offer.id)
      receiver.replies[offer.id] = result
      save()
      setTimeout(() => {
        delete receiver.replies[offer.id]
        save()
      }, lifetime)
    }
  })
}
