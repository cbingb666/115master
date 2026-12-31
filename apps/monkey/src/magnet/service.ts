import type { Api, Core } from '@115master/drive115'
import type { IRequest } from '@115master/shared'
import type { Receipt } from './feedback'
import { GM_getValue, GM_setValue } from '$'
import {
  addOfflineUrls,
  checkWafResponse,
  Drive115Error,
  Drive115ErrorCode,
  listFiles,
  listShortcuts,
  normalizeResponse,
  offlineDirectory,
  offlineFields,
  readCheckedText,
  userAccount,
} from '@115master/drive115/offline-web'
import GM_VALUE_KEY from '@/constants/gm.value.key'
import { isDownloadLink } from '@/utils/downloadLink'
import { isSingleLink, parseMagnet } from './candidate'
import { getNatives } from './natives'
import { magnetRequest } from './request'
import { getQuickFolder, validCid, validUid } from './settings'

export interface Folder {
  cid: string
  name: string
}

export interface SubmitGuard {
  beforeSubmit: (uid: string) => 'account' | 'exists' | 'unknown' | undefined
  onDestination?: (folder: Folder) => void
}

export interface Listing {
  uid: string
  path: Folder[]
  folders: Folder[]
  nextOffset?: number
}

export interface SubmitResult {
  accepted: number
  exists: number
  failed: number[]
  failureReason?: Receipt
}

export type OfflineOutcome = 'accepted' | 'exists' | 'quota' | 'invalidLink' | 'verify' | 'login' | 'rejected' | 'unknown'

export type MagnetReply = Receipt | Listing | SubmitResult

export interface SentRecord {
  state: 'accepted' | 'unknown'
  expiresAt: number
}

const PAGE_SIZE = 100
export const DEDUPE_LIFETIME_MS = 30_000
export const UNKNOWN_SENTINEL_TTL_MS = 90_000
export const MAX_SENT_MAP_ENTRIES = 200
const encoder = new TextEncoder()

/** 同页并发互斥锁，兼容非安全上下文（http:// 下 navigator.locks 不可用）。 */
let inFlightSubmit = false

async function withSubmitLock<T>(run: () => Promise<T>, onBusy: () => T): Promise<T> {
  if (inFlightSubmit)
    return onBusy()
  inFlightSubmit = true
  try {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
    if (locks && typeof locks.request === 'function') {
      return await locks.request<Promise<T>>('115master.magnet.submit', { ifAvailable: true }, async (lock) => {
        if (!lock)
          return onBusy()
        return run()
      })
    }
    return await run()
  }
  finally {
    inFlightSubmit = false
  }
}

/** 纯 JS SHA-256 兜底，仅在 http:// 非安全上下文缺少 crypto.subtle 时启用。 */
function sha256Fallback(data: Uint8Array): Uint8Array {
  const K = new Uint32Array([
    0x428A2F98,
    0x71374491,
    0xB5C0FBCF,
    0xE9B5DBA5,
    0x3956C25B,
    0x59F111F1,
    0x923F82A4,
    0xAB1C5ED5,
    0xD807AA98,
    0x12835B01,
    0x243185BE,
    0x550C7DC3,
    0x72BE5D74,
    0x80DEB1FE,
    0x9BDC06A7,
    0xC19BF174,
    0xE49B69C1,
    0xEFBE4786,
    0x0FC19DC6,
    0x240CA1CC,
    0x2DE92C6F,
    0x4A7484AA,
    0x5CB0A9DC,
    0x76F988DA,
    0x983E5152,
    0xA831C66D,
    0xB00327C8,
    0xBF597FC7,
    0xC6E00BF3,
    0xD5A79147,
    0x06CA6351,
    0x14292967,
    0x27B70A85,
    0x2E1B2138,
    0x4D2C6DFC,
    0x53380D13,
    0x650A7354,
    0x766A0ABB,
    0x81C2C92E,
    0x92722C85,
    0xA2BFE8A1,
    0xA81A664B,
    0xC24B8B70,
    0xC76C51A3,
    0xD192E819,
    0xD6990624,
    0xF40E3585,
    0x106AA070,
    0x19A4C116,
    0x1E376C08,
    0x2748774C,
    0x34B0BCB5,
    0x391C0CB3,
    0x4ED8AA4A,
    0x5B9CCA4F,
    0x682E6FF3,
    0x748F82EE,
    0x78A5636F,
    0x84C87814,
    0x8CC70208,
    0x90BEFFFA,
    0xA4506CEB,
    0xBEF9A3F7,
    0xC67178F2,
  ])
  const H = new Uint32Array([
    0x6A09E667,
    0xBB67AE85,
    0x3C6EF372,
    0xA54FF53A,
    0x510E527F,
    0x9B05688C,
    0x1F83D9AB,
    0x5BE0CD19,
  ])
  const bitLen = data.length * 8
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64
  const padded = new Uint8Array(paddedLen)
  padded.set(data)
  padded[data.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false)
  view.setUint32(paddedLen - 4, bitLen >>> 0, false)
  const w = new Uint32Array(64)
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n))
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++)
      w[i] = view.getUint32(offset + i * 4, false)
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3)
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10)
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0
    }
    let [a, b, c, d, e, f, g, h] = H
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e!, 6) ^ rotr(e!, 11) ^ rotr(e!, 25)
      const ch = (e! & f!) ^ (~e! & g!)
      const temp1 = (h! + S1 + ch + K[i]! + w[i]!) >>> 0
      const S0 = rotr(a!, 2) ^ rotr(a!, 13) ^ rotr(a!, 22)
      const maj = (a! & b!) ^ (a! & c!) ^ (b! & c!)
      const temp2 = (S0 + maj) >>> 0
      h = g
      g = f
      f = e
      e = (d! + temp1) >>> 0
      d = c
      c = b
      b = a
      a = (temp1 + temp2) >>> 0
    }
    H[0] = (H[0]! + a!) >>> 0
    H[1] = (H[1]! + b!) >>> 0
    H[2] = (H[2]! + c!) >>> 0
    H[3] = (H[3]! + d!) >>> 0
    H[4] = (H[4]! + e!) >>> 0
    H[5] = (H[5]! + f!) >>> 0
    H[6] = (H[6]! + g!) >>> 0
    H[7] = (H[7]! + h!) >>> 0
  }
  const out = new Uint8Array(32)
  const outView = new DataView(out.buffer)
  for (let i = 0; i < 8; i++)
    outView.setUint32(i * 4, H[i]!, false)
  return out
}

export async function digestKey(uid: string, url: string): Promise<string> {
  /** 同一资源的名称、tracker 和 BTIH 编码形式可以不同，实际提交仍使用原串。 */
  const hash = parseMagnet(url).btih
  const bytes = encoder.encode(`${uid}:${hash ? `btih:${hash}` : url}`)
  const subtle = globalThis.crypto?.subtle
  const hashBytes = subtle
    ? new Uint8Array(await subtle.digest('SHA-256', bytes))
    : sha256Fallback(bytes)
  return btoa(String.fromCharCode(...hashBytes))
}

/**
 * 使用 document-start 快照的 JSON.parse 与实例锁定 text() 读取响应，
 * 避免第三方页面篡改全局 JSON.parse 或 Response.prototype.text。
 */
export async function readMagnetResponse<T>(response: Response): Promise<Core.Drive115Response<T>> {
  const text = await readCheckedText(response)

  let json: unknown
  try {
    json = getNatives().jsonParse(text)
  }
  catch (cause) {
    checkWafResponse(response, text)
    throw new Drive115Error('Invalid JSON response', Drive115ErrorCode.DecodeError, {
      statusCode: response.status || undefined,
      url: response.url || undefined,
      cause,
    })
  }

  if (
    !json
    || typeof json !== 'object'
    || !('state' in json)
    || (typeof json.state !== 'boolean' && json.state !== 1 && json.state !== 0)
  ) {
    throw new Drive115Error('无效响应', Drive115ErrorCode.DecodeError, {
      statusCode: response.status || undefined,
      url: response.url || undefined,
    })
  }
  return normalizeResponse<T>(json, undefined, response)
}

const readResponse = readMagnetResponse

const EXISTS_MESSAGE_PATTERN = /任务已存在|已存在.*重复|请勿输入重复|链接已添加|已在离线|重复.*(?:任务|链接)/
const LOGIN_MESSAGE_PATTERN = /未登录|请先登录|登录已过期|重新登录/
const VERIFY_MESSAGE_PATTERN = /验证|频繁|风控|拦截/
const QUOTA_MESSAGE_PATTERN = /配额|空间不足|容量不足|剩余.*不足|次数.*(?:不足|用完|上限)|任务.*(?:上限|已满|过多)/
const INVALID_LINK_MESSAGE_PATTERN = /链接.*(?:无效|错误|失效|不支持|格式)|不支持.*(?:协议|链接)|错误的链接|无效.*链接|解析.*失败/

const EXISTS_ERROR_CODES = new Set([10008])
const LOGIN_ERROR_CODES = new Set([99, 990001])
const VERIFY_ERROR_CODES = new Set([911, 590075])
const QUOTA_ERROR_CODES = new Set([10009, 10010, 10015, 10016, 10017])
const INVALID_LINK_ERROR_CODES = new Set([10004, 10005])

function extractErrorCode(record: unknown): number {
  if (!record || typeof record !== 'object')
    return 0
  const data = record as Record<string, unknown>
  for (const key of ['errcode', 'errno', 'errNo', 'code', 'msg_code']) {
    const value = Number(data[key])
    if (Number.isFinite(value) && value !== 0)
      return value
  }
  return 0
}

function extractErrorMessage(record: unknown): string {
  if (!record || typeof record !== 'object')
    return ''
  const data = record as Record<string, unknown>
  for (const key of ['error_msg', 'error', 'message', 'msg']) {
    const value = data[key]
    if (typeof value === 'string' && value.trim())
      return value.trim()
  }
  return ''
}

/** 将 115 原始错误码与文案归类为受控状态，绝不向第三方网页透传原始报错正文。 */
export function classifyOfflineRejection(code: number, message: string): Exclude<OfflineOutcome, 'accepted' | 'unknown'> {
  if (EXISTS_ERROR_CODES.has(code) || EXISTS_MESSAGE_PATTERN.test(message))
    return 'exists'
  if (LOGIN_ERROR_CODES.has(code) || LOGIN_MESSAGE_PATTERN.test(message))
    return 'login'
  if (VERIFY_ERROR_CODES.has(code) || VERIFY_MESSAGE_PATTERN.test(message))
    return 'verify'
  if (QUOTA_ERROR_CODES.has(code) || QUOTA_MESSAGE_PATTERN.test(message))
    return 'quota'
  if (INVALID_LINK_ERROR_CODES.has(code) || INVALID_LINK_MESSAGE_PATTERN.test(message))
    return 'invalidLink'
  return 'rejected'
}

export function outcome(res: Core.Drive115Response<Api.OfflineApi.Res.OfflineAddUrls>): OfflineOutcome {
  const item = Array.isArray(res.result) && res.result.length === 1 ? res.result[0] : undefined
  if (res.state === true && !res.code && item?.state === true)
    return 'accepted'
  const topCode = extractErrorCode(res) || res.code
  const topMessage = extractErrorMessage(res) || res.message
  if (item?.state === false) {
    const itemCode = extractErrorCode(item) || topCode
    const itemMessage = extractErrorMessage(item) || topMessage
    return classifyOfflineRejection(itemCode, itemMessage)
  }
  if (res.state === false && (topCode || topMessage))
    return classifyOfflineRejection(topCode, topMessage)
  return 'unknown'
}

function pruneSentMap(raw: unknown, now: number): Record<string, SentRecord> {
  const result: Record<string, SentRecord> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    return result

  const validEntries: Array<[string, SentRecord]> = []
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object')
      continue
    const rec = value as Record<string, unknown>
    const state = rec.state
    const expiresAt = rec.expiresAt
    if (
      (state === 'accepted' || state === 'unknown')
      && typeof expiresAt === 'number'
      && Number.isFinite(expiresAt)
      && expiresAt > now
    ) {
      validEntries.push([key, { state, expiresAt }])
    }
  }

  if (validEntries.length > MAX_SENT_MAP_ENTRIES) {
    validEntries.sort((a, b) => b[1].expiresAt - a[1].expiresAt)
    validEntries.length = MAX_SENT_MAP_ENTRIES
  }

  for (const [key, rec] of validEntries)
    result[key] = rec
  return result
}

function readSentMap(now = Date.now()): Record<string, SentRecord> {
  try {
    if (typeof GM_getValue !== 'function')
      return {}
    return pruneSentMap(GM_getValue(GM_VALUE_KEY.MAGNET_SENT_MAP, undefined), now)
  }
  catch {
    return {}
  }
}

function writeSentMap(map: Record<string, SentRecord>, now = Date.now()): void {
  try {
    if (typeof GM_setValue === 'function')
      GM_setValue(GM_VALUE_KEY.MAGNET_SENT_MAP, pruneSentMap(map, now))
  }
  catch {}
}

function updateSentKeys(updates: Record<string, SentRecord | null>, now = Date.now()): void {
  const map = readSentMap(now)
  for (const [key, record] of Object.entries(updates)) {
    if (record === null)
      delete map[key]
    else
      map[key] = record
  }
  writeSentMap(map, now)
}

function deleteSentKeys(keys: readonly string[]): void {
  const patch: Record<string, null> = {}
  for (const key of keys)
    patch[key] = null
  updateSentKeys(patch)
}

function notifyOfflineChanged(): void {
  try {
    GM_setValue(GM_VALUE_KEY.MAGNET_OFFLINE_CHANGED_AT, Date.now())
  }
  catch {}
}

export function createMagnetService(request: IRequest = magnetRequest) {
  async function account(): Promise<string | null> {
    const result = await userAccount(request).then(readResponse<Api.UserApi.Res.UserAq>).catch(() => null)
    const uid = String(result?.data?.uid ?? '')
    return result?.state && !result.code && validUid(uid) ? uid : null
  }

  async function browse(uid: string, cid: string, offset: number, limit = PAGE_SIZE): Promise<Listing | undefined> {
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
    }).then(readResponse<Api.FileApi.Res.Files>).catch(() => null)
    if (
      !res?.state
      || res.code
      || !Array.isArray(res.path)
      || !Array.isArray(res.data)
      || String(res.path[res.path.length - 1]?.cid) !== cid
    ) {
      return undefined
    }
    const path = res.path.map(item => ({
      cid: String(item.cid),
      name: String(item.cid) === '0' ? '全部文件' : item.name,
    }))
    const folders = res.data.flatMap(item =>
      item.fc === 0 && validCid(String(item.cid)) && typeof item.n === 'string'
        ? [{ cid: String(item.cid), name: item.n }]
        : [],
    )
    const next = offset + res.data.length
    return {
      uid,
      path,
      folders,
      nextOffset: next > offset && next < res.count ? next : undefined,
    }
  }

  async function recentFolders(): Promise<Folder[]> {
    const result = await offlineDirectory(request).then(readResponse<Api.OfflineApi.Res.OfflineDownloadPath>).catch(() => null)
    if (!result?.state || result.code || !Array.isArray(result.data))
      return []
    return result.data.flatMap(folder =>
      validCid(folder?.file_id) && folder.file_name?.trim()
        ? [{ cid: folder.file_id, name: folder.file_id === '0' ? '全部文件' : folder.file_name.trim() }]
        : [],
    )
  }

  async function shortcuts(): Promise<Folder[]> {
    const result = await listShortcuts(request).then(readResponse<Api.FileApi.Res.GetShortcuts>).catch(() => null)
    const list = result?.data?.list
    if (!result?.state || result.code || !Array.isArray(list))
      return []
    return list.flatMap(item =>
      validCid(item?.file_id) && item.file_name?.trim()
        ? [{ cid: item.file_id, name: item.file_id === '0' ? '全部文件' : item.file_name.trim() }]
        : [],
    )
  }

  async function defaultFolder(): Promise<Folder | undefined> {
    return (await recentFolders())[0]
  }

  async function resolveDestination(uid: string, selected: string | null) {
    if (selected === null)
      return defaultFolder()
    if (validCid(selected))
      return (await browse(uid, selected, 0, 1))?.path.slice(-1)[0]
  }

  async function browseFolders(cid = '0', offset = 0, expectedUid?: string): Promise<Listing | Receipt> {
    try {
      if (!validCid(cid) || !Number.isSafeInteger(offset) || offset < 0)
        return 'directory'
      const uid = await account()
      if (!uid)
        return 'login'
      if (expectedUid !== undefined && expectedUid !== uid)
        return 'account'
      const listing = await browse(uid, cid, offset)
      if (!listing)
        return 'directory'
      if (await account() !== uid)
        return 'account'
      return listing
    }
    catch {
      return 'unknown'
    }
  }

  async function submitInternal(
    mode: 'quick' | 'batch',
    urls: string[],
    targetCid?: string,
    expectedUid?: string,
    guard?: SubmitGuard,
  ): Promise<SubmitResult | Receipt> {
    try {
      const uid = await account()
      if (!uid)
        return 'login'
      if (expectedUid !== undefined && expectedUid !== uid)
        return 'account'

      const blocked = guard?.beforeSubmit(uid)
      if (blocked)
        return blocked
      const keys = await Promise.all(urls.map(url => digestKey(uid, url)))
      if (new Set(keys).size !== keys.length)
        return 'duplicate'
      return await withSubmitLock<SubmitResult | Receipt>(async () => {
        const now = Date.now()
        const sentMap = readSentMap(now)
        const existing = keys.map(key => sentMap[key]).filter((item): item is SentRecord => Boolean(item))
        if (existing.some(item => item.state === 'unknown'))
          return 'unknown'
        if (existing.some(item => item.state === 'accepted'))
          return 'duplicate'

        const selected = mode === 'quick' ? getQuickFolder(uid) : (targetCid ?? null)
        const folder = await resolveDestination(uid, selected)
        if (!folder)
          return 'directory'
        const { cid } = folder
        guard?.onDestination?.(folder)

        /** 提交前写入有限 TTL 占位，避免崩溃或网络中断造成永久死锁 */
        const pendingPatch: Record<string, SentRecord> = {}
        const pendingExpires = Date.now() + UNKNOWN_SENTINEL_TTL_MS
        for (const key of keys)
          pendingPatch[key] = { state: 'unknown', expiresAt: pendingExpires }
        updateSentKeys(pendingPatch)

        const sameAccount = await account() === uid
        if (!sameAccount || (mode === 'quick' && getQuickFolder(uid) !== selected)) {
          deleteSentKeys(keys)
          return sameAccount ? 'directory' : 'account'
        }

        const stopped = guard?.beforeSubmit(uid)
        if (stopped) {
          deleteSentKeys(keys)
          return stopped
        }
        let res: Core.Drive115Response<Api.OfflineApi.Res.OfflineAddUrls>
        try {
          res = await addOfflineUrls(request, offlineFields(urls, cid))
            .then(readResponse<Api.OfflineApi.Res.OfflineAddUrls>)
        }
        catch (error) {
          if (error instanceof Drive115Error) {
            if (error.action === 'relogin') {
              deleteSentKeys(keys)
              return 'login'
            }
            if (error.action === 'verify' || error.code === Drive115ErrorCode.RateLimited) {
              deleteSentKeys(keys)
              return 'verify'
            }
          }
          // 真正未知的网络异常保留有限 TTL 占位（到期自动解锁），不自动补投
          return 'unknown'
        }

        if (await account() !== uid)
          return 'unknown'

        const topRejected = res.state === false && Boolean(extractErrorCode(res) || res.code || extractErrorMessage(res) || res.message)
        if (!topRejected && (!Array.isArray(res.result) || res.result.length !== keys.length))
          return 'unknown'

        const results = topRejected ? [] : res.result
        const byUrl = new Map(results.map(item => [item.url, item]))
        const keyed = urls.length > 1 && results.some(item => item.url)
        if (keyed && !urls.every(url => byUrl.has(url)))
          return 'unknown'

        const states = urls.map((url, index) => outcome({
          ...res,
          result: topRejected ? [] : [keyed ? byUrl.get(url)! : results[index]],
        }))

        const finishNow = Date.now()
        const finalPatch: Record<string, SentRecord | null> = {}
        for (let i = 0; i < keys.length; i++) {
          if (states[i] === 'accepted' || states[i] === 'exists')
            finalPatch[keys[i]!] = { state: 'accepted', expiresAt: finishNow + DEDUPE_LIFETIME_MS }
          else if (states[i] === 'unknown')
            finalPatch[keys[i]!] = { state: 'unknown', expiresAt: finishNow + UNKNOWN_SENTINEL_TTL_MS }
          else
            finalPatch[keys[i]!] = null
        }
        updateSentKeys(finalPatch, finishNow)

        const accepted = states.filter(state => state === 'accepted').length
        const exists = states.filter(state => state === 'exists').length
        if (accepted > 0)
          notifyOfflineChanged()

        if (states.includes('unknown'))
          return 'unknown'
        if (mode === 'quick')
          return states[0]!

        const failed = states.flatMap((state, i) => (state !== 'accepted' && state !== 'exists' ? [i] : []))
        const failureReasons = [...new Set(failed.map(index => states[index]!))]
        const failureReason = failureReasons.length === 1 ? failureReasons[0] : undefined

        if (accepted === 0 && exists === 0)
          return failureReason ?? 'rejected'

        return {
          accepted,
          exists,
          failed,
          ...(failureReason ? { failureReason } : {}),
        }
      }, () => 'busy')
    }
    catch {
      return 'unknown'
    }
  }

  async function quickDownload(raw: string, uid?: string, guard?: SubmitGuard): Promise<Receipt> {
    if (!isSingleLink(raw))
      return 'invalidLink'
    const reply = await submitInternal('quick', [raw], undefined, uid, guard)
    return typeof reply === 'string' ? reply : 'accepted'
  }

  async function submitBatch(uid: string, cid: string, urls: string[], guard?: SubmitGuard): Promise<SubmitResult | Receipt> {
    if (!validUid(uid))
      return 'account'
    if (!validCid(cid))
      return 'directory'
    const unique = [...new Set(urls)]
    if (!unique.length || unique.length !== urls.length || !unique.every(url => !/[\r\n]/.test(url) && isDownloadLink(url)))
      return 'invalidLink'
    return submitInternal('batch', unique, cid, uid, guard)
  }

  return {
    account,
    defaultFolder,
    recentFolders,
    shortcuts,
    browseFolders,
    quickDownload,
    submitBatch,
  }
}

export const magnetService = createMagnetService()
