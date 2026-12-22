import type { Api, Core } from '@115master/drive115'
import type { Listing, Permit } from './channel'
import type { Receipt } from './feedback'
import { GM } from '$'
import { addOfflineUrls, listFiles, normalizeResponse, offlineDirectory, offlineFields, parseJsonResponse, userAccount } from '@115master/drive115/offline-web'
import { FetchRequest } from '@115master/shared'
import { isDownloadLink } from '@/utils/downloadLink'
import { isSingleLink } from './candidate'
import { directoryKey, encoder, isFresh, isId, landing, lifetime, validCid, version } from './channel'

export type Reply = Receipt | Listing | { accepted: number, failed: number[] }
const request = new FetchRequest({ redirect: 'error', timeout: 8000 })
const pageSize = 100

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

async function browse(uid: string, cid: string, offset: number, limit = pageSize): Promise<Listing | undefined> {
  const res = await listFiles(request, {
    aid: 1,
    cid,
    offset,
    limit,
    show_dir: 1,
    nf: '1',
    format: 'json',
    o: 'file_name',
    asc: 1,
    custom_order: 1,
  }).then(read<Api.FileApi.Res.Files>).catch(() => null)
  if (!res?.state || res.code || !Array.isArray(res.path) || !Array.isArray(res.data) || String(res.path[res.path.length - 1]?.cid) !== cid)
    return
  const path = res.path.map(item => ({ cid: String(item.cid), name: String(item.cid) === '0' ? '全部文件' : item.name }))
  const folders = res.data.flatMap(item => item.fc === 0 && validCid(String(item.cid)) && typeof item.n === 'string'
    ? [{ cid: String(item.cid), name: item.n }]
    : [])
  const next = offset + res.data.length
  return { uid, path, folders, nextOffset: next > offset && next < res.count ? next : undefined }
}

async function destination(uid: string, selected: string | null) {
  if (selected !== null)
    return validCid(selected) && await browse(uid, selected, 0, 1) ? selected : undefined
  const result = await offlineDirectory(request).then(read<Api.OfflineApi.Res.OfflineDownloadPath>).catch(() => null)
  const folder = result?.data?.[0]
  if (result?.state && !result.code && Array.isArray(result.data) && validCid(folder?.file_id) && folder.file_name?.trim())
    return folder.file_id
}

export function validPermit(data: Permit, id: string) {
  if (data?.id !== id || !isId(id) || !isId(data.target) || data.documentTime !== performance.timeOrigin || !isFresh(data.expires))
    return false
  if (data.kind === 'quick')
    return typeof data.raw === 'string' && isSingleLink(data.raw) && encoder.encode(data.raw).length === data.bytes
  if (!validCid(data.cid))
    return false
  if (data.kind === 'list')
    return Number.isSafeInteger(data.offset) && data.offset >= 0 && (data.uid !== undefined || (data.cid === '0' && data.offset === 0))
  return data.kind === 'submit' && Array.isArray(data.urls) && data.urls.length > 0 && new Set(data.urls).size === data.urls.length
    && data.urls.every(url => typeof url === 'string' && !/[\r\n]/.test(url) && isDownloadLink(url))
}

export function outcome(res: Core.Drive115Response<Api.OfflineApi.Res.OfflineAddUrls>) {
  const item = Array.isArray(res.result) && res.result.length === 1 ? res.result[0] : undefined
  if (res.state === true && !res.code && item?.state === true)
    return 'accepted'
  if ((res.state === false && (res.code || res.message)) || item?.state === false)
    return 'rejected'
  return 'unknown'
}

async function digestKey(uid: string, url: string) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`${uid}:${url}`))
  return `magnet.sent.${btoa(String.fromCharCode(...new Uint8Array(digest)))}`
}

async function consume(data: Permit, signal: AbortSignal): Promise<Reply> {
  const live = () => !signal.aborted && ready() && isFresh(data.expires)
  const uid = await account()
  if (!uid)
    return 'login'
  if (data.kind !== 'quick' && data.uid !== uid && !(data.kind === 'list' && data.uid === undefined))
    return 'account'
  if (!live())
    return 'expired'
  if (data.kind === 'list') {
    const listing = await browse(uid, data.cid, data.offset)
    if (await account() !== uid || !live())
      return 'account'
    return listing ?? 'directory'
  }

  const urls = data.kind === 'quick' ? [data.raw] : data.urls
  const keys = await Promise.all(urls.map(url => digestKey(uid, url)))
  return navigator.locks.request<Promise<Reply>>('magnet.submit', { ifAvailable: true }, async (lock) => {
    if (!lock)
      return 'busy'
    const previous = await Promise.all(keys.map(key => GM.getValue<number>(key, 0)))
    if (previous.includes(-1))
      return 'unknown'
    if (previous.some(time => time > Date.now()))
      return 'duplicate'
    const selected = data.kind === 'quick' ? localStorage.getItem(directoryKey(uid)) : data.cid
    const cid = await destination(uid, selected)
    if (!cid)
      return 'directory'
    if (!live())
      return 'expired'
    await Promise.all(keys.map(key => GM.setValue(key, -1)))
    const same = await account() === uid
    if (!same || !live() || (data.kind === 'quick' && localStorage.getItem(directoryKey(uid)) !== selected)) {
      await Promise.all(keys.map(key => GM.deleteValue(key)))
      return same ? 'expired' : 'account'
    }
    const res = await addOfflineUrls(request, offlineFields(urls, cid)).then(read<Api.OfflineApi.Res.OfflineAddUrls>)
    if (await account() !== uid)
      return 'unknown'
    const rejected = res.state === false && (res.code || res.message)
    if (!rejected && (!Array.isArray(res.result) || res.result.length !== keys.length))
      return 'unknown'
    /** 服务器可按处理顺序回传结果。回显 URL 时按原串关联，避免重试已受理项。 */
    const results = rejected ? [] : res.result
    const byUrl = new Map(results.map(item => [item.url, item]))
    const keyed = urls.length > 1 && results.some(item => item.url)
    if (keyed && !urls.every(url => byUrl.has(url)))
      return 'unknown'
    const states = urls.map((url, index) => outcome({
      ...res,
      result: rejected ? [] : [keyed ? byUrl.get(url)! : results[index]],
    }))
    await Promise.all(keys.map((key, i) => {
      if (states[i] === 'accepted')
        return GM.setValue(key, Date.now() + lifetime)
      if (states[i] === 'rejected')
        return GM.deleteValue(key)
      return undefined
    }))
    const accepted = states.filter(state => state === 'accepted').length
    if (accepted)
      document.dispatchEvent(new Event('115master:offline-changed'))
    if (states.includes('unknown'))
      return 'unknown'
    if (data.kind === 'quick' || !accepted)
      return states[0]
    return { accepted, failed: states.flatMap((state, i) => state === 'rejected' ? [i] : []) }
  })
}

export async function receive(data: Permit, id: string): Promise<Reply> {
  if (!ready() || !navigator.locks || !validPermit(data, id))
    return 'expired'
  const controller = new AbortController()
  for (const type of ['pagehide', 'popstate', 'hashchange'])
    window.addEventListener(type, () => controller.abort(), { signal: controller.signal })
  const timer = setTimeout(() => controller.abort(), data.expires - Date.now())
  try {
    return await consume(data, controller.signal)
  }
  catch {
    return 'unknown'
  }
  finally {
    clearTimeout(timer)
    controller.abort()
  }
}
