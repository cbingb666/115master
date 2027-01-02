import type { Ref } from 'vue'
import { parseFileUid } from '@115master/file-index'
import { computed, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useBrowsingPreferences } from '@/hooks/useBrowsingPreferences'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { useMatchPending } from '@/mediaLibrary/matchAvailability'
import { normalizeComparable, searchTerms } from '../model'

export function useFileSearch(query: Ref<string>) {
  const store = useMediaLibraryStore()
  const router = useRouter()
  const route = useRoute()
  const restoring = ref<string>()
  const restoreError = ref<string>()
  const limit = ref(10)
  const error = ref(false)
  const loading = ref(false)
  const revision = ref(0)
  type FileRow = Awaited<ReturnType<typeof store.listUnmatchedFiles>>[number]
  const files = shallowRef<Array<FileRow & { comparable: string }>>([])
  const browsing = useBrowsingPreferences()
  const isPending = useMatchPending(() => files.value, browsing.autoResumeMatching)
  const terms = computed(() => searchTerms(query.value))
  const matches = computed(() => terms.value.length
    ? files.value.filter(file => terms.value.every(term => file.comparable.includes(term)))
    : [])

  watch(query, () => {
    restoreError.value = undefined
    limit.value = 10
  })

  /** 编辑关键词时复用同一份文件名索引。扫描突发更新只合并刷新一次。 */
  watch([
    () => Boolean(terms.value.length && store.snapshot.enabled),
    () => store.snapshot.uid,
    () => store.recordRevision,
    () => store.snapshot.counts.unmatched + store.snapshot.counts.failed + store.snapshot.counts.pending,
    revision,
  ], ([active, uid, , count], previous, cleanup) => {
    if (!active || uid !== previous[1] || !count) {
      files.value = []
      restoreError.value = undefined
    }
    error.value = false
    loading.value = Boolean(active && count)
    if (!loading.value)
      return
    let stale = false
    const timer = setTimeout(async () => {
      try {
        const rows = await store.listUnmatchedFiles()
        if (!stale)
          files.value = rows.map(row => ({ ...row, comparable: normalizeComparable(row.fileName) }))
      }
      catch {
        if (!stale)
          error.value = true
      }
      finally {
        if (!stale)
          loading.value = false
      }
    }, previous[0] ? 180 : 0)
    cleanup(() => {
      stale = true
      clearTimeout(timer)
    })
  }, { immediate: true })

  async function restore(file: FileRow) {
    if (restoring.value)
      return
    restoring.value = file.fileUid
    restoreError.value = undefined
    try {
      await store.correctMatch(file.fileUid, 'restore')
      revision.value++
    }
    catch {
      restoreError.value = file.fileUid
    }
    finally {
      restoring.value = undefined
    }
  }

  function fileStatus(file: FileRow) {
    if (restoreError.value === file.fileUid)
      return '恢复失败，请重试'
    if (file.ignored)
      return '已忽略'
    if (file.status === 'pending')
      return '等待匹配'
    if (file.pendingRetry)
      return '已排队重试'
    if (isPending(file))
      return file.waitingForSource ? '等待来源' : '等待自动重试'
    return file.status === 'failed' ? '匹配失败' : '未匹配'
  }

  function render() {
    if (!terms.value.length)
      return null
    if (error.value)
      return <button type="button" class="ml-text-action ui-text-muted" onClick={() => revision.value++}>文件名搜索失败，点击重试</button>
    if (!matches.value.length)
      return loading.value ? <p role="status">正在搜索已扫描文件…</p> : null
    return (
      <section class="lib-file-hits" data-library-files="">
        {matches.value.slice(0, limit.value).map(file => (
          <div key={file.fileUid} class="lib-file-hit" data-file-hit="">
            <div class="min-w-0 flex-1">
              <p class="wrap-anywhere">{file.fileName}</p>
              <span class="ui-text-muted text-xs" role="status">
                {fileStatus(file)}
              </span>
            </div>
            {file.parentNativeId && (
              <button
                type="button"
                class="ml-text-action ui-text-muted"
                onClick={() => router.push({
                  path: `/drive/${file.parentNativeId}`,
                  query: { locate: parseFileUid(file.fileUid).nativeId, from: 'library', return: route.fullPath },
                })}
              >
                定位文件
              </button>
            )}
            {!isPending(file) && (
              <button
                type="button"
                class="ml-text-action"
                disabled={!!restoring.value}
                onClick={(event) => {
                  if (file.ignored) {
                    void restore(file)
                    return
                  }
                  store.matchEditor = {
                    trigger: event.currentTarget as HTMLElement,
                    fileUid: file.fileUid,
                    fileName: file.fileName,
                    title: file.title,
                    year: file.year,
                  }
                }}
              >
                {file.ignored ? '恢复匹配' : '更正匹配'}
              </button>
            )}
          </div>
        ))}
        {matches.value.length > limit.value && <button type="button" class="ml-text-action ui-text-muted" onClick={() => limit.value += 20}>显示更多文件</button>}
      </section>
    )
  }
  return { render, fileCount: computed(() => matches.value.length), hasResults: computed(() => Boolean(matches.value.length || loading.value || error.value)) }
}
