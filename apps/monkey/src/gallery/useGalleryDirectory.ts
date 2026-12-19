import type { Ref } from 'vue'
import type { DriveView } from './useDriveView'
import type { FileViewport } from '@/components/FileList/anchor'
import type { DriveStore } from '@/store/driveList'
import { useDocumentVisibility } from '@vueuse/core'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { getFilesItemId } from '@/utils/filesItem'

export function useGalleryDirectory(store: DriveStore, account: Ref<string>, view: Ref<DriveView>, blocked: () => boolean, strips = new Map<string, number>()) {
  const viewport = shallowRef<FileViewport>()
  const visibility = useDocumentVisibility()
  const active = computed(() => store.active && view.value === 'gallery' && !store.loading && !!store.items.length)
  const items = computed(() => store.items)
  const cid = computed(() => store.nav.cid)
  const selected = computed(() => store.selection.values)
  const dragging = shallowRef(false)
  const paused = computed(() => !active.value || visibility.value === 'hidden' || dragging.value || selected.value.length > 0 || blocked())
  const visible = computed(() => active.value && viewport.value
    ? items.value.slice(viewport.value.start, viewport.value.end)
    : [])
  const scrollTop = computed(() => viewport.value?.scrollTop ?? 0)
  const height = computed(() => viewport.value?.height ?? 0)
  const scrolling = computed(() => viewport.value?.scrolling ?? false)
  const revision = shallowRef(0)
  const version = computed(() => JSON.stringify([account.value, cid.value, revision.value]))

  /** 分页与排序仅改变窗口。只用已知文件的变动或完整快照的增删判定目录失效。 */
  const known = new Map<string, string>()
  let total: number | undefined
  watch([account, cid], () => {
    strips.clear()
    known.clear()
    total = undefined
    revision.value++
  }, { flush: 'sync' })
  watch(account, (_, previous) => {
    if (previous)
      store.selection.clear()
  }, { flush: 'sync' })
  watch([items, () => store.loading], ([files, loading]) => {
    if (loading || store.error || store.nav.area !== 'all' || store.query.tags)
      return
    const unfiltered = !store.query.type && !store.query.suffix && !store.query.star && !store.query.keyword && !store.query.date
    let changed = unfiltered && total !== undefined && total !== store.total
    if (unfiltered)
      total = store.total
    for (const item of files) {
      const id = getFilesItemId(item)
      const next = JSON.stringify([item.n, item.tu, item.s, item.pc])
      if (known.has(id) && known.get(id) !== next)
        changed = true
      known.set(id, next)
    }
    if (unfiltered && files.length === total && known.size > files.length) {
      const ids = new Set(files.map(getFilesItemId))
      for (const id of known.keys()) {
        if (!ids.has(id))
          known.delete(id)
      }
      changed = true
    }
    if (changed)
      revision.value++
  }, { immediate: true })

  const controller = shallowRef(new AbortController())
  watch([active, version], ([enabled]) => {
    controller.value.abort()
    if (!enabled)
      viewport.value = undefined
    if (enabled)
      controller.value = new AbortController()
  }, { immediate: true, flush: 'sync' })
  onScopeDispose(() => controller.value.abort())
  return {
    active,
    account,
    cid,
    version,
    items,
    visible,
    scrollTop,
    height,
    scrolling,
    selected,
    paused,
    dragging,
    strips,
    signal: computed(() => controller.value.signal),
    onViewport: (next: FileViewport) => viewport.value = next,
  }
}
