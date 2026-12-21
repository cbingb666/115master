import type { Ref } from 'vue'
import type { ViewType } from '@/components/FileViewType/FileViewType'
import type { DriveStore } from '@/store/driveList'
import { computed, watch } from 'vue'
import { VIEW_TYPE_OPTIONS } from '@/components/FileViewType'
import { I } from '@/icons'

export type DriveView = ViewType | 'gallery'

export const DRIVE_VIEWS = [
  ...VIEW_TYPE_OPTIONS,
  { value: 'gallery', label: '长廊', icon: I.FILE_VIDEO },
] as const

export function useDriveView(store: DriveStore, account: Ref<string>) {
  const ordinary = computed(() => store.nav.area === 'all' && !store.query.tags && !store.query.keyword)
  const available = computed(() => store.route.name === 'drive' && (ordinary.value || store.nav.area === 'star' || store.nav.area === 'search'))
  const viewType = useGalleryView(store, account, () => available.value)
  return { viewType, ordinary, available }
}

export function basicView(value: DriveView): ViewType {
  return value === 'list' ? 'list' : 'card'
}

export function useGalleryView(store: Pick<DriveStore, 'viewType' | 'active'>, account: Ref<string>, available: () => boolean, browser = false) {
  watch(() => store.active && available() && account.value, (uid) => {
    if (!uid)
      return
    const areas = browser ? ['file_browser'] : ['drive', 'star', 'search', 'recent']
    const keys = areas.map(area => `115Master_${area}_gallery_${uid}`)
    try {
      if (keys.some(key => localStorage.getItem(key) === '1')) {
        store.viewType = 'gallery'
        for (const key of keys)
          localStorage.removeItem(key)
      }
    }
    catch {}
  }, { immediate: true, flush: 'sync' })

  return computed<DriveView>({
    get: () => available() && store.viewType === 'gallery' ? 'gallery' : basicView(store.viewType),
    set(value) {
      if (store.active && (value !== 'gallery' || available()))
        store.viewType = value
    },
  })
}
