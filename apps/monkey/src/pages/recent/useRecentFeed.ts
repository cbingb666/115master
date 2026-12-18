import type { Ref } from 'vue'
import type { RecentItem } from './model'
import type { DriveEntry } from '@/app/driveHistory'
import type { HistoryAccount } from '@/pages/video/data/historyAccount'
import { Core } from '@115master/drive115'
import { useEventListener } from '@vueuse/core'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { clearHistoryAccount, historyAccount, historyProgress, verifyHistoryAccount } from '@/pages/video/data/historyAccount'
import { historyPrivacy } from '@/pages/video/data/historyPrivacy'
import { drive115 } from '@/utils/drive115Instance'
import { fetchRecentPage, historyError, mergeRecent, RecentError } from './model'

/** 同一账号的返回缓存和旧回包都只排除已删除的事件，保留同一文件的其他观看。 */
const removedRecords = new WeakMap<HistoryAccount, Set<string>>()

const messages = {
  hidden: '最近播放记录已隐藏',
  disabled: '最近播放记录已关闭',
  expired: '登录已失效，请重新登录',
  denied: '无权查看最近播放',
  limited: '访问过于频繁，请稍后重试',
  invalid: '暂时无法识别播放记录',
  unconfirmed: '暂时无法确认个人网盘的播放记录',
  network: '暂时无法读取最近播放',
  unknown: '暂时无法确认隐私设置',
  changed: '账号已切换，请重新读取最近播放',
}

function reason(cause: unknown): keyof typeof messages {
  if (cause instanceof RecentError)
    return cause.kind
  if (cause instanceof Core.Drive115Error) {
    if (cause.action === 'relogin')
      return 'expired'
    if (cause.code === Core.Drive115ErrorCode.RateLimited)
      return 'limited'
    if (cause.statusCode === 403)
      return 'denied'
  }
  return 'network'
}

export function useRecentFeed(entry: DriveEntry, size: Ref<number>, scan: Ref<boolean>) {
  const rows = shallowRef<RecentItem[]>([])
  const page = ref(1)
  const remaining = ref(0)
  const error = ref('')
  const moreError = ref('')
  const retryable = ref(true)
  const revision = ref(0)
  const phase = ref<'idle' | 'loading' | 'refreshing' | 'checking' | 'focus'>('idle')
  const checking = computed(() => phase.value === 'checking' || phase.value === 'focus')
  const notice = ref('')
  let request: AbortController | undefined
  let offset = 0
  let events: RecentItem[] = []
  const blocked = new Map<string, NonNullable<RecentItem['blocked']>>()
  const trashed = new Set<string>()
  let batches = new Set<string>()
  let retryPage = 1
  let retryMode: 'more' | 'refresh' = 'more'
  let timer: ReturnType<typeof setTimeout> | undefined

  function reset() {
    rows.value = []
    events = []
    blocked.clear()
    trashed.clear()
    revision.value++
    remaining.value = offset = 0
    batches.clear()
    notice.value = ''
    page.value = 1
    moreError.value = ''
  }

  function stop() {
    request?.abort()
    request = undefined
    phase.value = 'idle'
  }

  function fail(kind: keyof typeof messages, retain = false, delay = 0, stage: string = kind.toUpperCase()) {
    const message = kind === 'invalid' && stage.startsWith('FILE-')
      ? '暂时无法识别文件属性'
      : kind === 'invalid' && stage.startsWith('PROGRESS-') ? '暂时无法识别播放进度' : messages[kind]
    if (kind === 'expired')
      clearHistoryAccount()
    if (retain && (kind === 'network' || kind === 'limited' || (kind === 'invalid' && retryMode === 'more'))) {
      moreError.value = `${retryMode === 'more' ? '加载下一页' : '刷新'}失败，${message}`
    }
    else {
      reset()
      error.value = message
    }
    retryable.value = kind !== 'limited'
    if (kind === 'limited') {
      clearTimeout(timer)
      timer = setTimeout(() => {
        retryable.value = true
      }, delay || 30_000)
    }
  }

  function deny(kind: keyof typeof messages, delay?: number) {
    stop()
    fail(kind, false, delay)
  }

  function applyRestrictions(items: RecentItem[], includeTrash = false) {
    const privacy = historyAccount.value && historyPrivacy(historyAccount.value)
    const removed = historyAccount.value && removedRecords.get(historyAccount.value)
    const result: RecentItem[] = []
    for (const row of items) {
      const { eventId, fid, pickCode, watchedAt } = row
      if (privacy?.hidden(row) || removed?.has(eventId))
        continue
      const restriction = blocked.get(`event:${eventId}`) ?? (fid ? blocked.get(`file:${fid}`) : undefined) ?? (pickCode ? blocked.get(`code:${pickCode}`) : undefined)
        ?? (includeTrash && fid && trashed.has(fid) ? 'trash' : undefined)
      result.push(restriction ? { eventId, fid, pickCode, watchedAt, name: '视频文件', tags: [], blocked: restriction } : row)
    }
    return result
  }

  function removeRecords(account: HistoryAccount, ids: readonly string[]) {
    const removed = new Set([...(removedRecords.get(account) ?? []), ...ids])
    removedRecords.set(account, removed)
    const kept = events.filter(row => !removed.has(row.eventId))
    // 偏移量还包含隐藏、合并和其他类型的行，不能直接用展示数量重算。
    offset -= events.length - kept.length
    events = kept
    rows.value = rows.value.filter(row => !removed.has(row.eventId))
    batches.clear()
    if (remaining.value && rows.value.length < page.value * size.value && phase.value === 'idle')
      go(page.value)
    else
      page.value = Math.min(page.value, Math.max(1, Math.ceil(rows.value.length / size.value)))
  }

  function markTrashed(ids: Iterable<string>) {
    for (const id of ids)
      trashed.add(id)
    rows.value = applyRestrictions(rows.value, true)
  }

  function patchFiles(updates: ReadonlyMap<string, Partial<Pick<RecentItem, 'starred' | 'score' | 'tags'>>>) {
    if (!updates.size)
      return
    const apply = (list: RecentItem[]) => {
      let changed = false
      const next = list.map((row) => {
        if (row.blocked || !row.fid)
          return row
        const patch = updates.get(row.fid)
        if (!patch)
          return row
        changed = true
        return { ...row, ...patch }
      })
      return changed ? next : list
    }
    events = apply(events)
    rows.value = apply(rows.value)
  }

  function restrict(item: RecentItem, reason: NonNullable<RecentItem['blocked']>) {
    blocked.set(`event:${item.eventId}`, reason)
    if (item.fid)
      blocked.set(`file:${item.fid}`, reason)
    if (item.pickCode)
      blocked.set(`code:${item.pickCode}`, reason)
    events = applyRestrictions(events)
    rows.value = applyRestrictions(rows.value)
  }

  function updateExistingRowsInPlace(records: RecentItem[]) {
    const progress = historyProgress.value
    const identity = (item: RecentItem) => item.fid ? `file:${item.fid}` : item.pickCode ? `code:${item.pickCode}` : `event:${item.eventId}`
    const available = new Map(records.map(item => [identity(item), item]))
    const byCode = new Map<string, RecentItem | undefined>()
    for (const item of records) {
      if (item.pickCode)
        byCode.set(item.pickCode, byCode.has(item.pickCode) ? undefined : item)
    }
    const kept: RecentItem[] = []
    for (const row of rows.value) {
      const alias = row.pickCode ? byCode.get(row.pickCode) : undefined
      const next = available.get(identity(row)) ?? (row.fid && alias?.fid ? undefined : alias)
      if (!next || !available.delete(identity(next)))
        continue
      const current: RecentItem = { ...next, watchedAt: row.watchedAt }
      if (!current.blocked && current.score === undefined && row.score !== undefined)
        current.score = row.score
      if (!current.blocked && progress && progress.uid === historyAccount.value?.uid && progress.pickCode === current.pickCode
        && progress.watchedAt >= (next.watchedAt ?? row.watchedAt ?? 0)) {
        current.seconds = progress.seconds
        current.done = progress.done
      }
      kept.push(current)
    }
    return kept.length ? kept : records
  }

  async function read(target: number, mode: 'refresh' | 'more' | 'return' | 'focus') {
    const recheckAccess = mode === 'return' || mode === 'focus'
    if (!entry.active.value || (checking.value && !recheckAccess))
      return
    if (!retryable.value) {
      if (recheckAccess) {
        reset()
        error.value = messages.limited
      }
      return
    }
    request?.abort()
    const controller = new AbortController()
    request = controller
    const { signal } = controller
    const previous = historyAccount.value
    const recheckTrash = mode === 'refresh' || mode === 'return' ? [...trashed] : []
    if (mode === 'focus') {
      phase.value = 'focus'
    }
    else {
      phase.value = recheckAccess ? 'checking' : rows.value.length ? 'refreshing' : 'loading'
      error.value = moreError.value = notice.value = ''
    }
    let permitted = false
    try {
      const scope = await verifyHistoryAccount((delay) => {
        if (!signal.aborted)
          deny('limited', delay)
      })
      if (signal.aborted)
        return
      if (!scope || scope.signal.aborted || scope !== historyAccount.value)
        return fail('network', false, 0, 'AUTH-UID')
      if (previous && previous !== scope)
        return fail('changed', false, 0, 'AUTH-CHANGED')
      const active = AbortSignal.any([signal, scope.signal])
      const privacy = await drive115.user.getRecentPrivacy(active).catch((error: unknown) => {
        throw historyError(error, 'PRIVACY')
      })
      if (active.aborted)
        return
      if (privacy !== 'enabled')
        return fail(privacy, false, 0, `PRIVACY-${privacy.toUpperCase()}`)
      if (mode === 'focus')
        return
      permitted = true
      if (scope !== previous || !offset || (recheckAccess && scan.value && remaining.value))
        mode = 'refresh'
      let cursor = mode === 'more' ? offset : 0
      let deletedCount = 0
      let raw = cursor ? [...events] : []
      let records: RecentItem[] = []
      const seen = new Set(cursor ? batches : [])
      let left = 0
      let uncertain = false
      let recheck = offset
      do {
        const limit = mode === 'return' ? Math.max(1, recheck - cursor) : scan.value ? 200 : size.value
        const batch = await fetchRecentPage(cursor, Math.min(limit, 200), active, scope)
        if (active.aborted)
          return
        const removed = removedRecords.get(scope)
        if (removed) {
          deletedCount += raw.filter(item => removed.has(item.eventId)).length
          deletedCount += batch.items.filter(item => removed.has(item.eventId)).length
        }
        raw = applyRestrictions(raw)
        if (!cursor && mode === 'return')
          recheck = Math.max(offset, batch.total - remaining.value)
        const ids = batch.items.map(row => row.eventId).join(',')
        if (ids && seen.has(ids))
          throw new RecentError('invalid', undefined, 'PAGE-REPEAT')
        seen.add(ids)
        cursor += batch.rawCount
        left = batch.rawCount ? Math.max(0, batch.total - cursor) : 0
        raw.push(...applyRestrictions(batch.items))
        uncertain ||= Boolean(batch.unconfirmed)
        if (left && (mode === 'return' ? cursor < recheck : scan.value))
          continue
        records = mergeRecent([], raw)
        if (mode === 'return' || records.length >= target * size.value)
          break
      } while (left)
      if (!records.length && uncertain)
        throw new RecentError('unconfirmed', undefined, 'ROW-SCOPE')
      // 只解除重读前已有的标记。追加分页和先于删除完成发出的请求都不能重新启用文件。
      for (const id of recheckTrash)
        trashed.delete(id)
      const current = mode === 'return' ? updateExistingRowsInPlace(records) : records
      rows.value = trashed.size ? applyRestrictions(current, true) : current
      if (mode !== 'return')
        revision.value++
      events = raw
      remaining.value = left
      offset = cursor - deletedCount
      batches = seen
      page.value = Math.min(target, Math.max(1, Math.ceil(records.length / size.value)))
    }
    catch (cause) {
      if (signal.aborted)
        return
      retryPage = target
      retryMode = mode === 'more' ? 'more' : 'refresh'
      const kind = reason(cause)
      const stage = cause instanceof RecentError ? cause.stage : undefined
      const delay = cause instanceof RecentError
        ? (cause.retryAfter ?? 0) * 1000
        : cause instanceof Core.Drive115Error ? cause.retryAfterMs : undefined
      fail(kind, permitted && !recheckAccess && rows.value.length > 0, delay, stage)
    }
    finally {
      if (request === controller) {
        request = undefined
        phase.value = 'idle'
      }
    }
  }

  watch(() => historyAccount.value && historyPrivacy(historyAccount.value).version.value, () => {
    events = applyRestrictions(events)
    rows.value = applyRestrictions(rows.value)
  }, { flush: 'sync' })

  watch(historyAccount, (current, previous) => {
    if (previous) {
      stop()
      reset()
      error.value = current ? messages.changed : messages.expired
    }
  }, { flush: 'sync' })

  const refresh = () => read(page.value, 'refresh')
  const retry = () => moreError.value ? read(retryPage, retryMode) : refresh()
  watch(entry.active, (active) => {
    if (active)
      void read(page.value, rows.value.length ? 'return' : 'refresh')
    else
      stop()
  }, { immediate: true, flush: 'sync' })
  useEventListener(window, 'focus', () => {
    const loaded = (phase.value === 'idle' || phase.value === 'focus') && !error.value && historyAccount.value
    void read(page.value, loaded ? 'focus' : 'return')
  })
  onScopeDispose(() => {
    stop()
    clearTimeout(timer)
  })

  function go(target: number) {
    if (checking.value)
      return
    if (remaining.value && (scan.value || rows.value.length < target * size.value)) {
      retryPage = target
      void read(target, 'more')
    }
    else {
      if (phase.value === 'refreshing')
        stop()
      moreError.value = ''
      page.value = target
    }
  }

  return {
    rows,
    page,
    remaining,
    error,
    moreError,
    retryable,
    revision,
    notice,
    deny,
    restrict,
    patchFiles,
    markTrashed,
    removeRecords,
    go,
    refresh,
    retry,
    checking,
    restoring: computed(() => phase.value === 'checking'),
    loading: computed(() => phase.value === 'loading'),
    refreshing: computed(() => phase.value === 'refreshing'),
  }
}
