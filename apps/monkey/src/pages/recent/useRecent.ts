import type { Share } from '@115master/drive115'
import type { RouteLocationNormalized } from 'vue-router'
import type { RecentItem } from './model'
import type { RecentQuery } from './timeline'
import type { DriveEntry } from '@/app/driveHistory'
import type { DriveView } from '@/gallery/useDriveView'
import type { HistoryAccount } from '@/pages/video/data/historyAccount'
import type { PreviewPlayback } from '@/pages/video/data/videoPreviewHandoff'
import { Api, Core } from '@115master/drive115'
import { until, useEventListener, useStorage } from '@vueuse/core'
import { getActivePinia } from 'pinia'
import { computed, hasInjectionContext, inject, nextTick, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { driveRatingSubscribeKey } from '@/app/driveRatings'
import { useAppModal } from '@/app/modal'
import { useGalleryView } from '@/gallery/useDriveView'
import { useActivePreference } from '@/hooks/useActivePreference'
import { useDeleteAction } from '@/hooks/useDriveAction/useDeleteAction'
import { useFileAction } from '@/hooks/useDriveAction/useFileAction'
import { useTagAction } from '@/hooks/useDriveAction/useTagAction'
import { useDriveListMode } from '@/hooks/useDriveListMode'
import { useFilePageSize } from '@/hooks/useFilePageSize'
import { historyAccount, verifyHistoryAccount } from '@/pages/video/data/historyAccount'
import { historyPrivacy } from '@/pages/video/data/historyPrivacy'
import { openRecentVideo } from '@/pages/video/data/recentIntent'
import { useTagStore } from '@/store/tagList'
import { drive115 } from '@/utils/drive115Instance'
import { normalizeFileScore } from '@/utils/fileScore'
import { randomUUID } from '@/utils/randomUUID'
import { readRecentFile, rememberRecentFolder } from './folder'
import { canDeleteHistory, canDeleteRecent } from './model'
import { groupRecent, selectRecent } from './timeline'
import { useRecentFeed } from './useRecentFeed'

const unavailable = {
  trash: '文件在回收站，请先还原',
  deleted: '文件已删除',
  denied: '无权访问此文件',
  unlinked: '无法关联到原文件',
}

const searches = new WeakMap<RouteLocationNormalized, { account: typeof historyAccount.value, query: RecentQuery }>()

export function useRecent(entry: DriveEntry) {
  const router = useRouter()
  const modal = useAppModal()
  const { deleteConfirm, deleteVerified } = useDeleteAction()
  const fileAction = useFileAction()
  const subscribeRating = hasInjectionContext() ? inject(driveRatingSubscribeKey, undefined) : undefined
  const visit = searches.get(entry.route.value)
  const initial = visit && visit.account === historyAccount.value ? visit.query : undefined
  const mode = useActivePreference(useDriveListMode(), entry.active)
  const paginated = computed(() => mode.value === 'pagination')
  const size = useActivePreference<number>(useFilePageSize(), entry.active)
  const layout = useStorage<DriveView>('115Master_drive_view_type', 'card')
  const accountId = computed(() => historyAccount.value?.uid ?? '')
  const view = useGalleryView({
    get active() { return entry.active.value },
    get viewType() { return layout.value },
    set viewType(value) { layout.value = value },
  }, accountId, () => true)
  const status = ref<RecentQuery['status']>(initial?.status ?? 'all')
  const ascending = ref(initial?.ascending ?? false)
  const keyword = ref(initial?.keyword ?? '')
  const tags = ref([...(initial?.tags ?? [])])
  const starred = ref(initial?.starred ?? false)
  const action = shallowRef<AbortController>()
  const deleting = ref(false)
  const busy = computed(() => !!action.value || deleting.value)
  const filtered = computed(() => Boolean(keyword.value.trim() || starred.value || tags.value.length || status.value !== 'all'))
  const feed = useRecentFeed(entry, size, computed(() => filtered.value || ascending.value))
  let tagAccount: HistoryAccount | undefined
  const tagStore = getActivePinia() ? useTagStore() : undefined
  const tagAction = tagStore
    ? useTagAction({
        onApplied: (successful) => {
          if (!tagAccount || historyAccount.value !== tagAccount || tagAccount.signal.aborted)
            return
          feed.patchFiles(new Map(successful.map(change => [
            change.fileId,
            { tags: change.labelIds.filter(id => !tagStore.deletedIds.has(id)) },
          ])))
        },
      })
    : undefined
  if (subscribeRating) {
    onScopeDispose(subscribeRating(({ ids, score }) => {
      feed.patchFiles(new Map(ids.map(id => [id, { score }])))
    }))
  }
  const retained = shallowRef<Pick<RecentItem, 'eventId' | 'fid'>[]>()
  const matches = computed(() => {
    if (retained.value) {
      const current = new Map(feed.rows.value.map(item => [item.eventId, item]))
      const files = new Map(feed.rows.value.map(item => [item.fid, item]))
      return retained.value.map(({ eventId, fid }) => current.get(eventId) ?? (fid ? files.get(fid) : undefined))
        .filter(item => item !== undefined)
    }
    return selectRecent(feed.rows.value, {
      status: status.value,
      ascending: ascending.value,
      keyword: keyword.value,
      tags: tags.value,
      starred: starred.value,
    })
  })
  const total = computed(() => matches.value.length + (filtered.value ? 0 : feed.remaining.value))
  const page = computed({
    get: () => Math.min(feed.page.value, Math.max(1, Math.ceil(matches.value.length / size.value))),
    set: feed.go,
  })
  const groups = computed(() => paginated.value
    ? groupRecent(matches.value, page.value, size.value, new Date())
    : groupRecent(matches.value, 1, page.value * size.value, new Date()))
  const hasMore = computed(() => !paginated.value && page.value * size.value < total.value)
  function loadMore() {
    if (!entry.active.value || !hasMore.value || busy.value || feed.loading.value || feed.refreshing.value
      || feed.checking.value || feed.error.value || feed.moreError.value || !feed.retryable.value) {
      return
    }
    feed.go(page.value + 1)
  }
  const scroll = () => document.querySelector<HTMLElement>(`[data-app-drive-entry="${entry.id}"] [data-recent-scroll]`)
  const focus = shallowRef<Pick<RecentItem, 'eventId' | 'fid' | 'pickCode'> & { action?: string, top: number }>()
  const restoreItem = computed(() => {
    const saved = focus.value
    if (!saved)
      return
    return feed.rows.value.find(item => item.eventId === saved.eventId)
      ?? feed.rows.value.find(item => item.fid && item.fid === saved.fid && item.pickCode === saved.pickCode)
  })

  function remember(item: RecentItem, top: number, target?: HTMLElement) {
    const { eventId, fid, pickCode } = item
    focus.value = { eventId, fid, pickCode, top, action: target?.dataset.recentAction }
  }

  function abandonFocus() {
    focus.value = undefined
  }

  useEventListener(window, ['pointerdown', 'keydown', 'wheel', 'touchmove'], (event) => {
    if (!focus.value || !entry.active.value)
      return
    if (event.target instanceof Element && event.target.closest('[data-recent-resume]')
      && (event.type === 'pointerdown' || (event instanceof KeyboardEvent && ['Enter', ' '].includes(event.key)))) {
      return
    }
    abandonFocus()
  }, { capture: true, passive: true })

  function cancelAction() {
    action.value?.abort()
    action.value = undefined
  }

  let captureActionRoute: ((to: RouteLocationNormalized) => void) | undefined
  onScopeDispose(router.beforeEach(to => captureActionRoute?.(to)))

  function guardNavigation(signal: AbortSignal, matches: (to: RouteLocationNormalized) => boolean, onBind?: (to: RouteLocationNormalized) => void) {
    let destination: RouteLocationNormalized | undefined
    function bind(to: RouteLocationNormalized) {
      if (!destination && matches(to)) {
        destination = to
        onBind?.(to)
      }
    }
    captureActionRoute = bind
    const remove = router.beforeResolve(to => !signal.aborted || (destination ? to !== destination : !matches(to)))
    return () => {
      if (captureActionRoute === bind)
        captureActionRoute = undefined
      remove()
    }
  }

  const searchAccount = computed(() => entry.active.value && feed.retryable.value && !feed.error.value && !feed.loading.value
    ? historyAccount.value
    : undefined)
  const pendingSearch = shallowRef<string>()
  function revokeSearch() {
    pendingSearch.value = undefined
  }
  watch(searchAccount, revokeSearch, { flush: 'sync' })
  onScopeDispose(revokeSearch)

  async function search(query: RecentQuery) {
    const account = searchAccount.value
    if (!account || feed.checking.value)
      return false
    /** Vue Router 保留空数组键但不写入 URL，借此区分前置守卫期间的同址导航。 */
    const token = randomUUID()
    pendingSearch.value = token
    const remove = router.beforeResolve(async (to) => {
      if (!to.query[token])
        return
      delete to.query[token]
      if (to.path !== '/drive/recent' || to.query.search !== '1')
        return
      if (feed.checking.value)
        await until(() => pendingSearch.value !== token || !feed.checking.value).toBe(true)
      if (pendingSearch.value !== token || feed.checking.value)
        return false
      searches.set(to, { account, query })
    })
    try {
      return !await router.push({ path: '/drive/recent', query: { search: '1', [token]: [] } })
    }
    finally {
      if (pendingSearch.value === token)
        revokeSearch()
      remove()
    }
  }

  function clearFilters() {
    status.value = 'all'
    keyword.value = ''
    tags.value = []
    starred.value = false
  }

  const query = [mode, size, status, ascending, keyword, tags, starred] as const
  watch([...query, feed.revision], () => {
    retained.value = undefined
  }, { flush: 'sync' })
  watch([...query, view], abandonFocus, { flush: 'sync' })
  watch(query, () => {
    if (entry.active.value && !feed.checking.value) {
      feed.page.value = 1
      feed.go(1)
    }
  })
  watch(historyAccount, (_, previous) => {
    if (!previous)
      return
    focus.value = undefined
    searches.delete(entry.route.value)
    clearFilters()
    ascending.value = false
  }, { flush: 'sync' })
  watch(entry.active, (active) => {
    if (!active) {
      if (filtered.value)
        retained.value = matches.value.map(({ eventId, fid }) => ({ eventId, fid }))
      cancelAction()
    }
  }, { flush: 'sync' })
  watch([feed.error, feed.refreshing, feed.checking, feed.loading], cancelAction, { flush: 'sync' })
  onScopeDispose(cancelAction)
  watch(() => historyAccount.value && historyPrivacy(historyAccount.value).version.value, () => {
    if (focus.value && historyAccount.value && historyPrivacy(historyAccount.value).hidden(focus.value))
      abandonFocus()
  }, { flush: 'sync' })
  watch(feed.restoring, (checking) => {
    if (!checking || focus.value || !entry.active.value)
      return
    const container = scroll()
    if (!container?.scrollTop)
      return
    const target = document.activeElement instanceof HTMLElement && container.contains(document.activeElement) ? document.activeElement : undefined
    const rows = [...container.querySelectorAll<HTMLElement>('[data-recent-event]')]
    const row = target?.closest<HTMLElement>('[data-recent-event]') ?? rows.find(el => el.getBoundingClientRect().bottom > container.getBoundingClientRect().top)
    const item = feed.rows.value.find(item => item.eventId === row?.dataset.recentEvent)
    if (item)
      remember(item, container.scrollTop, target)
  }, { flush: 'sync' })
  watch([entry.active, feed.checking, feed.loading, feed.refreshing, feed.error], async () => {
    if (!entry.active.value || feed.checking.value || feed.loading.value || feed.refreshing.value || !focus.value)
      return
    const saved = focus.value
    await nextTick()
    if (focus.value !== saved || !entry.active.value || feed.checking.value || feed.loading.value || feed.refreshing.value)
      return
    const item = restoreItem.value
    const container = scroll()
    if ((!item || (container && container.scrollHeight - container.clientHeight < saved.top))
      && !feed.error.value && feed.moreError.value) {
      return
    }
    abandonFocus()
    if (!item || item.blocked || item.fid !== saved.fid || item.pickCode !== saved.pickCode)
      return
    const row = container?.querySelector<HTMLElement>(`[data-recent-event="${CSS.escape(item.eventId)}"]`)
    if (!row || !container)
      return
    container.scrollTop = saved.top
    if (saved.action && (document.activeElement === document.body || document.activeElement?.closest('[data-recent-resume]')))
      row.querySelector<HTMLElement>(`[data-recent-action="${CSS.escape(saved.action)}"]`)?.focus({ preventScroll: true })
  }, { flush: 'post' })

  function block(item: RecentItem, blocked: NonNullable<RecentItem['blocked']>) {
    feed.restrict(item, blocked)
    feed.notice.value = unavailable[blocked]
  }

  async function verifyAccess(account: HistoryAccount, signal: AbortSignal) {
    const verified = await verifyHistoryAccount((delay) => {
      if (!signal.aborted)
        feed.deny('limited', delay)
    })
    if (signal.aborted)
      return false
    if (verified !== account) {
      feed.deny('network')
      return false
    }
    try {
      const privacy = await drive115.user.getRecentPrivacy(signal)
      if (signal.aborted)
        return false
      if (privacy === 'enabled')
        return true
      feed.deny(privacy)
    }
    catch (cause) {
      if (!signal.aborted) {
        if (cause instanceof Core.Drive115Error && cause.code === Core.Drive115ErrorCode.RateLimited)
          feed.deny('limited', cause.retryAfterMs)
        else
          feed.deny('unknown')
      }
    }
    return false
  }

  async function remove(
    items: readonly RecentItem[],
    eligible: (item: RecentItem) => boolean,
    confirm: () => Promise<boolean>,
    submit: (account: HistoryAccount) => Promise<void>,
  ) {
    const account = historyAccount.value
    if (!account || busy.value || !items.length)
      return
    const snapshot = items.map(item => ({ item, fid: item.fid, name: item.name, eventId: item.eventId, pickCode: item.pickCode, blocked: item.blocked }))
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, account.signal])
    const restrictions = historyPrivacy(account)
    function current() {
      if (signal.aborted || historyAccount.value !== account || !entry.active.value || feed.checking.value
        || feed.loading.value || feed.refreshing.value || feed.error.value || !feed.retryable.value) {
        return false
      }
      const visible = new Set(groups.value.flatMap(group => group.items))
      return snapshot.every(({ item, fid, eventId, name, pickCode, blocked }) => visible.has(item) && eligible(item)
        && item.fid === fid && item.eventId === eventId && item.name === name && item.pickCode === pickCode
        && item.blocked === blocked && !restrictions.hidden(item))
    }
    if (!current())
      return
    action.value = controller
    deleting.value = true
    try {
      if (!await confirm() || !current())
        return
      feed.notice.value = ''
      if (await verifyAccess(account, signal) && current())
        await submit(account)
    }
    finally {
      deleting.value = false
      if (action.value === controller)
        action.value = undefined
    }
  }

  function canMutate(items: readonly RecentItem[]): items is readonly (RecentItem & { fid: string })[] {
    return !busy.value && !feed.checking.value && !feed.loading.value && !feed.refreshing.value
      && !feed.error.value && feed.retryable.value && items.length > 0 && items.every(canDeleteRecent)
  }

  async function starFiles(items: readonly RecentItem[]) {
    const account = historyAccount.value
    if (!account || !canMutate(items))
      return
    const ids = [...new Set(items.map(item => item.fid))]
    const starred = !items.some(item => item.starred)
    const star = starred ? Api.FileApi.Req.MarkStatus.Mark : Api.FileApi.Req.MarkStatus.Unmark
    try {
      const res = await drive115.file.starFiles({ file_id: ids, star })
      if (historyAccount.value !== account || account.signal.aborted)
        return
      if (res.state) {
        feed.patchFiles(new Map(ids.map(id => [id, { starred }])))
        return
      }
      await modal.alert({ title: '提示', content: res.message })
    }
    catch {
      if (historyAccount.value === account && !account.signal.aborted)
        feed.notice.value = starred ? '收藏失败，请重试' : '取消收藏失败，请重试'
    }
  }

  function rateFiles(items: readonly RecentItem[]) {
    const account = historyAccount.value
    if (!account || !canMutate(items))
      return
    const ids = [...new Set(items.map(item => item.fid))]
    const first = normalizeFileScore(items[0]?.score)
    const initialScore = items.every(item => normalizeFileScore(item.score) === first) ? first : undefined
    const label = ids.length === 1 ? items[0]!.name : `已选 ${ids.length} 项`
    return fileAction.rateFiles({ ids, label, initialScore }, (score) => {
      if (historyAccount.value === account && !account.signal.aborted)
        feed.patchFiles(new Map(ids.map(id => [id, { score }])))
    })
  }

  function tagFiles(items: readonly RecentItem[]) {
    const account = historyAccount.value
    if (!account || !tagAction || !canMutate(items))
      return
    tagAccount = account
    const unique = [...new Map(items.map(item => [item.fid, item])).values()]
    const snapshots = unique.map(item => ({
      fc: 1,
      fid: item.fid,
      n: item.name,
      fl: item.tags.map(id => ({ id, name: '', color: '', sort: '0', create_time: 0, update_time: 0 })),
    }) as Share.Entity.FilesItem)
    return tagAction.tagBatch(snapshots)
  }

  function removeFiles(items: readonly RecentItem[]) {
    if (!items.length || !items.every(canDeleteRecent))
      return
    const files = new Map(items.map(({ fid, name }) => [fid, { id: fid, name }]))
    const subject = files.size === 1 ? `网盘文件「${items[0]!.name}」` : `选中的 ${files.size} 个网盘文件`
    return remove(items, canDeleteRecent, () => deleteConfirm(`确定将${subject}移入回收站吗？`), async (account) => {
      // 最近播放可以跨目录，按全盘选择提交一次。切页后也要同步同账号的缓存。
      if (await deleteVerified('0', [...files.values()]) && historyAccount.value === account && !account.signal.aborted)
        feed.markTrashed(files.keys())
    })
  }

  function removeHistory(items: readonly RecentItem[]) {
    const eventIds = [...new Set(items.map(item => item.eventId))]
    const confirm = () => modal.confirm({
      title: '删除播放记录',
      content: eventIds.length === 1
        ? `确定删除「${items[0]!.name}」的播放记录吗？网盘文件会保留。`
        : `确定删除选中的 ${eventIds.length} 条播放记录吗？网盘文件会保留。`,
      confirmText: '删除播放记录',
      confirmColor: 'error',
    })
    return remove(items, canDeleteHistory, confirm, async (account) => {
      const result = await drive115.file.deleteVideoHistory(eventIds, account.signal).catch(() => undefined)
      if (historyAccount.value !== account || account.signal.aborted)
        return
      if (result?.state !== true || result.code !== 0 || (result.errno !== undefined && result.errno !== 0 && result.errno !== '0')) {
        feed.notice.value = '删除播放记录失败，请重试'
        return
      }
      feed.removeRecords(account, eventIds)
    })
  }

  function playableAccount(item: RecentItem) {
    const account = historyAccount.value
    if (!entry.active.value || !account || account.signal.aborted || busy.value || feed.checking.value
      || !feed.retryable.value || item.blocked || !feed.rows.value.includes(item) || historyPrivacy(account).hidden(item)) {
      return
    }
    return account
  }

  function videoHref(item: RecentItem) {
    if (item.pickCode && playableAccount(item))
      return router.resolve({ name: 'video', params: { pickCode: item.pickCode } }).href
  }

  async function open(item: RecentItem, mode: 'prompt' | 'continue' | 'replay' | 'folder', target?: HTMLElement, takePreview?: () => PreviewPlayback | undefined) {
    const account = playableAccount(item)
    if (!account)
      return
    const restrictions = historyPrivacy(account)
    const top = scroll()?.scrollTop ?? 0
    feed.notice.value = ''
    const controller = new AbortController()
    action.value = controller
    const signal = AbortSignal.any([controller.signal, account.signal])
    const stop = watch(restrictions.version, () => {
      if (restrictions.hidden(item))
        controller.abort()
    }, { flush: 'sync' })
    let removeGuard: (() => void) | undefined
    try {
      const needsLookup = mode === 'folder' || !item.pickCode
      if ((needsLookup && !await verifyAccess(account, signal)) || signal.aborted)
        return
      let code = item.pickCode
      const file = needsLookup && item.fid ? { fid: item.fid, pickCode: code, eventId: item.eventId } : undefined
      const direct = mode === 'folder' && item.parentId && file
      let parent = item.parentId
      if (file && !direct) {
        const info = await readRecentFile(file, account, signal)
        if (signal.aborted || !feed.rows.value.includes(item))
          return
        if (typeof info === 'string')
          return block(item, info)
        code = info.pickCode
        parent = info.parentId
        feed.rows.value = feed.rows.value.map(row => row === item
          ? { ...row, name: info.name || item.name, pickCode: code, parentId: parent, ...(info.score !== undefined && { score: info.score }) }
          : row)
      }
      if (mode === 'folder' && (!item.fid || !parent || !/^\d+$/.test(parent))) {
        feed.notice.value = '无法确认文件所在目录'
        return
      }
      removeGuard = guardNavigation(
        signal,
        to => mode === 'folder'
          ? to.path === `/drive/${parent}` && to.query.locate === item.fid
          : to.name === 'video' && to.params.pickCode === code,
        direct ? to => rememberRecentFolder(to, direct, account) : undefined,
      )
      remember({ ...item, pickCode: code }, top, target)
      if (mode === 'folder')
        await router.push({ path: `/drive/${parent}`, query: { locate: item.fid } })
      else if (code)
        await openRecentVideo(router, account.uid, code, mode, item.fid, item.eventId, takePreview)
      else
        feed.notice.value = '暂时无法获取播放信息'
    }
    catch (cause) {
      if (signal.aborted)
        return
      focus.value = undefined
      if (cause instanceof Core.Drive115Error && cause.statusCode === 403)
        return block(item, 'denied')
      feed.notice.value = '暂时无法打开文件，请重试'
    }
    finally {
      stop()
      removeGuard?.()
      if (action.value === controller)
        action.value = undefined
    }
  }

  return {
    ...feed,
    refresh() {
      abandonFocus()
      return feed.refresh()
    },
    groups,
    restoreItem,
    paginated,
    hasMore,
    loadMore,
    page,
    size,
    view,
    accountId,
    status,
    ascending,
    keyword,
    tags,
    starred,
    total,
    filtered,
    busy,
    deleting,
    clearFilters,
    search,
    searchVisit: !!initial,
    videoHref,
    open,
    starFiles,
    rateFiles,
    tagFiles,
    removeFiles,
    removeHistory,
  }
}
