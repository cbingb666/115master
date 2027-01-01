import type { Ref } from 'vue'
import { parseFileUid } from '@115master/file-index'
import { computed, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import MatchEditor from '@/components/MediaLibrary/MatchEditor'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { normalizeComparable, searchTerms } from '../model'

export function useFileSearch(query: Ref<string>) {
  const store = useMediaLibraryStore()
  const router = useRouter()
  const route = useRoute()
  const editing = ref<string>()
  const limit = ref(10)
  const error = ref(false)
  const loading = ref(false)
  const revision = ref(0)
  type FileRow = Awaited<ReturnType<typeof store.listUnmatchedFiles>>[number]
  const files = shallowRef<Array<FileRow & { comparable: string }>>([])
  const terms = computed(() => searchTerms(query.value))
  const matches = computed(() => terms.value.length
    ? files.value.filter(file => terms.value.every(term => file.comparable.includes(term)))
    : [])

  watch(query, () => {
    editing.value = undefined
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
      editing.value = undefined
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

  function render() {
    if (!terms.value.length)
      return null
    if (error.value)
      return <button type="button" class="lib-banner__btn" onClick={() => revision.value++}>文件名搜索失败，点击重试</button>
    if (!matches.value.length)
      return loading.value ? <p role="status">正在搜索已扫描文件…</p> : null
    return (
      <section class="bg-base-content/5 my-3 grid min-w-0 gap-2 rounded-xl p-4 text-sm" data-library-files="">
        <h3 class="font-semibold">{`已扫描文件 · ${matches.value.length}`}</h3>
        {matches.value.slice(0, limit.value).map(file => (
          <div key={file.fileUid} class="border-base-content/10 flex min-w-0 flex-wrap items-center gap-2 border-t pt-2" data-file-hit="">
            <span class="min-w-0 flex-1 wrap-anywhere">{file.fileName}</span>
            <span class="ui-text-muted text-xs">{file.ignored ? '已忽略' : file.status === 'pending' ? '等待匹配' : file.waiting ? '自动重试' : file.status === 'failed' ? '匹配失败' : '未匹配'}</span>
            {file.parentNativeId && (
              <button
                type="button"
                class="lib-banner__btn"
                onClick={() => router.push({
                  path: `/drive/${file.parentNativeId}`,
                  query: { locate: parseFileUid(file.fileUid).nativeId, from: 'library', return: route.fullPath },
                })}
              >
                定位
              </button>
            )}
            {file.status !== 'pending' && !file.waiting && (
              <button type="button" class="lib-banner__btn" onClick={() => editing.value = file.fileUid}>{file.ignored ? '恢复匹配' : '更正匹配'}</button>
            )}
            {editing.value === file.fileUid && (
              <MatchEditor
                fileUid={file.fileUid}
                fileName={file.fileName}
                title={file.title}
                year={file.year}
                ignored={file.ignored}
                onClose={() => editing.value = undefined}
                onSaved={() => {
                  editing.value = undefined
                  revision.value++
                }}
              />
            )}
          </div>
        ))}
        {matches.value.length > limit.value && <button type="button" class="lib-banner__btn" onClick={() => limit.value += 20}>显示更多文件</button>}
      </section>
    )
  }
  return { render, fileCount: computed(() => matches.value.length), hasResults: computed(() => Boolean(matches.value.length || loading.value || error.value)) }
}
