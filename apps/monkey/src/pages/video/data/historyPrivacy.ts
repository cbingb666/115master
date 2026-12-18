import type { HistoryAccount } from './historyAccount'
import { shallowReactive, shallowRef } from 'vue'
import { historyProgress } from './historyAccount'
import { getPendingHistory, removePendingIfIdMatches } from './historyStore'

interface Identity {
  eventId?: string
  fid?: string
  pickCode?: string
}

export function privacyFlag(value: unknown) {
  if (!value || typeof value !== 'object')
    return false
  const data = value as Record<string, unknown>
  return [data.hidden, data.is_hidden, data.is_private].some(v => v === true || v === 1 || v === '1')
}

export function privateResponse(result: object) {
  return privacyFlag(result) || privacyFlag('data' in result && result.data)
}

export function shareFlag(value: unknown) {
  if (!value || typeof value !== 'object')
    return false
  const row = value as Record<string, unknown>
  return row.share_code !== undefined || row.share_uid !== undefined || row.share_type !== undefined
    || [row.share_id, row.is_share, row.is_shared, row.is_from_share, row.is_share_file, row.share]
      .some(flag => flag !== undefined && flag !== false && flag !== 0 && flag !== '0')
}

export function shareResponse(result: object) {
  return shareFlag(result) || shareFlag('data' in result && result.data)
}

function keys({ eventId, fid, pickCode }: Identity) {
  const ids: string[] = []
  if (eventId)
    ids.push(`event:${eventId}`)
  if (fid)
    ids.push(`file:${fid}`)
  if (pickCode)
    ids.push(`code:${pickCode}`)
  return ids
}

function createPrivacy(account: HistoryAccount) {
  const aliases = new Map<string, Set<string>>()
  const denied = new Set<string>()
  const privateFiles = shallowReactive(new Set<string>())
  const excludedEvents = new Set<string>()
  const requests = new Map<string, AbortController>()
  const version = shallowRef(0)

  function hidden(item: Identity) {
    return (item.eventId !== undefined && excludedEvents.has(item.eventId)) || keys(item).some(key => denied.has(key))
  }

  function signal(pickCode: string) {
    if (denied.has(`code:${pickCode}`))
      return AbortSignal.abort()
    let controller = requests.get(pickCode)
    if (!controller) {
      controller = new AbortController()
      requests.set(pickCode, controller)
    }
    return AbortSignal.any([account.signal, controller.signal])
  }

  /** 仅终止这一代进度操作。以后独立核实的个人播放仍可使用同一文件。 */
  function rejectProgress(code: string) {
    if (account.signal.aborted)
      return
    requests.get(code)?.abort()
    requests.delete(code)
    if (historyProgress.value?.uid === account.uid && historyProgress.value.pickCode === code)
      historyProgress.value = undefined
    const entry = getPendingHistory(account.uid, code)
    if (entry)
      removePendingIfIdMatches(account.uid, entry)
  }

  function revoke(item: Identity) {
    if (account.signal.aborted)
      return
    const before = denied.size
    const pending = keys(item)
    for (const key of pending) {
      if (denied.has(key))
        continue
      denied.add(key)
      pending.push(...aliases.get(key) ?? [])
      if (key.startsWith('code:'))
        rejectProgress(key.slice(5))
    }
    if (before !== denied.size)
      version.value++
  }

  /** 仅在查询键得到回显时采信补充键，用于撤销，不可据此授权播放。 */
  function revokeResponse(item: Identity, response: object, by: 'file' | 'code') {
    if (account.signal.aborted || !privateResponse(response))
      return false
    const parts = [response, ('data' in response && response.data)].filter(value => value && typeof value === 'object') as Record<string, unknown>[]
    const ids = parts.map(part => part.file_id).filter(id => id !== undefined)
    const codes = parts.map(part => part.pick_code).filter(code => code !== undefined)
    const matches = (value: unknown, id?: string) => value === id || (Number.isSafeInteger(value) && String(value) === id)
    if (item.fid && ids.some(id => !matches(id, item.fid)))
      return false
    const ownerConflict = parts.some(part => [part.user_id, part.owner_id, part.file_user_id, part.file_uid]
      .some(id => id !== undefined && !matches(id, account.uid)))
    const trusted = !ownerConflict && parts[0]?.state === true && (parts[0]?.code ?? 0) === 0
    const code = codes[0]
    const id = ids[0]
    revoke(item)
    if (by === 'file' && item.fid) {
      if (trusted && ids.length && typeof code === 'string' && code !== '0' && /^[\w-]+$/.test(code) && codes.every(value => value === code))
        revoke({ pickCode: code })
      privateFiles.add(item.fid)
    }
    if (by === 'code' && trusted && code === item.pickCode && code && codes.every(value => value === code)
      && (typeof id === 'string' || Number.isSafeInteger(id)) && /^[1-9]\d*$/.test(String(id)) && ids.every(value => matches(value, String(id)))) {
      revoke({ fid: String(id) })
    }
    return true
  }

  function link(item: Identity) {
    const ids = keys(item)
    for (const key of ids) {
      const related = aliases.get(key) ?? new Set<string>()
      ids.forEach(id => related.add(id))
      aliases.set(key, related)
    }
    if (ids.some(key => denied.has(key)))
      revoke(item)
  }
  /** 分享来源只否决这条事件，不能否决同文件的另一次个人观看。 */
  function exclude(eventId?: string) {
    if (!account.signal.aborted && eventId && !excludedEvents.has(eventId)) {
      excludedEvents.add(eventId)
      version.value++
    }
  }
  return { hidden, link, revoke, revokeResponse, rejectProgress, privateFiles, exclude, version, signal }
}

const sessions = new WeakMap<HistoryAccount, ReturnType<typeof createPrivacy>>()

export function historyPrivacy(account: HistoryAccount) {
  let privacy = sessions.get(account)
  if (!privacy) {
    privacy = createPrivacy(account)
    sessions.set(account, privacy)
  }
  return privacy
}
