import type { AuditQueryResult, AuditRow, MatchStatus } from '@115master/media-library'
import { parseFileUid } from '@115master/file-index'
import { getMovieSourceMeta, isMovieSourceId } from '@115master/movie-source'
import { Button, Loading, SegmentedControl } from '@115master/ui'
import { computed, defineComponent, ref, shallowRef, watch } from 'vue'
import { I, Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'

type AuditFilterTab = 'all' | Extract<MatchStatus, 'matched' | 'unmatched' | 'failed'>

const AUDIT_TAB_OPTIONS: Array<{ value: AuditFilterTab, label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'matched', label: '已匹配' },
  { value: 'unmatched', label: '未匹配' },
  { value: 'failed', label: '失败' },
]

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
    const activeTab = ref<AuditFilterTab>('all')
    const result = shallowRef<AuditQueryResult>({
      rows: [],
      total: 0,
      counts: mediaLibrary.snapshot.counts,
    })
    const loading = ref(false)
    const retrying = ref(false)

    async function refresh() {
      loading.value = true
      try {
        result.value = await mediaLibrary.queryAudit({
          status: activeTab.value,
          offset: 0,
          limit: 200,
        })
      }
      finally {
        loading.value = false
      }
    }

    watch(
      [activeTab, () => mediaLibrary.recordRevision],
      () => {
        void refresh()
      },
      { immediate: true },
    )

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

    return () => (
      <div class="flex flex-col gap-3" data-media-library-audit="">
        <SegmentedControl
          data-ml-audit-tabs=""
          class="w-full"
          size="sm"
          aria-label="匹配状态筛选"
          options={AUDIT_TAB_OPTIONS}
          modelValue={activeTab.value}
          onUpdate:modelValue={value => activeTab.value = value}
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
                    const rowId = row.fileUid.includes('::') ? parseFileUid(row.fileUid).nativeId : row.fileUid
                    return (
                      <article key={row.fileUid} role="listitem" class="ml-log-row" data-ml-audit-row={rowId}>
                        <div class="ui-text-muted text-[13px] select-text">{row.fileName}</div>
                        <div class="flex items-center gap-1.5 text-sm">
                          <Icon name={I.SUBDIRECTORY} size="xs" class="ui-text-muted shrink-0" aria-hidden="true" />
                          <b class="font-semibold">{formatRecognitionLine(row)}</b>
                        </div>
                        <div class="flex items-center justify-between gap-2 text-xs">
                          <span class="ui-text-muted truncate">{formatLeftMeta(row)}</span>
                          <span class={['shrink-0', right.tone]}>{right.label}</span>
                        </div>
                      </article>
                    )
                  })}
                </div>
              )}
      </div>
    )
  },
})

export default MediaLibraryAuditView
