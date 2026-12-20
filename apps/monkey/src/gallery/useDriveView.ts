import type { Ref } from 'vue'
import type { ViewType } from '@/components/FileViewType/FileViewType'
import type { DriveStore } from '@/store/driveList'
import { computed, shallowRef, watch } from 'vue'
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
  const viewType = useGalleryView(store, account, () => available.value ? store.nav.area === 'all' ? 'drive' : store.nav.area : undefined)
  return { viewType, ordinary, available }
}

export function useGalleryView(store: Pick<DriveStore, 'viewType' | 'active'>, account: Ref<string>, area: () => string | undefined) {
  const gallery = shallowRef(false)
  const key = computed(() => account.value && area() && `115Master_${area()}_gallery_${account.value}`)
  watch(key, (name) => {
    gallery.value = false
    try {
      gallery.value = !!name && localStorage.getItem(name) === '1'
    }
    catch {}
  }, { immediate: true, flush: 'sync' })

  return computed<DriveView>({
    get: () => area() && gallery.value ? 'gallery' : store.viewType === 'list' ? 'list' : 'card',
    set(value) {
      if (!store.active || (!area() && value === 'gallery'))
        return
      if (area()) {
        gallery.value = value === 'gallery'
        if (key.value) {
          try {
            if (gallery.value)
              localStorage.setItem(key.value, '1')
            else
              localStorage.removeItem(key.value)
          }
          catch {}
        }
      }
      if (value !== 'gallery')
        store.viewType = value
    },
  })
}
