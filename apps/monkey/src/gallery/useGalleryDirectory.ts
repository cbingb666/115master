import type { InjectionKey, Ref } from 'vue'
import type { DriveView } from './useDriveView'
import type { FileViewport } from '@/components/FileList/anchor'
import type { DriveStore } from '@/store/driveList'
import { useDocumentVisibility } from '@vueuse/core'
import { computed, hasInjectionContext, inject, onScopeDispose, shallowRef, watch } from 'vue'
import { getFilesItemId, getFilesItemParent } from '@/utils/filesItem'

export interface GalleryList {
  active: boolean
  loading: boolean
  error?: unknown
  items: DriveStore['items']
  total: number
  nav: { cid: string, area: string }
  path?: ReadonlyArray<{ cid: string, name: string }>
  query: Partial<DriveStore['query']>
  selection?: Pick<DriveStore['selection'], 'values' | 'clear'>
  order?: DriveStore['order']
  asc?: DriveStore['asc']
  fc_mix?: DriveStore['fc_mix']
}

function location(store: GalleryList) {
  return JSON.stringify([store.nav.area, store.nav.cid, store.query.keyword])
}

export const galleryVersionsKey: InjectionKey<ReturnType<typeof createGalleryVersions>> = Symbol('galleryVersions')

/** 同一目录可有多个历史页。分页、排序和筛选共用一份文件版本记录。 */
export function createGalleryVersions() {
  const directories = new Map<string, { known: Map<string, string>, total?: number, revision: number }>()
  let serial = 0
  function update(store: GalleryList, account: string) {
    const key = JSON.stringify([account, location(store)])
    const directory = directories.get(key) ?? { known: new Map<string, string>(), revision: 0, total: undefined }
    const { known, total } = directory
    const { query, items } = store
    const unfiltered = store.nav.area === 'all' && !query.tags && !query.type && !query.suffix && !query.star && !query.keyword && !query.date
    let changed = unfiltered && total !== undefined && total !== store.total
    if (unfiltered)
      directory.total = store.total
    for (const item of items) {
      const id = getFilesItemId(item)
      const next = JSON.stringify([getFilesItemParent(item), item.n, item.sha, item.tu, item.s, item.pc])
      if (known.has(id) && known.get(id) !== next)
        changed = true
      known.set(id, next)
    }
    if (unfiltered && items.length === store.total && known.size > items.length) {
      const ids = new Set(items.map(getFilesItemId))
      for (const id of known.keys()) {
        if (!ids.has(id))
          known.delete(id)
      }
      changed = true
    }
    if (!directory.revision || changed)
      directory.revision = ++serial
    directories.delete(key)
    directories.set(key, directory)
    if (directories.size > 8)
      directories.delete(directories.keys().next().value!)
    return directory.revision
  }
  return { update, clear: () => directories.clear() }
}

export function useGalleryDirectory(store: GalleryList, account: Ref<string>, view: Ref<DriveView>, blocked: () => boolean, strips = new Map<string, number>()) {
  const viewport = shallowRef<FileViewport>()
  const visibility = useDocumentVisibility()
  const active = computed(() => store.active && view.value === 'gallery' && !store.loading && !!store.items.length)
  const items = computed(() => store.items)
  const cid = computed(() => location(store))
  const selected = computed(() => store.selection?.values ?? [])
  const dragging = shallowRef(false)
  const paused = computed(() => !active.value || visibility.value === 'hidden' || dragging.value || selected.value.length > 0 || blocked())
  const visible = computed(() => active.value && viewport.value
    ? items.value.slice(viewport.value.start, viewport.value.end)
    : [])
  const height = computed(() => viewport.value?.height ?? 0)
  const scrolling = computed(() => viewport.value?.scrolling ?? false)
  const ahead = computed(() => (viewport.value?.ahead ?? []).map(index => items.value[index]).filter(Boolean))
  const fast = computed(() => !!viewport.value?.fast)
  const revision = shallowRef(0)
  const version = computed(() => JSON.stringify([account.value, cid.value, revision.value]))

  const versions = (hasInjectionContext() ? inject(galleryVersionsKey, undefined) : undefined) ?? createGalleryVersions()
  watch([account, cid], () => strips.clear(), { flush: 'sync' })
  watch(account, (_, previous) => {
    if (previous)
      store.selection?.clear()
  }, { flush: 'sync' })
  watch([items, active, account, cid], () => {
    if (active.value && !store.error)
      revision.value = versions.update(store, account.value)
  }, { immediate: true, flush: 'sync' })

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
    height,
    scrolling,
    selected,
    paused,
    dragging,
    strips,
    signal: computed(() => controller.value.signal),
    ahead,
    fast,
    onViewport(next: FileViewport) {
      if (active.value)
        viewport.value = next
    },
  }
}
