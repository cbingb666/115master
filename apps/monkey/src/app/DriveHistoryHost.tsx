import type { PropType } from 'vue'
import type { DriveEntry } from './driveHistory'
import type { DriveStore } from '@/store/driveList'
import { createFileUid, createSourceId } from '@115master/file-index'
import { computed, defineAsyncComponent, defineComponent, onScopeDispose, provide, shallowReactive, shallowRef, watch } from 'vue'
import { RouterView, useRouter } from 'vue-router'
import { useGallerySettings } from '@/gallery/preferences'
import {
  movieCategoryEnabledKey,
  movieCategoryOrdersKey,
  movieEnabledSourcesKey,
  movieSourceOrderKey,
  tmdbAccessKey,
} from '@/gallery/preferences/order'
import { provideGalleryPage } from '@/gallery/useGalleryRows'
import { useRootFileScroll } from '@/hooks/useRootFileScroll'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { useLibraryDataStore } from '@/pages/library/store'
import { createLibraryVisitHistory } from '@/pages/library/visitHistory'
import { historySessionSignal } from '@/pages/video/data/historyAccount'
import { createDriveSession, driveStoreKey } from '@/store/driveList'
import { useUserAqStore } from '@/store/userAq'
import { appLogger } from '@/utils/logger'
import { createDriveHistory, driveHistoryKey } from './driveHistory'
import DriveLayout from './DriveLayout'
import { driveMoveKey } from './driveMoves'
import { driveRatingKey, driveRatingSubscribeKey } from './driveRatings'
import { driveStarsKey } from './driveStars'
import { isSpaceRoute } from './routes'

const Drive = defineAsyncComponent(() => import('@/pages/drive/drive'))
const RecentPage = defineAsyncComponent(() => import('@/pages/recent/RecentPage'))

const Visit = defineComponent({
  name: 'DriveVisit',
  props: {
    entry: { type: Object as PropType<DriveEntry>, required: true },
    register: { type: Function as PropType<(id: number, store?: DriveStore) => void>, required: true },
    saveScroll: { type: Function as PropType<(entry: DriveEntry, scrollTop: number) => void>, required: true },
  },
  setup(props) {
    const containerRef = shallowRef<HTMLDivElement>()
    const route = props.entry.route.value
    const recent = route.name === 'drive' && route.params.area === 'recent'
    if (!recent) {
      const store = createDriveSession(props.entry, useRouter())
      provide(driveStoreKey, store)
      props.register(props.entry.id, store)
      onScopeDispose(() => props.register(props.entry.id))
      watch(props.entry.refresh, () => {
        void store.refresh()
      })
    }
    watch(() => props.entry.active.value, (active, wasActive) => {
      if (!wasActive || active)
        return
      const scrollTop = props.entry.restoreScrollTop
        ?? containerRef.value?.querySelector<HTMLElement>('[data-app-drive-scroll]')?.scrollTop
        ?? 0
      props.saveScroll(props.entry, scrollTop)
    }, { flush: 'sync' })
    /** 在滚动容器外跳过失活子树的渲染，保留其布局缓存与滚动位置。 */
    return () => (
      <div class="absolute inset-0" style={{ contentVisibility: props.entry.active.value ? 'visible' : 'hidden' }}>
        <div
          ref={containerRef}
          data-app-drive-entry={props.entry.id}
          data-app-drive-active={props.entry.active.value ? 'true' : 'false'}
          aria-hidden={!props.entry.active.value || undefined}
          inert={!props.entry.active.value}
          class={['absolute inset-0 overflow-hidden transition-none', props.entry.active.value ? 'pointer-events-auto visible opacity-100' : 'pointer-events-none invisible opacity-0']}
        >
          {recent ? <RecentPage entry={props.entry} /> : <Drive entry={props.entry} />}
        </div>
      </div>
    )
  },
})

/** 常驻页面宿主：按 LRU 上限与 Space 活跃状态裁剪历史子树，超出窗口的页面后退时按需重建并恢复滚动位置。 */
export default defineComponent({
  name: 'DriveHistoryHost',
  setup() {
    const router = useRouter()
    const history = createDriveHistory(router)
    const libraryHistory = createLibraryVisitHistory(router)
    provideGalleryPage()
    const settings = useGallerySettings()
    provide(movieSourceOrderKey, () => settings.order)
    provide(movieCategoryOrdersKey, () => settings.categoryOrders)
    provide(movieCategoryEnabledKey, () => settings.categoryEnabled)
    provide(movieEnabledSourcesKey, () => [...new Set(Object.values(settings.categoryEnabled).flat())])
    provide(tmdbAccessKey, () => settings.permission.preferences.sites.find(site => site.name === 'TMDB')?.configId)
    const user = useUserAqStore()
    watch(() => user.state?.data.uid, (_, previous) => {
      if (previous)
        discardAccountVisits()
    }, { flush: 'sync' })
    watch(historySessionSignal, discardAccountVisits, { flush: 'sync' })
    function discardAccountVisits() {
      history.discardAccountVisits()
      libraryHistory.discardAccountVisits()
    }
    const library = useMediaLibraryStore()
    watch(() => library.snapshot.uid, libraryHistory.discardAccountVisits, { flush: 'sync' })
    useRootFileScroll(() => history.current.value?.active.value === true)
    const stores = shallowReactive(new Map<number, DriveStore>())
    const fallback = createDriveSession(undefined, router)
    const current = computed(() => history.current.value ? stores.get(history.current.value.id) : undefined)
    const facade = new Proxy(fallback, {
      get: (_target, key) => Reflect.get(current.value ?? fallback, key),
    })
    provide(driveHistoryKey, history)
    provide(driveMoveKey, async (move) => {
      const results = await Promise.allSettled([...stores.values()].map(store => store.applyMove(move)))
      results.forEach((result) => {
        if (result.status === 'rejected')
          appLogger.warn('移动结果同步失败')
      })
    })
    const ratingListeners = new Set<(rating: Parameters<typeof fallback.applyRating>[0]) => void>()
    provide(driveRatingSubscribeKey, (listener) => {
      ratingListeners.add(listener)
      return () => ratingListeners.delete(listener)
    })
    provide(driveRatingKey, async (rating) => {
      ratingListeners.forEach(listener => listener(rating))
      const results = await Promise.allSettled([...stores.values()].map(store => store.applyRating(rating)))
      if (results.some(result => result.status === 'rejected'))
        appLogger.warn('文件评分同步失败')
    })
    provide(driveStarsKey, (change) => {
      const uid = library.snapshot.uid
      if (uid) {
        const source = createSourceId('115', uid)
        useLibraryDataStore().setVersionStars(change.ids.map(id => createFileUid(source, id)), change.starred)
      }
      void Promise.allSettled([...stores.values()].map(store => store.applyStars(change))).then((results) => {
        if (results.some(result => result.status === 'rejected'))
          appLogger.warn('文件收藏同步失败')
      })
    })
    provide(driveStoreKey, facade)
    const shell = computed(() => isSpaceRoute(router.currentRoute.value.name))
    function register(id: number, store?: DriveStore) {
      if (store)
        stores.set(id, store)
      else
        stores.delete(id)
    }
    return () => (
      <>
        {(shell.value || history.entries.value.length > 0) && (
          <div
            class={['transition-none', !shell.value ? 'pointer-events-none invisible fixed inset-0 opacity-0' : 'opacity-100']}
            style={{ contentVisibility: !shell.value ? 'hidden' : undefined }}
            inert={!shell.value}
            aria-hidden={!shell.value || undefined}
          >
            <DriveLayout>
              <div class="pointer-events-none fixed inset-0">
                {history.entries.value.map(entry => <Visit key={entry.id} entry={entry} register={register} saveScroll={history.saveScroll} />)}
              </div>
              {shell.value && router.currentRoute.value.name !== 'drive' && <RouterView />}
            </DriveLayout>
          </div>
        )}
        {!shell.value && <RouterView />}
      </>
    )
  },
})
