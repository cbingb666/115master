import type { Api, Core } from '@115master/drive115'
import type { Permit } from './channel'
import type { Receipt } from './feedback'
import { GM, GM_registerMenuCommand } from '$'
import { addOfflineUrls, normalizeResponse, offlineDirectory, offlineFields, parseJsonResponse, userAccount } from '@115master/drive115/offline-web'
import { FetchRequest } from '@115master/shared'
import { authorize } from './authorize'
import { isSingleLink } from './candidate'
import { directKey, encoder, isFresh, isId, landing, lifetime, randomId, version } from './channel'

import { toast } from './feedback'

interface Grant {
  since: number
  uid: string
  cid: string
  id: string
}

const grantKey = 'magnet.authorization.v3'
const getGrant = () => GM.getValue<Grant | null>(grantKey, null)
async function revoke() {
  await GM.setValue(grantKey, null)
  await GM.setValue(directKey, false)
}

const request = new FetchRequest({ redirect: 'error', timeout: 8000 })

export function ready() {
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
  return typeof data?.direct === 'boolean' && data.id === id && isId(id) && isId(data.target) && data.documentTime === performance.timeOrigin && isFresh(data.expires)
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
  void GM.deleteValue('magnet.authorization.v2')
  GM_registerMenuCommand('撤销 115Master Magnet Helper 授权', async () => {
    try {
      await revoke()
      toast().success('已撤销 115Master Magnet Helper 授权')
    }
    catch {
      toast().error('撤销失败，请重试')
    }
  })
}

async function consume(data: Permit, signal: AbortSignal, submitting: () => void): Promise<Receipt> {
  const live = () => !signal.aborted && ready() && isFresh(data.expires)
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(data.raw))
  const key = `magnet.sent.${btoa(String.fromCharCode(...new Uint8Array(digest)))}`
  // 串行核验授权和占用任务，第二个标签不能同时弹窗或提交。
  return navigator.locks.request(grantKey, { ifAvailable: true }, async (lock) => {
    if (!lock)
      return 'busy'
    const previous = await GM.getValue<number>(key, 0)
    if (previous === -1)
      return 'unknown'
    if (previous > Date.now())
      return 'duplicate'
    let grant = await getGrant()
    if (data.direct && (!grant || !Number.isFinite(grant.since) || grant.since > data.expires - lifetime)) {
      if (!grant)
        await GM.setValue(directKey, false)
      return 'revoked'
    }
    if (!data.direct && grant)
      return 'expired'
    const uid = await account()
    if (!uid)
      return 'login'
    if (grant && (!isId(grant.id) || grant.uid !== uid)) {
      await revoke()
      return 'account'
    }
    const folder = await destination()
    if (!folder)
      return 'directory'
    if (!live() || (await getGrant())?.id !== grant?.id)
      return 'expired'
    if (grant && grant.cid !== folder.file_id) {
      await revoke()
      return 'changed'
    }
    if (!grant) {
      if (!await authorize(data, uid, folder.file_name, signal))
        return signal.aborted ? 'expired' : 'cancelled'
      if (!live() || await getGrant())
        return 'expired'
      const current = await destination()
      if (current?.file_id !== folder.file_id || current.file_name !== folder.file_name)
        return 'directory'
    }
    if (await account() !== uid) {
      if (grant && (await getGrant())?.id === grant.id)
        await revoke()
      return 'account'
    }
    if (!live() || (await getGrant())?.id !== grant?.id)
      return 'expired'
    if (!grant) {
      grant = { uid, cid: folder.file_id, id: randomId(), since: Date.now() }
      await GM.setValue(grantKey, grant)
      try {
        await GM.setValue(directKey, true)
      }
      catch {
        await revoke()
        return 'unavailable'
      }
    }
    await GM.setValue(key, -1)
    if ((await getGrant())?.id !== grant.id || !live()) {
      await GM.deleteValue(key)
      return 'expired'
    }
    submitting()
    try {
      const fields = offlineFields([data.raw], grant.cid)
      const res = await addOfflineUrls(request, fields).then(read<Api.OfflineApi.Res.OfflineAddUrls>)
      const after = await account()
      if (after !== uid) {
        if ((await getGrant())?.id === grant.id)
          await revoke()
        return 'unknown'
      }
      const result = outcome(res)
      if (result === 'unknown')
        return 'unknown'
      if (result === 'rejected') {
        await GM.deleteValue(key)
        return 'rejected'
      }
      await GM.setValue(key, Date.now() + lifetime)
      document.dispatchEvent(new Event('115master:offline-changed'))
      return 'accepted'
    }
    catch {
      return 'unknown'
    }
  })
}

export async function receive(data: Permit, id: string, submitting = () => {}): Promise<Receipt> {
  if (!ready() || !navigator.locks || !validPermit(data, id))
    return 'expired'
  const controller = new AbortController()
  for (const type of ['pagehide', 'popstate', 'hashchange'])
    window.addEventListener(type, () => controller.abort(), { signal: controller.signal })
  const timer = setTimeout(() => controller.abort(), data.expires - Date.now())
  try {
    return await consume(data, controller.signal, submitting)
  }
  catch {
    return 'unknown'
  }
  finally {
    clearTimeout(timer)
    controller.abort()
  }
}
