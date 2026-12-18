import type { HistoryAccount } from '@/pages/video/data/historyAccount'
import type { FileScore } from '@/utils/fileScore'
import { Core } from '@115master/drive115'
import { historyPrivacy, privacyFlag, privateResponse, shareFlag } from '@/pages/video/data/historyPrivacy'
import { drive115 } from '@/utils/drive115Instance'
import { normalizeFileScore } from '@/utils/fileScore'

export interface RecentItem {
  eventId: string
  fid?: string
  /** 仅用于展示和播放关联，不能据此删除网盘文件。 */
  unverifiedFile?: boolean
  parentId?: string
  pickCode?: string
  sha1?: string
  name: string
  /** 历史记录返回的文件大小，字节。 */
  fileSize?: number
  /** 观看时刻，Unix 秒。 */
  watchedAt?: number
  /** 文件内的播放位置，秒。 */
  seconds?: number
  duration?: number
  done?: boolean
  cover?: string
  blocked?: 'trash' | 'deleted' | 'denied' | 'unlinked'
  starred?: boolean
  score?: FileScore
  tags: string[]
}

type RecentErrorKind = 'hidden' | 'disabled' | 'expired' | 'denied' | 'limited' | 'invalid' | 'network' | 'unconfirmed'

export class RecentError extends Error {
  constructor(readonly kind: RecentErrorKind, readonly retryAfter?: number, readonly stage?: string) {
    super(kind)
    this.name = 'RecentError'
  }
}

export function historyError(error: unknown, source: 'LIST' | 'FILE' | 'PROGRESS' | 'CHECK' | 'PRIVACY') {
  if (error instanceof RecentError)
    return error
  if (!(error instanceof Core.Drive115Error))
    return new RecentError('network', undefined, `${source}-NET`)
  const { code, statusCode, retryAfterMs, cause } = error
  if (error.action === 'relogin' || statusCode === 401)
    return new RecentError('expired', undefined, `${source}-LOGIN`)
  if (code === Core.Drive115ErrorCode.RateLimited || error.action === 'verify')
    return new RecentError('limited', retryAfterMs ? Math.ceil(retryAfterMs / 1000) : undefined, `${source}-LIMIT`)
  if (statusCode === 403)
    return new RecentError('denied', undefined, `${source}-DENIED`)
  if (code !== Core.Drive115ErrorCode.DecodeError)
    return new RecentError('network', undefined, `${source}-NET`)
  if (cause instanceof SyntaxError)
    return new RecentError('invalid', undefined, `${source}-JSON`)
  const issue = (cause as { issues?: { path: unknown[], params?: { fileMetadataOnly?: boolean } }[] } | undefined)?.issues?.[0]
  if (source === 'FILE' && issue?.params?.fileMetadataOnly === true)
    return new RecentError('invalid', undefined, 'FILE-META')
  if (source === 'LIST' && issue) {
    const [field, child] = issue.path
    if (field === 'state')
      return new RecentError('invalid', undefined, 'LIST-STATE')
    if (field === 'data')
      return new RecentError('invalid', undefined, child === 'list' ? 'LIST-ROWS' : child === 'total' ? 'LIST-TOTAL' : 'LIST-DATA')
  }
  return new RecentError('invalid', undefined, `${source}-SCHEMA`)
}

function integer(value: unknown) {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : undefined
}

function flag(value: unknown) {
  if (value === 1 || value === '1' || value === true)
    return true
  if (value === 0 || value === '0' || value === false)
    return false
}

function positiveId(value: unknown) {
  if (typeof value === 'string')
    return /^[1-9]\d*$/.test(value) ? value : undefined
  return integer(value) ? String(value) : undefined
}

export function canDeleteHistory(item: RecentItem) {
  return typeof item.eventId === 'string' && positiveId(item.eventId) !== undefined
}

export function canDeleteRecent(item: RecentItem): item is RecentItem & { fid: string } {
  return !item.blocked && !item.unverifiedFile && typeof item.fid === 'string' && positiveId(item.fid) !== undefined
}

export function folderId(value: unknown) {
  return value === 0 || value === '0' ? '0' : positiveId(value)
}

function keyText(value: unknown) {
  return typeof value === 'string' && /^[\w-]+$/.test(value) ? value : undefined
}

function coverUrl(value: unknown) {
  if (typeof value !== 'string' || !value)
    return
  try {
    const url = new URL(value, 'https://115.com')
    if (url.protocol === 'https:' && !url.username && !url.password
      && /(?:^|\.)(?:115\.com|115cdn\.net|115vod\.com)$/.test(url.hostname)
      && (value.startsWith('/') || value.startsWith('https://'))) {
      return value
    }
  }
  catch {
    return undefined
  }
}

const availability = [undefined, 'trash', 'deleted', 'denied'] as const

function identity(row: Record<string, unknown>) {
  const eventId = keyText(row.id) ?? integer(row.id)?.toString()
  const fid = positiveId(row.file_id)
  const pickCode = row.pick_code === '0' ? undefined : keyText(row.pick_code)
  return { eventId, fid, pickCode }
}

function isRestricted(row: Record<string, unknown>) {
  return [row.hidden, row.is_private, row.is_hidden, row.is_hide, row.hide, row.is_secret].some(value => value !== undefined && flag(value) !== false)
}

function conflictingOrigin(row: Record<string, unknown>) {
  return shareFlag(row)
    || [row.aid, row.area_id, row.file_aid, row.file_area_id].some(value => value !== undefined && integer(value) !== 1)
}

function labelIds(value: unknown) {
  if (!Array.isArray(value))
    return []
  const ids = new Set<string>()
  for (const label of value) {
    const raw = label && typeof label === 'object' ? label.id ?? label.label_id : label
    const id = typeof raw === 'string' ? raw.trim() : positiveId(raw)
    if (id)
      ids.add(id)
  }
  return [...ids]
}

function readEvent(value: unknown, hidden: Set<string>, uid?: string): RecentItem | undefined | null {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new RecentError('invalid', undefined, 'ROW-SHAPE')
  const row = value as Record<string, unknown>
  const type = integer(row.type)
  if (type === undefined)
    throw new RecentError('invalid', undefined, row.type === undefined ? 'ROW-NO-TYPE' : 'ROW-TYPE')
  if (type !== 3)
    return
  const { eventId, fid, pickCode } = identity(row)
  if (isRestricted(row)) {
    if (!eventId && !fid && !pickCode)
      throw new RecentError('hidden', undefined, 'ROW-PRIVATE')
    if (eventId)
      hidden.add(`event:${eventId}`)
    if (fid)
      hidden.add(`file:${fid}`)
    if (pickCode)
      hidden.add(`code:${pickCode}`)
    return
  }
  const area = integer(row.aid)
  if ((area !== undefined && area !== 1) || positiveId(row.share_id))
    return
  if (row.user_id !== undefined && (!uid || positiveId(row.user_id) !== uid))
    throw new RecentError('denied', undefined, 'ROW-ACCOUNT')
  if (conflictingOrigin(row))
    return null

  const state = row.availability_state === undefined ? 0 : integer(row.availability_state)
  const time = integer(row.update_time)
  const watchedAt = time && time < 10_000_000_000 ? time : undefined
  const seconds = integer(row.current_time)
  const duration = integer(row.play_long) || undefined
  const parentId = fid ? folderId(row.parent_id) : undefined
  /** Web 历史可能不带区域和分享字段。只接受当前账号明确非私密的文件事件。 */
  const web = row.aid === undefined && row.share_id === undefined
  const unverifiedFile = ((web || row.file_category !== undefined) && integer(row.file_category) !== 1)
    || [row.owner_id, row.file_user_id, row.file_uid].some(id => id !== undefined && (!uid || positiveId(id) !== uid))
  if (web) {
    if (!uid || positiveId(row.user_id) !== uid || flag(row.is_private) !== false
      || unverifiedFile || integer(row.source) === undefined || state === undefined || state >= availability.length
      || !eventId || !fid || !pickCode || !parentId || !watchedAt || seconds === undefined || (duration && seconds > duration)) {
      return null
    }
  }
  else if (area !== 1 || (row.share_id !== '0' && row.share_id !== 0)) {
    return null
  }
  if (!eventId || state === undefined || state >= availability.length)
    throw new RecentError('invalid', undefined, !eventId ? 'ROW-ID' : 'ROW-STATE')
  const base = { eventId, fid, pickCode, watchedAt }
  const blocked = availability[state]
  if (blocked)
    return { ...base, blocked, name: '视频文件', tags: [] }

  const name = typeof row.file_name === 'string' && row.file_name.trim() ? row.file_name : '视频文件'
  if (!fid && !pickCode)
    return { ...base, name, blocked: 'unlinked', tags: [] }
  const score = row.score !== undefined && row.score !== null && row.score !== ''
    ? normalizeFileScore(row.score)
    : undefined
  return {
    ...base,
    ...(unverifiedFile && { unverifiedFile }),
    parentId,
    name,
    fileSize: integer(row.file_size ?? row.size) || undefined,
    seconds: seconds !== undefined && duration !== undefined && seconds > duration ? undefined : seconds,
    duration,
    done: flag(row.played_end),
    sha1: [row.hash, row.sha1, row.sha].find((hash): hash is string => typeof hash === 'string' && /^[a-f\d]{40}$/i.test(hash)),
    cover: coverUrl(row.thumb),
    starred: web ? flag(row.is_mark) ?? flag(row.star) : flag(row.star),
    ...(score !== undefined && { score }),
    tags: labelIds(row.labels),
  }
}

export async function fetchRecentPage(
  offset: number,
  limit: number,
  signal: AbortSignal,
  account?: HistoryAccount,
) {
  const privacy = account && historyPrivacy(account)
  signal.throwIfAborted()
  const response = await drive115.file.getVideoHistory({ offset, limit }, signal).catch((error: unknown) => {
    signal.throwIfAborted()
    throw historyError(error, 'LIST')
  })
  const { state, data } = response
  if (privacy && Array.isArray(data?.list)) {
    for (const value of data.list) {
      if (!value || typeof value !== 'object')
        continue
      const row = value as Record<string, unknown>
      if (integer(row.type) !== 3)
        continue
      const id = identity(row)
      if (privacyFlag(row)) {
        privacy.revoke(id)
      }
      else if (isRestricted(row) || conflictingOrigin(row)) {
        privacy.exclude(id.eventId)
      }
    }
  }
  signal.throwIfAborted()
  if (privateResponse(response) || (data?.hidden !== undefined && flag(data.hidden) !== false))
    throw new RecentError('hidden', undefined, 'LIST-PRIVATE')
  const enabled = data?.enabled === undefined ? true : flag(data.enabled)
  if (!enabled)
    throw new RecentError(enabled === false ? 'disabled' : 'hidden', undefined, 'LIST-PRIVACY')
  if (response.code === 403)
    throw new RecentError('denied', undefined, 'LIST-DENIED')
  if (state !== true || (response.code ?? 0) !== 0)
    throw new RecentError('invalid', undefined, 'LIST-REJECT')
  if (!data)
    throw new RecentError('invalid', undefined, 'LIST-NO-DATA')

  const total = integer(data.total)
  const { list } = data
  if (!Array.isArray(list))
    throw new RecentError('invalid', undefined, 'LIST-NO-ROWS')
  if (total === undefined || total < list.length || (offset === 0 && !list.length && total > 0))
    throw new RecentError('invalid', undefined, data.total == null ? 'LIST-NO-TOTAL' : 'LIST-COUNT')
  const hidden = new Set<string>()
  const items: RecentItem[] = []
  let unconfirmed = false
  for (const row of list) {
    const event = readEvent(row, hidden, account?.uid)
    if (event) {
      privacy?.link(event)
      items.push(event)
    }
    else if (event === null) {
      unconfirmed = true
    }
  }
  if (!items.length && unconfirmed && !account)
    throw new RecentError('invalid', undefined, 'ROW-SCOPE')
  return {
    items: items.filter(item => !privacy?.hidden(item)),
    total,
    rawCount: list.length,
    hidden,
    ...(unconfirmed && { unconfirmed }),
  }
}

function keepLatest(index: Map<string, RecentItem>, key: string, item: RecentItem) {
  const old = index.get(key)
  const linked = old?.blocked === 'unlinked' && item.blocked !== 'unlinked'
  const restricted = !old?.blocked && item.blocked && item.blocked !== 'unlinked'
  if (!old || (item.watchedAt ?? -1) > (old.watchedAt ?? -1)
    || (item.watchedAt === old.watchedAt && (linked || restricted))) {
    index.set(key, item)
  }
}

export function mergeRecent(previous: RecentItem[], next: RecentItem[]): RecentItem[] {
  const events = new Map<string, RecentItem>()
  const aliases = new Map<string, string | null>()
  for (const item of [...previous, ...next]) {
    keepLatest(events, item.eventId, item)
    const { fid, pickCode } = item
    if (!fid || !pickCode)
      continue
    const known = aliases.get(pickCode)
    aliases.set(pickCode, known === undefined || known === fid ? fid : null)
  }

  const files = new Map<string, RecentItem>()
  for (const item of events.values()) {
    const fid = item.fid ?? (item.pickCode && aliases.get(item.pickCode))
    const key = fid ? `fid:${fid}` : item.pickCode ? `pc:${item.pickCode}` : `event:${item.eventId}`
    if (fid === null && !item.blocked)
      keepLatest(files, key, { ...item, blocked: 'unlinked', cover: undefined, sha1: undefined, fileSize: undefined, starred: undefined, score: undefined, tags: [] })
    else
      keepLatest(files, key, fid && !item.fid ? { ...item, fid, unverifiedFile: true } : item)
  }
  return [...files.values()].sort((a, b) => (b.watchedAt ?? -1) - (a.watchedAt ?? -1))
}
