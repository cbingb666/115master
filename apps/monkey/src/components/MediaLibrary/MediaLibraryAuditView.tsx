import type { AuditQueryResult, AuditRow, LibraryCounts } from '@115master/media-library'
import { parseFileUid } from '@115master/file-index'
import { getMovieSourceMeta, isMovieSourceId } from '@115master/movie-source'
import { Button, Loading, SegmentedControl, useToast } from '@115master/ui'
import { computed, defineComponent, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { I, Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'

const AUDIT_REFRESH_THROTTLE_MS = 120

const AUDIT_TABS = [
  { value: 'all', label: '全部', counts: ['matched', 'unmatched', 'failed', 'pending'] },
  { value: 'matched', label: '已匹配', counts: ['matched'] },
  { value: 'unmatched', label: '未匹配', counts: ['unmatched'] },
  { value: 'failed', label: '失败', counts: ['failed'] },
] as const

type AuditTab = (typeof AUDIT_TABS)[number]
type AuditFilterTab = AuditTab['value']

const NUMERIC_ID_RE = /^\d+$/

type AuditLocateTarget
  = | { ok: true, parentId: string, fileId: string }
    | { ok: false, reason: string }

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

function resolveAuditLocateTarget(row: AuditRow): AuditLocateTarget {
  if (row.presence === 'missing')
    return { ok: false, reason: '文件已不存在，无法定位' }
  const parentId = typeof row.parentNativeId === 'string' ? row.parentNativeId.trim() : ''
  if (!parentId || !NUMERIC_ID_RE.test(parentId))
    return { ok: false, reason: '无法确认文件所在目录' }
  const fileId = resolveNativeFileId(row.fileUid)
  if (!fileId)
    return { ok: false, reason: '无法识别文件位置' }
  return { ok: true, parentId, fileId }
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
  if (id.category === 'unknown')
    return '未识别片名'
  if (id.category === 'jav_code')
    return `番号 · ${id.javCode || row.matchedTitle || '未识别片名'}`
  if (id.category === 'tv_episode') {
    const title = row.matchedTitle || id.title
    if (!title)
      return '未识别片名'
    const se = id.season !== undefined && id.episode !== undefined
      ? ` S${String(id.season).padStart(2, '0')}E${String(id.episode).padStart(2, '0')}`
      : id.episode !== undefined
        ? ` E${String(id.episode).padStart(2, '0')}`
        : ''
    return `剧集 · ${title}${se}`
  }
  if (id.category === 'anime') {
    const title = row.matchedTitle || id.title
    if (!title)
      return '未识别片名'
    const ep = id.episode !== undefined ? ` E${String(id.episode).padStart(2, '0')}` : ''
    return `动画 · ${title}${ep}`
  }
  const title = row.matchedTitle || id.title
  if (!title)
    return '未识别片名'
  const year = row.matchedYear ?? id.year
  return `电影 · ${title}${year ? ` (${year})` : ''}`
}

function formatSourceLabel(raw: string | undefined, fallback: string): string {
  const trimmed = raw?.trim()
  if (!trimmed)
    return fallback
  return isMovieSourceId(trimmed) ? getMovieSourceMeta(trimmed).name : trimmed
}

function formatLeftMeta(row: AuditRow): string {
  const duration = formatDuration(row.elapsedMs)
  if (row.status === 'matched') {
    const source = formatSourceLabel(row.matchedSource, '本地影库')
    return duration ? `${source} · ${duration}` : source
  }
  if (row.status === 'unmatched')
    return '无命中来源'
  if (row.status === 'failed') {
    const source = formatSourceLabel(row.matchedSource, '在线查询')
    return duration ? `${source} · ${duration}` : source
  }
  return '排队等待中'
}

function formatRightStatus(row: AuditRow): { label: string, tone: string } {
  if (row.status === 'matched')
    return { label: '已匹配', tone: 'ml-status-matched' }
  if (row.status === 'unmatched')
    return { label: '未匹配', tone: 'ui-text-muted' }
  if (row.status === 'failed') {
    const reason = row.failureReason?.trim()
    return { label: reason ? `失败 · ${reason}` : '失败', tone: 'ml-status-failed' }
  }
  return { label: '待处理', tone: 'ui-text-muted' }
}

function emptyTextForTab(tab: AuditFilterTab): string {
  if (tab === 'matched')
    return '暂无已匹配记录'
  if (tab === 'unmatched')
    return '暂无未匹配记录'
  if (tab === 'failed')
    return '暂无失败记录'
  return '暂无匹配记录'
}

export const MediaLibraryAuditView = defineComponent({
  name: 'MediaLibraryAuditView',
  setup() {
    const mediaLibrary = useMediaLibraryStore()
    const router = useRouter()
    const toast = useToast()
    const activeTab = ref<AuditFilterTab>('all')
    const result = shallowRef<AuditQueryResult>({
      rows: [],
      total: 0,
      counts: mediaLibrary.snapshot.counts,
    })
    const loading = ref(false)
    const retrying = ref(false)
    const locating = ref(false)
    let refreshSeq = 0
    let refreshRequested = false
    let refreshInFlight: Promise<void> | undefined
    let refreshTimer: ReturnType<typeof setTimeout> | undefined
    let unmounted = false

    function clearScheduledRefresh() {
      if (refreshTimer !== undefined) {
        clearTimeout(refreshTimer)
        refreshTimer = undefined
      }
    }

    async function runRefresh() {
      let keepRefreshing = !unmounted
      while (keepRefreshing) {
        refreshRequested = false
        clearScheduledRefresh()
        const seq = ++refreshSeq
        const tab = activeTab.value
        const uid = mediaLibrary.snapshot.uid
        loading.value = true
        try {
          const next = await mediaLibrary.queryAudit({
            status: tab,
            // 只列出仍在库中的绑定，与 counts 的状态字段口径一致
            presence: 'present',
            offset: 0,
            limit: 200,
          })
          /** 仅应用当前筛选/账号下的响应，旧筛选或旧账号的晚到结果不覆盖新状态 */
          if (!unmounted && seq === refreshSeq && activeTab.value === tab && mediaLibrary.snapshot.uid === uid)
            result.value = next
        }
        catch {
          // 查询失败保留上一份可见结果，等待下一次记录或筛选变化重试
        }
        finally {
          if (!unmounted && seq === refreshSeq)
            loading.value = false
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

    /** 连续刮削完成会密集推送 recordRevision：合并为节流刷新，避免每条记录全量查询与并发覆盖 */
    function scheduleRevisionRefresh() {
      if (refreshTimer !== undefined)
        return
      refreshTimer = setTimeout(() => {
        refreshTimer = undefined
        void refresh()
      }, AUDIT_REFRESH_THROTTLE_MS)
    }

    watch(activeTab, () => {
      // 切换筛选先清空旧行并补刷；在途旧请求的结果由 runRefresh 的筛选校验丢弃
      result.value = { ...result.value, rows: [], total: 0 }
      void refresh()
    }, { immediate: true })

    watch(() => mediaLibrary.snapshot.uid, () => {
      result.value = { rows: [], total: 0, counts: mediaLibrary.snapshot.counts }
      void refresh()
    })

    watch(() => mediaLibrary.recordRevision, () => {
      scheduleRevisionRefresh()
    })

    onBeforeUnmount(() => {
      unmounted = true
      refreshSeq += 1
      refreshRequested = false
      clearScheduledRefresh()
    })

    const canRetryFailed = computed(() =>
      activeTab.value === 'failed' && result.value.counts.failed > 0 && !retrying.value,
    )

    async function handleRetryFailed() {
      if (!canRetryFailed.value)
        return
      retrying.value = true
      try {
        await mediaLibrary.retryAllFailed()
        await refresh()
      }
      finally {
        retrying.value = false
      }
    }

    async function activateRow(target: AuditLocateTarget) {
      if (locating.value)
        return
      if (!target.ok) {
        toast.info(target.reason)
        return
      }
      locating.value = true
      mediaLibrary.closePanel()
      try {
        await router.push({ path: `/drive/${target.parentId}`, query: { locate: target.fileId } })
      }
      catch {
        toast.error('无法打开文件所在目录，请重试')
      }
      finally {
        locating.value = false
      }
    }

    function handleRowClick(target: AuditLocateTarget, event: MouseEvent) {
      if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
        return
      if (event.currentTarget instanceof HTMLElement && hasTextSelectionWithin(event.currentTarget))
        return
      void activateRow(target)
    }

    function handleRowKeydown(target: AuditLocateTarget, event: KeyboardEvent) {
      if (event.target !== event.currentTarget || event.repeat)
        return
      if (event.key !== 'Enter' && event.key !== ' ')
        return
      event.preventDefault()
      void activateRow(target)
    }

    return () => (
      <div class="flex flex-col gap-3" data-media-library-audit="">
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
              </span>
            ),
          }}
        />

        {activeTab.value === 'failed' && result.value.counts.failed > 0 && (
          <div class="flex items-center justify-end pt-1">
            <Button
              size="xs"
              variant="soft"
              color="primary"
              disabled={retrying.value}
              data-ml-retry-failed=""
              onClick={handleRetryFailed}
            >
              重试失败项
            </Button>
          </div>
        )}

        {loading.value && result.value.rows.length === 0
          ? (
              <div class="flex items-center justify-center py-10" role="status">
                <Loading size="sm" />
              </div>
            )
          : result.value.rows.length === 0
            ? (
                <p class="ui-text-muted py-12 text-center text-sm" data-ml-audit-empty="">
                  {emptyTextForTab(activeTab.value)}
                </p>
              )
            : (
                <div role="list" aria-label="匹配记录列表">
                  {result.value.rows.map((row) => {
                    const right = formatRightStatus(row)
                    const target = resolveAuditLocateTarget(row)
                    const rowId = resolveNativeFileId(row.fileUid) ?? row.fileUid
                    return (
                      <div key={row.fileUid} role="listitem" class="ml-log-row-item">
                        <div
                          role="button"
                          tabindex={0}
                          class="ml-log-row"
                          data-ml-audit-row={rowId}
                          data-ml-audit-locatable={target.ok ? 'true' : 'false'}
                          aria-disabled={target.ok ? undefined : 'true'}
                          title={target.ok ? undefined : target.reason}
                          onClick={(event: MouseEvent) => handleRowClick(target, event)}
                          onKeydown={(event: KeyboardEvent) => handleRowKeydown(target, event)}
                        >
                          <div class="ui-text-muted text-[13px] select-text">{row.fileName}</div>
                          <div class="flex items-center gap-1.5 text-sm">
                            <Icon name={I.SUBDIRECTORY} size="xs" class="ui-text-muted shrink-0" aria-hidden="true" />
                            <b class="font-semibold">{formatRecognitionLine(row)}</b>
                          </div>
                          <div class="flex items-center justify-between gap-2 text-xs">
                            <span class="ui-text-muted truncate">{formatLeftMeta(row)}</span>
                            <span class={['shrink-0', right.tone]}>{right.label}</span>
                          </div>
                          {!target.ok && (
                            <div class="ui-text-muted text-xs" data-ml-audit-locate-hint="">
                              {target.reason}
                            </div>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
      </div>
    )
  },
})

export default MediaLibraryAuditView
