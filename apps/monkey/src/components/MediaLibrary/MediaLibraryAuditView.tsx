import type { AuditQueryResult, AuditRow, LibraryCounts } from '@115master/media-library'
import type { MediaLibraryAuditTab } from './panelRoute'
import { parseFileUid } from '@115master/file-index'
import { issueCounts } from '@115master/media-library'
import { getMovieSourceMeta, isMovieSourceId } from '@115master/movie-source'
import { isUnresolvedShortcut } from '@115master/shared/shortcuts'
import { Button, Input, Pagination, SegmentedControl, Skeleton, useToast } from '@115master/ui'
import { computed, defineComponent, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { PAGINATION_LABELS, PAGINATION_PAGE_SIZE_OPTIONS } from '@/constants'
import { useGallerySettings } from '@/gallery/preferences'
import { useBrowsingPreferences } from '@/hooks/useBrowsingPreferences'
import { I, Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { useMatchPending } from '@/mediaLibrary/matchAvailability'
import LibraryEmptyState from './LibraryEmptyState'
import { useMediaLibraryAuditQueryState } from './panelRoute'

const AUDIT_REFRESH_THROTTLE_MS = 120
const AUDIT_SEARCH_DEBOUNCE_MS = 250

const AUDIT_TABS = [
  { value: 'all', label: '全部', counts: ['matched', 'unmatched', 'failed', 'pending'] },
  { value: 'matched', label: '已匹配', counts: ['matched'] },
  { value: 'unmatched', label: '未匹配', counts: ['unmatched'] },
  { value: 'failed', label: '失败', counts: ['failed'] },
] as const

type AuditTab = (typeof AUDIT_TABS)[number]
type AuditFilterTab = MediaLibraryAuditTab

function automatic(row: AuditRow) {
  return row.status === 'failed' && (row.pendingRetry || row.retryNotBeforeMs !== undefined)
}

const NUMERIC_ID_RE = /^\d+$/

type AuditRowAction
  = | { kind: 'correct', row: AuditRow }
    | { kind: 'detail', mediaKey: string }
    | { kind: 'locate', parentId: string, fileId: string }
    | { kind: 'none', reason: string }

function countForTab(tab: AuditTab, counts: LibraryCounts): number {
  return tab.counts.reduce((sum, key) => sum + counts[key], 0)
}

function resolveNativeFileId(fileUid: string): string | undefined {
  try {
    const nativeId = fileUid.includes('::') ? parseFileUid(fileUid).nativeId : fileUid
    return NUMERIC_ID_RE.test(nativeId) ? nativeId : undefined
  }
  catch {
    return undefined
  }
}

function resolveAuditRowAction(row: AuditRow): AuditRowAction {
  if (row.presence === 'missing')
    return { kind: 'none', reason: '文件已不存在，无法定位' }
  if (row.status === 'matched' && row.mediaKey)
    return { kind: 'detail', mediaKey: row.mediaKey }
  const parentId = typeof row.parentNativeId === 'string' ? row.parentNativeId.trim() : ''
  if (!parentId || !NUMERIC_ID_RE.test(parentId))
    return { kind: 'none', reason: '无法确认文件所在目录' }
  const fileId = resolveNativeFileId(row.fileUid)
  if (!fileId)
    return { kind: 'none', reason: '无法识别文件位置' }
  return { kind: 'locate', parentId, fileId }
}

function hasTextSelectionWithin(element: HTMLElement): boolean {
  if (typeof window === 'undefined' || typeof window.getSelection !== 'function')
    return false
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || !selection.toString().trim())
    return false
  const anchor = selection.anchorNode
  return Boolean(anchor && element.contains(anchor))
}

function formatDuration(elapsedMs: number | undefined): string {
  if (elapsedMs === undefined || !Number.isFinite(elapsedMs))
    return ''
  if (elapsedMs < 100)
    return '0.1 秒'
  return `${(elapsedMs / 1000).toFixed(1)} 秒`
}

function formatRecognitionLine(row: AuditRow): string {
  const id = row.parsedIdentity
  const title = row.matchedTitle || id.title || id.javCode
  if (!title)
    return '未识别片名'
  if (id.category === 'jav_code' && id.javCode && title !== id.javCode)
    return `${title} · ${id.javCode}`
  if (id.category === 'tv_episode') {
    const se = id.season !== undefined && id.episode !== undefined
      ? ` S${String(id.season).padStart(2, '0')}E${String(id.episode).padStart(2, '0')}`
      : id.episode !== undefined
        ? ` E${String(id.episode).padStart(2, '0')}`
        : ''
    return `${title}${se}`
  }
  if (id.category === 'anime') {
    const ep = id.episode !== undefined ? ` E${String(id.episode).padStart(2, '0')}` : ''
    return `${title}${ep}`
  }
  const year = row.matchedYear ?? id.year
  return year ? `${title} (${year})` : title
}

const categoryLabels = {
  movie: '电影',
  tv_episode: '剧集',
  anime: '动画',
  jav_code: '番号',
  unknown: '',
} as const

function formatRecordMeta(row: AuditRow): string {
  const category = categoryLabels[row.parsedIdentity.category]
  const duration = formatDuration(row.elapsedMs)
  if (row.status === 'matched') {
    const source = row.overrideMode === 'pinned_media' ? '手动匹配' : formatSourceLabel(row.matchedSource, '本地影库')
    return [category, source, duration].filter(Boolean).join(' · ')
  }
  if (row.status === 'failed') {
    const source = formatSourceLabel(row.matchedSource, '在线查询')
    return [category, source, duration].filter(Boolean).join(' · ')
  }
  return category
}

function formatSourceLabel(raw: string | undefined, fallback: string): string {
  const trimmed = raw?.trim()
  if (!trimmed)
    return fallback
  return isMovieSourceId(trimmed) ? getMovieSourceMeta(trimmed).name : trimmed
}

function formatRetryTime(timestampMs: number): string {
  const date = new Date(timestampMs)
  if (Number.isNaN(date.getTime()))
    return ''
  const now = new Date()
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  if (date.toDateString() === now.toDateString())
    return `${hh}:${mm}`
  return `${date.getMonth() + 1}月${date.getDate()}日 ${hh}:${mm}`
}

function formatRowStatus(row: AuditRow, pending: boolean): { label: string, tone: string, retryTime?: string } {
  if (row.overrideMode === 'ignored')
    return { label: '已忽略', tone: 'ui-text-muted' }
  if (row.status === 'matched')
    return { label: '已匹配', tone: 'ml-status-matched' }
  if (row.status === 'unmatched')
    return { label: row.failureReason === '无命中来源' ? '未找到' : '需要确认', tone: 'ui-text-muted' }
  if (row.status === 'failed') {
    if (row.pendingRetry)
      return { label: '已排队重试', tone: 'ml-status-warn' }
    if (pending && row.waitingForSource && row.retryNotBeforeMs !== undefined)
      return { label: '等待来源', tone: 'ml-status-warn', retryTime: formatRetryTime(row.retryNotBeforeMs) }
    if (pending && row.retryNotBeforeMs !== undefined)
      return { label: '等待自动重试', tone: 'ml-status-warn', retryTime: formatRetryTime(row.retryNotBeforeMs) }
    return { label: '失败', tone: 'ml-status-failed' }
  }
  return { label: '等待匹配', tone: 'ui-text-muted' }
}

function emptyTextForTab(tab: AuditFilterTab, keyword: string): string {
  if (keyword)
    return `没有找到匹配“${keyword}”的记录`
  if (tab === 'matched')
    return '暂无已匹配记录'
  if (tab === 'unmatched')
    return '暂无未匹配记录'
  if (tab === 'failed')
    return '暂无失败记录'
  return tab === 'issues' ? '暂无待处理记录' : '暂无匹配记录'
}

export const MediaLibraryAuditView = defineComponent({
  name: 'MediaLibraryAuditView',
  setup() {
    const mediaLibrary = useMediaLibraryStore()
    const gallery = useGallerySettings()
    const route = useRoute()
    const router = useRouter()
    const toast = useToast()
    const browsing = useBrowsingPreferences()
    const auditQueryState = useMediaLibraryAuditQueryState()
    const activeTab = auditQueryState.tab
    const auditRoot = ref<HTMLElement>()
    const searchInput = auditQueryState.searchInput
    const keyword = auditQueryState.keyword
    const searchPending = computed(() => searchInput.value.trim() !== keyword.value)
    const page = auditQueryState.page
    const pageSize = auditQueryState.pageSize
    const result = shallowRef<AuditQueryResult>({
      rows: [],
      total: 0,
      counts: mediaLibrary.snapshot.counts,
    })
    const isPending = useMatchPending(() => result.value.rows, browsing.autoResumeMatching)
    const loading = ref(false)
    /** 后台更新保留当前记录，禁用分页会使正在输入的页码失焦并清空。 */
    const loadingPage = computed(() => loading.value && result.value.rows.length === 0)
    const queryError = ref('')
    const issues = computed(() => activeTab.value === 'issues' || activeTab.value === 'manual' || activeTab.value === 'automatic')
    const groups = computed(() => {
      const rows = result.value.rows
      if (!issues.value)
        return [{ title: '', rows, count: rows.length }]
      const counts = issueCounts(result.value.counts)
      return [
        { title: '人工处理', rows: rows.filter(row => !automatic(row)), count: counts.manual },
        { title: browsing.autoResumeMatching.value ? '自动重试' : '等待与重试', rows: rows.filter(automatic), count: counts.automatic },
      ].filter(group => group.rows.length)
    })
    const restoring = ref<string>()
    async function restore(row: AuditRow) {
      if (restoring.value)
        return
      restoring.value = row.fileUid
      try {
        await mediaLibrary.correctMatch(row.fileUid, 'restore')
        await refresh()
      }
      catch {
        toast.error('恢复匹配失败，请稍后重试')
      }
      finally {
        restoring.value = undefined
      }
    }
    const retrying = ref(false)
    const locating = ref(false)
    const retryingRows = ref<string[]>([])
    let refreshSeq = 0
    let refreshRequested = false
    let refreshInFlight: Promise<void> | undefined
    let refreshTimer: ReturnType<typeof setTimeout> | undefined
    let searchTimer: ReturnType<typeof setTimeout> | undefined
    let searchComposing = false
    let unmounted = false

    function clearScheduledRefresh() {
      if (refreshTimer !== undefined) {
        clearTimeout(refreshTimer)
        refreshTimer = undefined
      }
    }

    function clearSearchTimer() {
      if (searchTimer !== undefined) {
        clearTimeout(searchTimer)
        searchTimer = undefined
      }
    }

    async function runRefresh() {
      let keepRefreshing = !unmounted
      while (keepRefreshing) {
        refreshRequested = false
        clearScheduledRefresh()
        const seq = ++refreshSeq
        const tab = activeTab.value
        const currentKeyword = keyword.value
        const currentPage = page.value
        const currentPageSize = pageSize.value
        const uid = mediaLibrary.snapshot.uid
        loading.value = true
        queryError.value = ''
        let next: AuditQueryResult | undefined
        try {
          next = await mediaLibrary.queryAudit({
            ...(tab === 'issues' || tab === 'manual' || tab === 'automatic' ? { queue: tab } : { status: tab }),
            presence: 'present',
            ...(currentKeyword ? { keyword: currentKeyword } : {}),
            offset: (currentPage - 1) * currentPageSize,
            limit: currentPageSize,
          })
        }
        catch (cause) {
          if (!unmounted && seq === refreshSeq) {
            queryError.value = cause instanceof Error && cause.message
              ? cause.message
              : '匹配记录加载失败，请重试'
          }
        }
        finally {
          if (!unmounted && seq === refreshSeq)
            loading.value = false
        }
        const stillCurrent = next !== undefined
          && !unmounted
          && seq === refreshSeq
          && activeTab.value === tab
          && keyword.value === currentKeyword
          && page.value === currentPage
          && pageSize.value === currentPageSize
          && mediaLibrary.snapshot.uid === uid
        if (stillCurrent && next !== undefined) {
          const lastPage = Math.max(1, Math.ceil(next.total / currentPageSize))
          if (currentPage > lastPage) {
            page.value = lastPage
            refreshRequested = true
          }
          else {
            result.value = next
          }
        }
        keepRefreshing = refreshRequested && !unmounted
      }
    }

    function refresh(): Promise<void> {
      if (unmounted)
        return Promise.resolve()
      refreshRequested = true
      if (!refreshInFlight) {
        const run = runRefresh().finally(() => {
          if (refreshInFlight === run)
            refreshInFlight = undefined
        })
        refreshInFlight = run
      }
      return refreshInFlight
    }

    function scheduleRevisionRefresh() {
      if (refreshTimer !== undefined)
        return
      refreshTimer = setTimeout(() => {
        refreshTimer = undefined
        void refresh()
      }, AUDIT_REFRESH_THROTTLE_MS)
    }

    function applyKeyword(raw: string) {
      const nextKeyword = raw.trim()
      if (nextKeyword === keyword.value)
        return
      keyword.value = nextKeyword
      page.value = 1
      result.value = { counts: result.value.counts, rows: [], total: 0 }
      void refresh()
    }

    function scheduleKeywordApply(raw: string) {
      clearSearchTimer()
      if (searchComposing || mediaLibrary.matchEditor)
        return
      searchTimer = setTimeout(() => {
        searchTimer = undefined
        applyKeyword(raw)
      }, AUDIT_SEARCH_DEBOUNCE_MS)
    }

    function handleSearchInput(raw: string) {
      searchInput.value = raw
      scheduleKeywordApply(raw)
    }

    function handleSearchCompositionStart() {
      searchComposing = true
      clearSearchTimer()
    }

    function handleSearchCompositionEnd(raw: string) {
      searchComposing = false
      searchInput.value = raw
      scheduleKeywordApply(raw)
    }

    function handleSearchKeydown(event: KeyboardEvent) {
      if (searchComposing || isUnresolvedShortcut(event)) {
        // 合成输入中的 Esc 留给输入法，不能冒泡到面板的返回快捷键。
        if (event.key === 'Escape')
          event.stopPropagation()
        return
      }
      if (event.key === 'Enter') {
        event.preventDefault()
        clearSearchTimer()
        applyKeyword(searchInput.value)
        return
      }
      if (event.key === 'Escape' && searchInput.value) {
        event.preventDefault()
        event.stopPropagation()
        clearSearch()
      }
    }

    function clearSearch() {
      clearSearchTimer()
      searchInput.value = ''
      applyKeyword('')
      auditRoot.value?.querySelector<HTMLInputElement>('[data-ml-audit-search]')?.focus({ preventScroll: true })
    }

    let seenRouteTabRevision = auditQueryState.routeTabRevision.value

    watch(activeTab, () => {
      if (auditQueryState.routeTabRevision.value !== seenRouteTabRevision) {
        seenRouteTabRevision = auditQueryState.routeTabRevision.value
        return
      }
      page.value = 1
      result.value = { counts: result.value.counts, rows: [], total: 0 }
      void refresh()
    })

    async function refreshPage() {
      /** 翻页时禁用控件会使焦点落回页面。只有用户未移到其他位置时才恢复。 */
      const trigger = auditRoot.value?.querySelector<HTMLElement>('nav button:focus, nav select:focus')
      result.value = { ...result.value, rows: [] }
      await refresh()
      await nextTick()
      if (trigger?.isConnected && trigger.matches(':enabled') && document.activeElement === document.body)
        trigger.focus({ preventScroll: true })
    }

    function handlePageChange(nextPage: number) {
      if (nextPage === page.value)
        return
      page.value = nextPage
      void refreshPage()
    }

    function handlePageSizeChange(rawSize: number) {
      const nextSize = Math.max(1, Math.floor(rawSize))
      if (nextSize === pageSize.value)
        return
      pageSize.value = nextSize
      page.value = 1
      void refreshPage()
    }

    watch(() => auditQueryState.routeRevision.value, () => {
      clearSearchTimer()
      result.value = { counts: result.value.counts, rows: [], total: 0 }
      void refresh()
    })

    watch(() => mediaLibrary.snapshot.uid, () => {
      clearSearchTimer()
      searchInput.value = ''
      keyword.value = ''
      page.value = 1
      result.value = { rows: [], total: 0, counts: mediaLibrary.snapshot.counts }
      void refresh()
    })

    watch(() => mediaLibrary.matchEditor, (target, previous) => {
      if (target) {
        clearSearchTimer()
        return
      }
      if (!previous)
        return
      const wasAuditTrigger = auditRoot.value?.contains(previous.trigger)
      void refresh().then(async () => {
        await nextTick()
        if (wasAuditTrigger && !previous.trigger.isConnected && document.activeElement === document.body)
          auditRoot.value?.querySelector<HTMLInputElement>('[data-ml-audit-search]')?.focus()
      })
      if (searchPending.value)
        scheduleKeywordApply(searchInput.value)
    })

    watch(() => mediaLibrary.recordRevision, () => {
      scheduleRevisionRefresh()
    })

    // 从匹配记录立即返回会取消防抖定时器，输入框的内容仍保留在面板中。
    if (searchPending.value)
      applyKeyword(searchInput.value)
    else
      void refresh()

    onBeforeUnmount(() => {
      unmounted = true
      refreshSeq += 1
      refreshRequested = false
      clearScheduledRefresh()
      clearSearchTimer()
    })

    const failedCount = computed(() =>
      keyword.value
        ? result.value.retryableFailed ?? result.value.total
        : result.value.counts.failed - issueCounts(result.value.counts).automatic,
    )
    const showRetryFailed = computed(() => activeTab.value === 'failed' && failedCount.value > 0)
    const canRetryFailed = computed(() =>
      showRetryFailed.value && !loadingPage.value && !queryError.value && !retrying.value && !searchPending.value,
    )
    const gcResultText = computed(() => {
      const gc = mediaLibrary.snapshot.lastGcResult
      if (!gc)
        return ''
      const parts: string[] = []
      if (gc.purgedBindings > 0)
        parts.push(`${gc.purgedBindings} 条失效记录`)
      if (gc.purgedOverrides > 0)
        parts.push(`${gc.purgedOverrides} 条纠错记录`)
      if (gc.purgedRecords > 0)
        parts.push(`${gc.purgedRecords} 条孤立影片`)
      return parts.length ? `上次清理已移除 ${parts.join('、')}` : ''
    })

    async function handleRetryFailed() {
      if (!canRetryFailed.value)
        return
      retrying.value = true
      try {
        let queued = 0
        const search = keyword.value
        if (search) {
          const matched = await mediaLibrary.queryAudit({
            status: 'failed',
            presence: 'present',
            keyword: search,
            offset: 0,
            limit: Math.max(1, result.value.total),
          })
          queued = await mediaLibrary.retryItems(matched.rows.filter(row => !row.pendingRetry && row.retryNotBeforeMs === undefined).map(row => row.fileUid))
        }
        else {
          queued = await mediaLibrary.retryAllFailed()
        }
        toast.info(queued > 0 ? `已重新加入匹配队列 ${queued} 项` : '没有可重试的失败项')
        await refresh()
      }
      catch {
        toast.error('重试失败，请稍后再试')
      }
      finally {
        retrying.value = false
      }
    }

    function openCorrection(row: AuditRow, trigger: HTMLElement) {
      mediaLibrary.matchEditor = {
        trigger,
        fileUid: row.fileUid,
        fileName: row.fileName,
        title: row.matchedTitle ?? row.parsedIdentity.title ?? row.parsedIdentity.javCode,
        year: row.matchedYear ?? row.parsedIdentity.year,
      }
    }

    async function activateRow(action: AuditRowAction, trigger: HTMLElement) {
      if (action.kind === 'correct') {
        openCorrection(action.row, trigger)
        return
      }
      if (locating.value)
        return
      if (action.kind === 'none') {
        toast.info(action.reason)
        return
      }
      locating.value = true
      try {
        const returnPath = route.fullPath
        if (action.kind === 'detail') {
          await router.push({
            name: 'library-film',
            params: { mediaKey: action.mediaKey },
            query: { from: returnPath },
          })
        }
        else {
          await router.push({
            path: `/drive/${action.parentId}`,
            query: { locate: action.fileId, from: 'library', return: returnPath },
          })
        }
      }
      catch {
        toast.error(action.kind === 'detail' ? '无法打开影片详情，请重试' : '无法打开文件所在目录，请重试')
      }
      finally {
        locating.value = false
      }
    }

    async function handleRetryRow(row: AuditRow, event: MouseEvent) {
      event.preventDefault()
      event.stopPropagation()
      if (retryingRows.value.includes(row.fileUid))
        return
      retryingRows.value = [...retryingRows.value, row.fileUid]
      try {
        const queued = await mediaLibrary.retryItems([row.fileUid])
        toast.info(queued > 0 ? '已重新加入匹配队列' : '没有可重试的失败项')
        await refresh()
      }
      catch {
        toast.error('重试失败，请稍后再试')
      }
      finally {
        retryingRows.value = retryingRows.value.filter(uid => uid !== row.fileUid)
      }
    }

    function handleRowClick(action: AuditRowAction, event: MouseEvent) {
      if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
        return
      if (event.currentTarget instanceof HTMLElement && hasTextSelectionWithin(event.currentTarget))
        return
      void activateRow(action, event.currentTarget as HTMLElement)
    }

    function handleRowKeydown(action: AuditRowAction, event: KeyboardEvent) {
      if (event.target !== event.currentTarget || event.repeat)
        return
      if (event.key !== 'Enter' && event.key !== ' ')
        return
      event.preventDefault()
      void activateRow(action, event.currentTarget as HTMLElement)
    }

    function revealFocusedRecord(event: FocusEvent) {
      const target = event.target
      if (!(target instanceof HTMLElement) || !target.matches(':focus-visible'))
        return
      /** Firefox 用 Tab 移动焦点时，可能只滚到容器边缘，未避开底部分页条。 */
      const pager = auditRoot.value?.querySelector('nav')
      if (pager && target.getBoundingClientRect().bottom > pager.getBoundingClientRect().top)
        target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }

    return () => (
      <div ref={auditRoot} class="flex flex-col gap-3" data-media-library-audit="">
        <div class="ml-audit-nav" aria-label="匹配记录视图">
          <button type="button" data-ml-queue="issues" aria-pressed={issues.value} onClick={() => activeTab.value = 'issues'}>
            待处理
            {' '}
            <span>{issueCounts(result.value.counts).total}</span>
          </button>
          <button type="button" data-ml-queue="all" aria-pressed={!issues.value} onClick={() => activeTab.value = 'all'}>
            全部记录
          </button>
        </div>
        <Input
          data-ml-audit-search=""
          class="w-full"
          size="sm"
          shape="pill"
          type="text"
          placeholder="搜索文件名、片名或来源"
          aria-label="搜索匹配记录"
          value={searchInput.value}
          onInput={(event: Event) => handleSearchInput((event.target as HTMLInputElement).value)}
          onCompositionstart={handleSearchCompositionStart}
          onCompositionend={(event: CompositionEvent) => handleSearchCompositionEnd((event.target as HTMLInputElement).value)}
          onKeydown={handleSearchKeydown}
          v-slots={{
            prefix: () => <Icon class="ui-text-muted text-base" name={I.SEARCH} aria-hidden="true" />,
            suffix: () => searchInput.value
              ? (
                  <Button
                    variant="ghost"
                    size="xs"
                    shape="circle"
                    aria-label="清空搜索"
                    title="清空搜索"
                    data-ml-audit-search-clear=""
                    onClick={clearSearch}
                  >
                    <Icon class="ui-text-muted text-sm" name={I.CLOSE} aria-hidden="true" />
                  </Button>
                )
              : null,
          }}
        />
        {!issues.value && (
          <SegmentedControl<AuditFilterTab, AuditTab>
            data-ml-audit-tabs=""
            class="ml-audit-tabs w-full"
            size="sm"
            aria-label="匹配状态筛选"
            options={AUDIT_TABS}
            modelValue={activeTab.value}
            onUpdate:modelValue={value => activeTab.value = value}
            v-slots={{
              option: ({ option }) => (
                <span class="ml-audit-tab">
                  <span class="ml-audit-tab__label">{option.label}</span>
                  <span class="ml-audit-tab__count" data-ml-audit-count={option.value}>
                    {countForTab(option, result.value.counts)}
                  </span>
                  {option.value === 'failed' && result.value.counts.retrying > 0 && (
                    <span
                      class="ml-audit-tab__retrying"
                      data-ml-audit-retry-count=""
                      title={`其中 ${result.value.counts.retrying} 项等待自动重试`}
                    >
                      {`· ${result.value.counts.retrying} 重试中`}
                    </span>
                  )}
                </span>
              ),
            }}
          />
        )}

        {gcResultText.value && (
          <p class="ui-text-muted text-xs" data-ml-audit-gc="">
            {gcResultText.value}
          </p>
        )}

        {!queryError.value && result.value.total > 0 && (result.value.total <= pageSize.value || showRetryFailed.value) && (
          <div class="ml-audit-actions">
            {result.value.total <= pageSize.value && <span class="ui-text-muted text-xs" data-ml-audit-summary="">{`共 ${result.value.total} 条`}</span>}
            {showRetryFailed.value && (
              <Button
                size="sm"
                variant="soft"
                color="primary"
                class="ml-auto"
                disabled={!canRetryFailed.value}
                loading={retrying.value}
                data-ml-retry-failed=""
                onClick={handleRetryFailed}
              >
                {`重试失败项（${failedCount.value} 项）`}
              </Button>
            )}
          </div>
        )}

        {queryError.value
          ? (
              <div class="flex flex-col items-center gap-2 py-10 text-center" role="alert" data-ml-audit-error="">
                <p class="ui-text-muted text-sm break-words">{queryError.value}</p>
                <Button size="xs" variant="soft" data-ml-audit-retry-query="" onClick={() => void refresh()}>
                  重试
                </Button>
              </div>
            )
          : loadingPage.value
            ? (
                <div role="status" aria-label="正在加载匹配记录">
                  {[0, 1, 2].map(key => (
                    <div class="ml-log-row-item" key={key} inert>
                      <div class="ml-log-row">
                        <Skeleton class="my-1 h-3 w-3/4" />
                        <Skeleton class="my-1 h-3 w-1/2" />
                        <div class="flex justify-between">
                          <Skeleton class="my-0.5 h-3 w-20" />
                          <Skeleton class="my-0.5 h-3 w-12" />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )
            : result.value.rows.length === 0
              ? (
                  <LibraryEmptyState inline icon={keyword.value ? I.SEARCH : I.MEDIA_LIBRARY} title={emptyTextForTab(activeTab.value, keyword.value)} data-ml-audit-empty="">
                    {keyword.value && <button type="button" class="lib-list-empty__action" onClick={clearSearch}>清空搜索</button>}
                  </LibraryEmptyState>
                )
              : (
                  <div class="ml-audit-list" role="list" aria-label="匹配记录列表" onFocusin={revealFocusedRecord}>
                    {groups.value.map(group => (
                      <div key={group.title} role="presentation">
                        {group.title && (
                          <h3 class="ml-audit-group">
                            {group.title}
                            {!keyword.value && <span data-ml-audit-retry-count={group.title === '自动重试' ? '' : undefined}>{group.count}</span>}
                          </h3>
                        )}
                        {group.rows.map((row) => {
                          const pending = isPending(row)
                          const status = formatRowStatus(row, pending)
                          const action: AuditRowAction = activeTab.value === 'manual' && row.presence === 'present' && !pending
                            ? { kind: 'correct', row }
                            : resolveAuditRowAction(row)
                          const actionLabel = action.kind === 'correct' ? '选择影片' : action.kind === 'detail' ? '打开影片详情' : '定位文件'
                          const rowId = resolveNativeFileId(row.fileUid) ?? row.fileUid
                          const recordMeta = formatRecordMeta(row)
                          const canCorrect = row.presence === 'present' && !pending
                          const exhausted = row.waitingForSource && (row.sourceWaitAttempts ?? 0) > browsing.matchRetryLimit.value
                          const manual = row.waitingForSource && !browsing.autoResumeMatching.value
                          const canMatchNumbered = row.status === 'unmatched' && row.parsedIdentity.category === 'jav_code'
                            && row.overrideMode !== 'ignored' && gallery.categorySources.jav_code.enabled.includes('LibreDMM')
                          const canRetry = canCorrect && (row.status === 'failed' || canMatchNumbered)
                          const failureReason = row.status === 'failed' ? row.failureReason?.trim() || '来源未提供具体原因' : ''
                          const unmatchedReason = row.status === 'unmatched' && row.overrideMode !== 'ignored' ? row.failureReason?.trim() : undefined
                          return (
                            <div key={row.fileUid} role="listitem" class="ml-log-row-item">
                              <div
                                role="button"
                                tabindex={0}
                                class="ml-log-row"
                                data-ml-audit-row={rowId}
                                data-ml-audit-action={action.kind}
                                data-ml-audit-locatable={action.kind === 'none' ? 'false' : 'true'}
                                aria-disabled={action.kind === 'none' ? 'true' : undefined}
                                title={action.kind === 'none' ? action.reason : actionLabel}
                                onClick={(event: MouseEvent) => handleRowClick(action, event)}
                                onKeydown={(event: KeyboardEvent) => handleRowKeydown(action, event)}
                              >
                                <div class="ml-log-heading">
                                  <b class="min-w-0 font-semibold">{formatRecognitionLine(row)}</b>
                                  <span
                                    class={['ml-log-status', status.tone]}
                                    title={failureReason ? `失败原因：${failureReason}` : undefined}
                                  >
                                    {status.label}
                                  </span>
                                </div>
                                <div class="ui-text-muted flex min-w-0 items-baseline gap-1.5 text-xs">
                                  <span class="shrink-0">文件</span>
                                  <span class="min-w-0 select-text">{row.fileName}</span>
                                </div>
                                {manual && canCorrect && <p class="ui-text-muted text-xs">现在可以手动重试或更正匹配。</p>}
                                {status.retryTime && row.presence === 'present' && (
                                  <p class="ml-status-warn text-xs">
                                    {manual || exhausted
                                      ? `${exhausted ? '已达续配上限' : '自动续配已关闭'}，${status.retryTime} 后可手动重试或更正匹配`
                                      : `预计 ${status.retryTime} 自动重试${action.kind === 'locate' ? '，等待期间可定位文件' : ''}`}
                                  </p>
                                )}
                                {unmatchedReason && (
                                  <p class="ui-text-muted text-xs">{unmatchedReason === '未识别出影片名称或番号' ? '可在「更正匹配」中输入片名或番号。' : unmatchedReason === '无命中来源' ? '已启用的来源都没有找到候选影片。' : unmatchedReason}</p>
                                )}
                                {failureReason && (
                                  <p class={['text-xs', automatic(row) ? 'ui-text-muted' : 'ml-status-failed']}>
                                    {`失败原因：${failureReason}`}
                                  </p>
                                )}
                                <div class="ml-log-meta">
                                  {recordMeta && <span class="ui-text-muted">{recordMeta}</span>}
                                  {action.kind === 'none'
                                    ? <span class="ui-text-muted" data-ml-audit-locate-hint="">{action.reason}</span>
                                    : (
                                        <span class="ml-log-action">
                                          {actionLabel}
                                          <Icon name={I.RIGHT} size="xs" aria-hidden="true" />
                                        </span>
                                      )}
                                </div>
                              </div>
                              {canCorrect && (
                                <div class="ml-log-actions">
                                  <Button
                                    size="sm"
                                    variant={canRetry || row.status === 'matched' ? 'ghost' : 'soft'}
                                    data-ml-correct={rowId}
                                    disabled={!!restoring.value}
                                    onClick={(event: MouseEvent) => {
                                      if (row.overrideMode === 'ignored') {
                                        void restore(row)
                                        return
                                      }
                                      openCorrection(row, event.currentTarget as HTMLElement)
                                    }}
                                  >
                                    {row.overrideMode === 'ignored' ? '恢复匹配' : '更正匹配'}
                                  </Button>
                                  {canRetry && (
                                    <Button
                                      size="sm"
                                      variant="soft"
                                      color="primary"
                                      data-ml-retry-row={rowId}
                                      disabled={retryingRows.value.includes(row.fileUid)}
                                      onClick={(event: MouseEvent) => void handleRetryRow(row, event)}
                                    >
                                      {canMatchNumbered ? '匹配此影片' : '重试匹配'}
                                    </Button>
                                  )}
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    ))}
                  </div>
                )}
        {!queryError.value && result.value.total > pageSize.value && (
          <nav
            class="border-base-content/10 bg-base-200/95 ui-z-elevated sticky bottom-0 -mx-6 flex flex-wrap items-center justify-between gap-2 border-t px-6 py-2 backdrop-blur"
            aria-label="匹配记录分页"
          >
            <span class="ui-text-muted text-xs" data-ml-audit-summary="">{`共 ${result.value.total} 条`}</span>
            <Pagination
              compact
              size="sm"
              currentPage={page.value}
              currentPageSize={pageSize.value}
              total={result.value.total}
              labels={PAGINATION_LABELS}
              pageSizeOptions={PAGINATION_PAGE_SIZE_OPTIONS}
              disabled={loadingPage.value}
              onCurrentPageChange={handlePageChange}
              onCurrentPageSizeChange={handlePageSizeChange}
            />
          </nav>
        )}
      </div>
    )
  },
})

export default MediaLibraryAuditView
