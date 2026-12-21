import type { Permit } from './channel'
import { GM, GM_info, GM_registerMenuCommand } from '$'
import { notifyOfflineTasksChanged } from '@/components/OfflineTasks/runtime'
import { drive115 } from '@/utils/drive115Instance'
import { submitOffline } from '@/utils/submitOffline'
import { isSingleLink } from './candidate'
import { encoder, isFresh, isId, isolatedManager, landing, lifetime, origin115, randomId, status, unseal, version } from './channel'

interface Grant {
  uid: string
  cid: string
  pair: string
}

const grantKey = 'magnet.authorization.v1'
const getGrant = () => GM.getValue<Grant | null>(grantKey, null)
const unknown = '结果未知，请在原账号核对离线任务，勿重复添加。'
const login = '未能核实登录账号。请登录后核对账号并重新发起。'
const directory = '默认目录不可用或已更改，请在「离线下载」手动选择目录。'

async function account() {
  const result = await drive115.user.getUserAq({}, { silentGlobalError: true }).catch(() => null)
  const uid = String(result?.data?.uid)
  return result?.state && !result.code && /^[1-9]\d*$/.test(uid) ? uid : null
}

async function destination() {
  const result = await drive115.offline.getOfflineDownloadPath().catch(() => null)
  const folder = result?.data?.[0]
  if (result?.state && !result.code && Array.isArray(result.data) && folder && typeof folder.file_id === 'string' && /^(?:0|[1-9]\d*)$/.test(folder.file_id) && typeof folder.file_name === 'string' && folder.file_name.trim())
    return folder
}

async function pair() {
  const uid = await account()
  if (!uid)
    return status(login)
  const folder = await destination()
  if (!folder)
    return status(directory)
  if (location.href !== landing || !window.confirm(`允许 115Master Magnet Helper 在你点击「115Master 下载」后，直接向账号 ${uid} 的默认目录「${folder.file_name}」添加单条任务？可随时通过脚本菜单撤销。`))
    return
  const pair = randomId()
  await GM.setValue(grantKey, { uid, cid: folder.file_id, pair } satisfies Grant)
  window.prompt('复制配对码，再从「115Master Magnet Helper」脚本菜单选择「录入配对码」。请勿分享。', pair)
}

export function validPermit(data: Permit, id: string) {
  return data?.id === id && isId(id) && isId(data.target) && data.documentTime === performance.timeOrigin && isFresh(data.expires)
    && typeof data.source === 'string' && /^https?:\/\//.test(data.source) && new URL(data.source).origin === data.source
    && typeof data.raw === 'string' && isSingleLink(data.raw) && encoder.encode(data.raw).length === data.bytes
}

export function outcome(res: Awaited<ReturnType<typeof submitOffline>>) {
  const item = Array.isArray(res.result) && res.result.length === 1 ? res.result[0] : undefined
  if (res.state === true && !res.code && item?.state === true)
    return 'accepted'
  if ((res.state === false && (res.code || res.message)) || item?.state === false)
    return 'rejected'
  return 'unknown'
}

async function consume(data: Permit, grant: Grant, signal: AbortSignal) {
  const live = () => !signal.aborted && location.href === landing && isFresh(data.expires)
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(data.raw))
  const key = `magnet.sent.${btoa(String.fromCharCode(...new Uint8Array(digest)))}`
  const expired = '交接已失效，请重新发起。'
  return navigator.locks.request(key, { ifAvailable: true }, async (lock) => {
    if (!lock)
      return '正在处理同一链接，请勿重复添加。'
    const previous = await GM.getValue<number>(key, 0)
    if (previous === -1)
      return unknown
    if (previous > Date.now())
      return '刚刚已处理该链接，请先核对任务。'
    const uid = await account()
    if (!uid)
      return login
    const folder = await destination()
    const current = await account()
    if ((await getGrant())?.pair !== grant.pair || !live())
      return expired
    if (uid !== grant.uid || current !== uid) {
      await GM.setValue(grantKey, null)
      return '登录账号有变，已取消授权。请核对后重新配对。'
    }
    if (!folder || grant.cid !== folder.file_id)
      return directory
    const label = `账号 ${uid} · ${folder.file_name}\n`
    // 先落盘，再发送。断网、崩溃或回执不确定时保留摘要，禁止自动重试。
    await GM.setValue(key, -1)
    if ((await getGrant())?.pair !== grant.pair || !live()) {
      await GM.deleteValue(key)
      return expired
    }
    try {
      const res = await submitOffline([data.raw], grant.cid)
      const after = await account()
      if (after !== uid) {
        if ((await getGrant())?.pair === grant.pair)
          await GM.setValue(grantKey, null)
        return label + unknown
      }
      const result = outcome(res)
      if (result === 'unknown')
        return label + unknown
      if (result === 'rejected') {
        await GM.deleteValue(key)
        return `${label}添加被拒绝：${res.message || res.result?.[0]?.error_msg || '请检查链接及离线配额'}`
      }
      await GM.setValue(key, Date.now() + lifetime)
      notifyOfflineTasksChanged()
      return `${label}已受理 1 个离线任务，下载进度请查看任务列表。`
    }
    catch {
      return label + unknown
    }
  })
}

export function registerMagnetReceiver() {
  if (window !== window.top || location.href !== landing || !isolatedManager(GM_info.scriptHandler, GM_info.version) || !navigator.locks)
    return
  GM_registerMenuCommand('授权 115Master Magnet Helper', pair)
  GM_registerMenuCommand('撤销 115Master Magnet Helper 授权', async () => {
    await GM.setValue(grantKey, null)
    status('已撤销 115Master Magnet Helper 授权。')
  })
  if (!window.opener || (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming)?.type !== 'navigate')
    return
  const controller = new AbortController()
  const { signal } = controller
  for (const type of ['pagehide', 'popstate', 'hashchange'])
    window.addEventListener(type, () => controller.abort(), { signal })
  const challenge = randomId()
  let used = false
  const timer = setTimeout(() => controller.abort(), lifetime)
  signal.addEventListener('abort', () => clearTimeout(timer))
  window.addEventListener('message', async (event) => {
    if (!event.isTrusted || used || event.source !== document.defaultView || event.origin !== origin115 || location.href !== landing)
      return
    const msg = event.data
    if (isId(msg?.request)) {
      const grant = await getGrant()
      window.postMessage({ operation: msg.request, version, challenge, denied: !grant }, origin115)
      return
    }
    if (!isId(msg?.id) || msg.version !== version || !msg.packet)
      return
    const grant = await getGrant()
    if (!grant)
      return
    const data = await unseal(grant.pair, challenge, msg.packet).catch(() => null)
    if (!data || used || signal.aborted || !validPermit(data, msg.id))
      return
    used = true
    window.postMessage({ operation: data.id, version, received: true }, origin115)
    const close = status('已交接，正在核对账号与默认目录…')
    const result = await Promise.race([
      consume(data, grant, signal).catch(() => unknown),
      new Promise<string>(resolve => signal.addEventListener('abort', () => resolve(unknown), { once: true })),
    ])
    close()
    controller.abort()
    status(result)
  }, { signal })
}
