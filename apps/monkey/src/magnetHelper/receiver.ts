import type { Api, Core } from '@115master/drive115'
import type { Permit } from './channel'
import { GM, GM_registerMenuCommand } from '$'
import { addOfflineUrls, normalizeResponse, offlineDirectory, offlineFields, parseJsonResponse, userAccount } from '@115master/drive115/offline-web'
import { FetchRequest } from '@115master/shared'
import { authorize } from './authorize'
import { isSingleLink } from './candidate'
import { encoder, isFresh, isId, landing, lifetime, randomId, status, version } from './channel'

interface Grant {
  uid: string
  cid: string
  id: string
}

const grantKey = 'magnet.authorization.v2'
const getGrant = () => GM.getValue<Grant | null>(grantKey, null)
const unknown = '结果未知，请在原账号核对任务，勿重复添加。'
const login = '未能核实登录账号。请登录后核对账号并重新发起。'
const directory = '默认目录不可用或已更改，请在「离线下载」手动选择目录。'
const expired = '交接已失效，请重新发起。'
const request = new FetchRequest({ redirect: 'error', timeout: 8000 })

function ready() {
  return window === window.top && location.href === landing && document.documentElement.dataset.masterMagnet === String(version)
}

async function read<T>(response: Response) {
  const json = await parseJsonResponse(response)
  if (!json || typeof json !== 'object' || !('state' in json) || (typeof json.state !== 'boolean' && json.state !== 1 && json.state !== 0))
    throw new Error('无效响应')
  return normalizeResponse<T>(json, undefined, response)
}

async function account() {
  if (!ready())
    return null
  const result = await userAccount(request).then(read<Api.UserApi.Res.UserAq>).catch(() => null)
  const uid = String(result?.data?.uid)
  return result?.state && !result.code && /^[1-9]\d*$/.test(uid) ? uid : null
}

async function destination() {
  if (!ready())
    return
  const result = await offlineDirectory(request).then(read<Api.OfflineApi.Res.OfflineDownloadPath>).catch(() => null)
  const folder = result?.data?.[0]
  if (result?.state && !result.code && Array.isArray(result.data) && folder && typeof folder.file_id === 'string' && /^(?:0|[1-9]\d*)$/.test(folder.file_id) && typeof folder.file_name === 'string' && folder.file_name.trim())
    return folder
}

export function validPermit(data: Permit, id: string) {
  return data?.id === id && isId(id) && isId(data.target) && data.documentTime === performance.timeOrigin && isFresh(data.expires)
    && typeof data.source === 'string' && /^https?:\/\//.test(data.source) && new URL(data.source).origin === data.source
    && typeof data.raw === 'string' && isSingleLink(data.raw) && encoder.encode(data.raw).length === data.bytes
}

export function outcome(res: Core.Drive115Response<Api.OfflineApi.Res.OfflineAddUrls>) {
  const item = Array.isArray(res.result) && res.result.length === 1 ? res.result[0] : undefined
  if (res.state === true && !res.code && item?.state === true)
    return 'accepted'
  if ((res.state === false && (res.code || res.message)) || item?.state === false)
    return 'rejected'
  return 'unknown'
}

export function registerRevocation() {
  void GM.deleteValue('magnet.pair.v1')
  GM_registerMenuCommand('撤销 115Master Magnet Helper 授权', async () => {
    await GM.setValue(grantKey, null)
    status('已撤销 115Master Magnet Helper 授权。')
  })
}

async function consume(data: Permit, signal: AbortSignal) {
  const live = () => !signal.aborted && ready() && isFresh(data.expires)
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(data.raw))
  const key = `magnet.sent.${btoa(String.fromCharCode(...new Uint8Array(digest)))}`
  // 串行核验授权和占用任务，第二个标签不能同时弹窗或提交。
  return navigator.locks.request(grantKey, { ifAvailable: true }, async (lock) => {
    if (!lock)
      return '正在处理其他请求，请勿重复添加。'
    const previous = await GM.getValue<number>(key, 0)
    if (previous === -1)
      return unknown
    if (previous > Date.now())
      return '刚刚已处理该链接，请先核对任务。'
    let grant = await getGrant()
    const uid = await account()
    if (!uid)
      return login
    if (grant && (!isId(grant.id) || grant.uid !== uid)) {
      await GM.setValue(grantKey, null)
      return '登录账号有变，已取消授权。请核对后重新发起。'
    }
    const folder = await destination()
    if (!folder)
      return directory
    if (!live() || (await getGrant())?.id !== grant?.id)
      return expired
    if (grant && grant.cid !== folder.file_id) {
      await GM.setValue(grantKey, null)
      return '默认目录已更改，已取消授权。请核对后重新发起。'
    }
    if (!grant) {
      if (!await authorize(data, uid, folder.file_name, signal))
        return
      if (!live() || await getGrant())
        return expired
      const current = await destination()
      if (current?.file_id !== folder.file_id || current.file_name !== folder.file_name)
        return directory
    }
    if (await account() !== uid) {
      if (grant && (await getGrant())?.id === grant.id)
        await GM.setValue(grantKey, null)
      return '登录账号有变，请核对后重新发起。'
    }
    if (!live() || (await getGrant())?.id !== grant?.id)
      return expired
    if (!grant) {
      grant = { uid, cid: folder.file_id, id: randomId() }
      await GM.setValue(grantKey, grant)
    }
    const label = `账号 ${uid} · ${folder.file_name}\n`
    await GM.setValue(key, -1)
    if ((await getGrant())?.id !== grant.id || !live()) {
      await GM.deleteValue(key)
      return expired
    }
    const close = status('已交接，正在提交离线任务…')
    try {
      const fields = offlineFields([data.raw], grant.cid)
      const res = await addOfflineUrls(request, fields).then(read<Api.OfflineApi.Res.OfflineAddUrls>)
      const after = await account()
      if (after !== uid) {
        if ((await getGrant())?.id === grant.id)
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
      document.dispatchEvent(new Event('115master:offline-changed'))
      return `${label}已受理 1 个离线任务，下载进度请查看任务列表。`
    }
    catch {
      return label + unknown
    }
    finally {
      close()
    }
  })
}

export async function receive(data: Permit, id: string) {
  if (!ready() || !navigator.locks || !validPermit(data, id))
    return status(expired)
  const controller = new AbortController()
  for (const type of ['pagehide', 'popstate', 'hashchange'])
    window.addEventListener(type, () => controller.abort(), { signal: controller.signal })
  const timer = setTimeout(() => controller.abort(), data.expires - Date.now())
  const result = await consume(data, controller.signal).catch(() => unknown)
  clearTimeout(timer)
  if (ready() && (result || controller.signal.aborted))
    status(result ?? expired)
  controller.abort()
}
