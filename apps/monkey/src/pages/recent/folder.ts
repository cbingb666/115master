import type { RouteLocationNormalized, Router } from 'vue-router'
import type { HistoryAccount } from '@/pages/video/data/historyAccount'
import { historyAccount } from '@/pages/video/data/historyAccount'
import { historyPrivacy, shareResponse } from '@/pages/video/data/historyPrivacy'
import { drive115 } from '@/utils/drive115Instance'
import { normalizeFileScore } from '@/utils/fileScore'
import { folderId } from './model'
import { hasPersonalConflict } from './personal'

interface Target {
  eventId: string
  fid: string
  pickCode?: string
}

export async function readRecentFile(item: Target, account: HistoryAccount, signal: AbortSignal) {
  const restrictions = historyPrivacy(account)
  const result = await drive115.file.getFileInfo({ cid: item.fid }, signal)
  signal.throwIfAborted()
  restrictions.revokeResponse(item, result, 'file')
  if (shareResponse(result))
    restrictions.exclude(item.eventId)
  if (restrictions.hidden(item))
    return 'denied'
  const info = result.data
  if (!result.state || !info) {
    if (/回收站/.test(result.message))
      return 'trash'
    if (/已删除|不存在/.test(result.message))
      return 'deleted'
    if (/权限|无权/.test(result.message))
      return 'denied'
    throw new Error('文件属性读取失败')
  }
  if (Number(info.availability_state) === 1)
    return 'trash'
  if (Number(info.availability_state) === 2)
    return 'deleted'
  if (Number(info.availability_state ?? 0) !== 0)
    return 'denied'
  if (info.file_category !== 1 || (info.file_id !== undefined && String(info.file_id) !== item.fid)
    || (info.pick_code && item.pickCode && info.pick_code !== item.pickCode)) {
    return 'unlinked'
  }
  const conflict = (value: object) => hasPersonalConflict(value, account.uid, item.fid, item.pickCode)
  if (conflict(info) || conflict(result))
    return 'denied'
  const pickCode = info.pick_code || item.pickCode
  restrictions.link({ ...item, pickCode })
  const parentId = folderId(info.parent_id ?? info.paths?.[info.paths.length - 1]?.file_id)
  const score = info.score !== undefined ? normalizeFileScore(info.score) : undefined
  return { pickCode, name: info.file_name, parentId, score }
}

/** 只给本次从最近播放直达的目录一次纠正机会。普通盘定位和手动输入的地址不补查。 */
const destinations = new WeakMap<RouteLocationNormalized, { item: Target, account: HistoryAccount }>()

export function rememberRecentFolder(route: RouteLocationNormalized, item: Target, account: HistoryAccount) {
  destinations.set(route, { item, account })
}

export async function locateMovedFile(router: Router, signal: AbortSignal) {
  const route = router.currentRoute.value
  const pending = destinations.get(route)
  if (!pending)
    return false
  destinations.delete(route)
  const { item, account } = pending
  const active = () => !signal.aborted && router.currentRoute.value === route && historyAccount.value === account
    && !account.signal.aborted && !historyPrivacy(account).hidden(item)
  if (!active())
    return false
  const file = await readRecentFile(item, account, AbortSignal.any([signal, account.signal]))
  if (!active() || typeof file === 'string' || !file.parentId || route.path === `/drive/${file.parentId}`)
    return false
  const path = `/drive/${file.parentId}`
  const remove = router.beforeResolve(to => to.path !== path || to.query.locate !== item.fid || active())
  try {
    return !await router.replace({ path, query: { locate: item.fid } })
  }
  finally {
    remove()
  }
}
