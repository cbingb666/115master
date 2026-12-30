import type { MediaRecordRow } from '@115master/media-library'
import { useReducedMotion } from '@115master/ui'
import { onClickOutside, useEventListener, useMediaQuery } from '@vueuse/core'
import { computed, defineComponent, inject, nextTick, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import LocationCapsule from '@/components/LocationCapsule/LocationCapsule'
import { mobileNavigationKey, SIDER_COLLAPSED_QUERY } from '@/components/Sider/mobileNavigation'
import { I, Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { focusOpenListbox, handleListboxMenuKeydown, handleListboxTriggerKeydown, restoreListboxTriggerSoon } from '../listboxKeyboard'
import { LIBRARY_SORT_OPTIONS, librarySortLabel } from '../model'
import { hasPreviousLibraryDetail, readLibraryRouteState, returnFromLibraryDetail, setLibraryRouteSort } from '../routeState'
import { libraryUi } from '../state'
import LibraryMore from './LibraryMore'
import LibrarySearch from './LibrarySearch'
import '../libraryFront.css'

export default defineComponent({
  name: 'LibraryToolbar',
  props: {
    record: Object as () => MediaRecordRow,
    pending: Boolean,
    featured: Boolean,
    hideSort: Boolean,
    scroll: HTMLElement,
    filters: HTMLElement,
    restoreTop: Number,
    mode: {
      type: String as () => 'home' | 'detail' | 'onboarding',
      default: 'home',
    },
    title: {
      type: String,
      default: '',
    },
  },
  setup(props, { slots }) {
    const router = useRouter()
    const route = useRoute()
    const mediaLibrary = useMediaLibraryStore()
    const homeSearch = ref(false)
    const tightHome = ref(false)
    const reducedMotion = useReducedMotion()
    const sortOpen = ref(false)
    const scrollTop = ref(0)
    const headerProgress = computed(() => Math.min(1, Math.max(0, (props.restoreTop ?? scrollTop.value) / (props.featured ? 56 : 120))))
    const navigation = inject(mobileNavigationKey, ref(false))
    const collapsed = useMediaQuery(SIDER_COLLAPSED_QUERY)

    function updateScrollTop() {
      scrollTop.value = props.scroll?.scrollTop ?? 0
      const y = props.restoreTop ?? scrollTop.value
      const threshold = props.featured ? 44 : 35
      tightHome.value = !reducedMotion.value && (y > threshold || (tightHome.value && y >= 14))
    }

    watch([() => props.scroll, () => props.restoreTop, () => props.featured, reducedMotion], updateScrollTop, { immediate: true })
    useEventListener(() => props.scroll, 'scroll', updateScrollTop, { passive: true })
    const sortWrapRef = ref<HTMLElement | null>(null)

    const enabled = computed(() => mediaLibrary.snapshot.enabled)
    const onboardingPreview = computed(() => enabled.value && libraryUi.onboardingPreview)
    const showSearch = computed(() => props.mode !== 'onboarding' && (enabled.value || props.pending))
    const expanded = computed(() => collapsed.value ? navigation.value : !libraryUi.sidebarCollapsed)
    const menuLabel = computed(() => collapsed.value ? '打开菜单' : expanded.value ? '收起侧栏' : '展开侧栏')

    function toggleSidebar() {
      if (collapsed.value)
        navigation.value = true
      else
        libraryUi.sidebarCollapsed = !libraryUi.sidebarCollapsed
    }

    const routeState = computed(() => readLibraryRouteState(route))
    const searching = computed(() => showSearch.value && (homeSearch.value || Boolean(routeState.value.query)))
    /** 把状态写在筛选栏本身，避免通过工具栏的兄弟选择器重新匹配整个海报列表。 */
    watch([() => props.filters, tightHome, searching], ([filters, tight, search]) => {
      filters?.toggleAttribute('data-compact', tight && !search)
    }, { immediate: true, flush: 'post' })
    const sortLabel = computed(() => librarySortLabel(routeState.value.sort))
    const showSort = computed(() => routeState.value.view !== 'cw' && routeState.value.view !== 'top')

    const detailReturn = ref(false)
    watch(router.currentRoute, (to, from) => {
      if (!to.query.panel || to.path !== from?.path)
        detailReturn.value = to.name === 'library-film' && hasPreviousLibraryDetail(router)
    }, { immediate: true })
    const backLabel = computed(() => detailReturn.value ? '返回上一部影片' : '返回影库')

    function goHome() {
      returnFromLibraryDetail(router, route.query.from)
    }

    function closeSort() {
      sortOpen.value = false
    }

    onClickOutside(sortWrapRef, closeSort)
    useEventListener(window, 'keydown', (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented)
        return
      closeSort()
    })

    function renderSort() {
      return (
        <div class="lib-flt lib-sortwrap" ref={sortWrapRef} data-listbox-root="">
          <button
            type="button"
            class={['lib-icon-btn lib-sortbtn', sortOpen.value && 'is-open']}
            data-action="lib-sort-menu"
            data-listbox-trigger=""
            data-menu="sort"
            aria-haspopup="listbox"
            aria-expanded={sortOpen.value}
            aria-label={`排序：${sortLabel.value}`}
            title={`排序：${sortLabel.value}`}
            onClick={(event) => {
              const opening = !sortOpen.value
              sortOpen.value = opening
              if (opening) {
                const root = (event.currentTarget as HTMLElement).closest<HTMLElement>('[data-listbox-root]')
                void nextTick(() => focusOpenListbox(root))
              }
            }}
            onKeydown={handleListboxTriggerKeydown}
          >
            <Icon name={I.SORT} size="md" aria-hidden="true" />
          </button>
          {sortOpen.value && (
            <div
              class="lib-flt-pop lib-flt-pop--right"
              role="listbox"
              aria-label="排序"
              data-listbox-menu=""
              onKeydown={handleListboxMenuKeydown}
            >
              {LIBRARY_SORT_OPTIONS.map(option => (
                <button
                  type="button"
                  key={option.value}
                  class={['lib-flt-opt', routeState.value.sort === option.value && 'is-on']}
                  role="option"
                  aria-selected={routeState.value.sort === option.value}
                  data-action="lib-sort"
                  data-val={option.value}
                  onClick={(event) => {
                    const trigger = (event.currentTarget as HTMLElement)
                      .closest<HTMLElement>('[data-listbox-root]')
                      ?.querySelector<HTMLElement>('[data-listbox-trigger]')
                    void setLibraryRouteSort(router, option.value)
                    sortOpen.value = false
                    restoreListboxTriggerSoon(trigger)
                  }}
                >
                  <Icon name={I.APPLY} size="xs" aria-hidden="true" />
                  <span class="lib-flt-opt__label">{option.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )
    }

    return () => (
      <header
        class="lib-toolbar lib-home-header"
        data-app-library-toolbar=""
        data-mode={props.mode}
        data-featured={props.featured ? '' : undefined}
        data-scrolled={tightHome.value ? (props.featured ? 'featured' : 'list') : undefined}
        data-searching={searching.value ? '' : undefined}
        style={{ '--lib-header-progress': headerProgress.value }}
      >
        <button
          type="button"
          class="lib-icon-btn"
          data-library-menu=""
          aria-label={menuLabel.value}
          title={menuLabel.value}
          aria-expanded={expanded.value}
          aria-haspopup={collapsed.value ? 'dialog' : undefined}
          onClick={toggleSidebar}
        >
          <Icon name={I.MENU} class="text-xl" aria-hidden="true" />
        </button>
        {props.mode === 'detail'
          ? (
              <div class="lib-pill">
                <button
                  type="button"
                  class="lib-pill__back"
                  data-action="back-home"
                  aria-label={backLabel.value}
                  title={backLabel.value}
                  onClick={goHome}
                >
                  <Icon name={collapsed.value ? I.CHEVRON_LEFT : I.MEDIA_LIBRARY} size="sm" class="lib-pill__icon" aria-hidden="true" />
                  <span>{detailReturn.value ? '上一部影片' : '影库'}</span>
                  <Icon name={I.CHEVRON_RIGHT} size="xs" class="lib-pill__chev" aria-hidden="true" />
                </button>
                <b class="lib-pill__title" title={props.title}>{props.title}</b>
              </div>
            )
          : props.mode === 'home' && slots.navigation && showSearch.value
            ? slots.navigation()
            : (
                <LocationCapsule>
                  <div class="flex min-h-8 min-w-0 items-center gap-2 pr-1.5 pl-2 pointer-coarse:pr-0">
                    <Icon name={I.MEDIA_LIBRARY} size="md" class="ui-text-muted shrink-0 max-[360px]:hidden" aria-hidden="true" />
                    <h1 class="truncate text-sm font-medium">影库</h1>
                  </div>
                </LocationCapsule>
              )}
        {props.mode === 'onboarding' && onboardingPreview.value && (
          <span class="lib-onb-preview-note" data-app-lib-preview-note="" role="status">
            <Icon name={I.TOAST_INFO} size="sm" aria-hidden="true" />
            <span>正在预览开启引导 · 不会改动影库状态</span>
          </span>
        )}
        <div class="lib-home-header__tools">
          {props.mode === 'home' && showSearch.value && !props.featured && !props.hideSort && showSort.value && renderSort()}
          {showSearch.value && (
            <LibrarySearch
              query={routeState.value.query}
              searching={searching.value}
              onSearch={value => homeSearch.value = value}
            />
          )}
          <LibraryMore record={props.record} onboarding={props.mode === 'onboarding'} />
        </div>
      </header>
    )
  },
})
