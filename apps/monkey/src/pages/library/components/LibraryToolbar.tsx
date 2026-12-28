import { Header, HeaderEnd, HeaderStart, useReducedMotion } from '@115master/ui'
import { onClickOutside, useEventListener, useMediaQuery } from '@vueuse/core'
import { computed, defineComponent, inject, nextTick, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import LocationCapsule from '@/components/LocationCapsule/LocationCapsule'
import { usePreferencesDialog } from '@/components/Preferences/dialog'
import { mobileNavigationKey } from '@/components/Sider/mobileNavigation'
import { I, Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { focusOpenListbox, handleListboxMenuKeydown, handleListboxTriggerKeydown, restoreListboxTriggerSoon } from '../listboxKeyboard'
import { LIBRARY_SORT_OPTIONS, librarySortLabel } from '../model'
import { hasPreviousLibraryDetail, readLibraryRouteState, returnFromLibraryDetail, setLibraryRouteSearch, setLibraryRouteSort } from '../routeState'
import { libraryUi, toggleLibraryImmersive } from '../state'
import LibraryHomeHeader from './LibraryHomeHeader'

export default defineComponent({
  name: 'LibraryToolbar',
  props: {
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
    const openPreferences = usePreferencesDialog()
    const homeSearch = ref(false)
    const tightHome = ref(false)
    const reducedMotion = useReducedMotion()
    const sortOpen = ref(false)
    const scrollTop = ref(0)
    const scrolled = computed(() => (props.restoreTop ?? scrollTop.value) > 12)
    const headerProgress = computed(() => Math.min(1, Math.max(0, (props.restoreTop ?? scrollTop.value) / (props.featured ? 56 : 120))))
    const navigation = inject(mobileNavigationKey, undefined)
    const collapsed = useMediaQuery('(width < 56rem), ((pointer: coarse) and (height <= 30rem))')
    const detailMenu = ref(false)
    const detailMenuWrap = ref<HTMLElement>()
    const detailMenuTrigger = ref<HTMLButtonElement>()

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
    const scanning = computed(() => {
      const snapshot = mediaLibrary.snapshot
      return snapshot.enabled && (
        snapshot.syncing
        || snapshot.indexPhase === 'scanning_full'
        || snapshot.indexPhase === 'syncing_incremental'
        || mediaLibrary.displayState === 'building'
      )
    })
    const scanPercent = computed(() => {
      const snapshot = mediaLibrary.snapshot
      const percent = mediaLibrary.percent
      if (percent !== undefined)
        return percent
      const denominator = snapshot.progressTotal ?? snapshot.counts.presentFiles
      if (!snapshot.enabled || denominator <= 0)
        return undefined
      return Math.max(0, Math.min(99, Math.floor((snapshot.counts.processed / denominator) * 100)))
    })
    const pendingCount = computed(() => mediaLibrary.snapshot.counts.unmatched + mediaLibrary.snapshot.counts.failed)
    const scanStatus = computed(() => {
      if (scanning.value) {
        const percent = scanPercent.value
        return percent !== undefined ? `匹配中 ${percent}%` : '匹配中'
      }
      return pendingCount.value > 0 ? `${pendingCount.value} 个视频待处理` : ''
    })
    const scanLabel = computed(() => scanStatus.value ? `扫描管理 · ${scanStatus.value}` : '扫描管理')
    const scanTitle = computed(() => scanStatus.value
      ? `打开扫描与匹配面板 · ${scanStatus.value}`
      : '打开扫描与匹配面板')
    const routeState = computed(() => readLibraryRouteState(route))
    const searching = computed(() => homeSearch.value || Boolean(routeState.value.query))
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

    function openScanPanel(event?: MouseEvent) {
      const trigger = detailMenuTrigger.value ?? (event?.currentTarget instanceof HTMLElement ? event.currentTarget : undefined)
      closeDetailMenu()
      mediaLibrary.openPanel('home', trigger)
    }

    function closeSort() {
      sortOpen.value = false
    }

    function closeDetailMenu() {
      detailMenu.value = false
    }

    function dismissDetailMenu() {
      closeDetailMenu()
      detailMenuTrigger.value?.focus({ preventScroll: true })
    }

    watch([collapsed, () => libraryUi.immersive, () => route.path], closeDetailMenu)
    onClickOutside(detailMenuWrap, closeDetailMenu)
    onClickOutside(sortWrapRef, closeSort)
    useEventListener(window, 'keydown', (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented)
        return
      closeSort()
      if (detailMenu.value)
        dismissDetailMenu()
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

    function renderImmersive() {
      return (
        <button
          type="button"
          class={['lib-icon-btn lib-labeled-btn lib-immersive', libraryUi.immersive && 'is-on']}
          data-action="toggle-immersive"
          aria-label={libraryUi.immersive ? '退出沉浸模式' : '进入沉浸模式'}
          aria-pressed={libraryUi.immersive}
          title={libraryUi.immersive ? '退出沉浸模式：恢复侧栏' : '进入沉浸模式：隐藏侧栏，整屏逛影库'}
          onClick={toggleLibraryImmersive}
        >
          <Icon name={libraryUi.immersive ? I.LIBRARY_EXIT_IMMERSIVE : I.LIBRARY_IMMERSIVE} size="sm" aria-hidden="true" />
          <span>沉浸</span>
        </button>
      )
    }

    function renderScan() {
      return (
        <button
          type="button"
          class={[detailMenu.value ? 'lib-flt-opt' : 'lib-icon-btn', 'lib-labeled-btn', scanning.value && 'is-busy']}
          data-action="open-panel"
          aria-label={scanLabel.value}
          aria-expanded={mediaLibrary.panelOpen}
          aria-controls={mediaLibrary.panelOpen ? 'app-media-library-panel' : undefined}
          title={scanTitle.value}
          disabled={props.pending}
          onClick={(event: MouseEvent) => openScanPanel(event)}
        >
          <span>扫描管理</span>
          <span
            class={[
              'lib-tb-dot',
              scanning.value
                ? 'is-busy'
                : pendingCount.value > 0
                  ? 'is-warn'
                  : enabled.value ? 'is-ok' : 'is-off',
            ]}
            aria-hidden="true"
          />
        </button>
      )
    }

    function renderGear() {
      return (
        <button
          type="button"
          class="lib-icon-btn"
          data-action="open-prefs"
          aria-label="偏好设置"
          title="偏好设置"
          onClick={() => openPreferences(['library'])}
        >
          <Icon name={I.SETTINGS} size="md" aria-hidden="true" />
        </button>
      )
    }

    return () => props.mode === 'home' && slots.navigation && (enabled.value || props.pending)
      ? (
          <LibraryHomeHeader
            query={routeState.value.query}
            tight={tightHome.value}
            style={props.featured ? { '--lib-header-middle': `${77 + 18 * headerProgress.value}%` } : undefined}
            featured={props.featured}
            searching={searching.value}
            onSearch={value => homeSearch.value = value}
            v-slots={{
              navigation: slots.navigation,
              sort: !props.featured && !props.hideSort && showSort.value ? renderSort : undefined,
            }}
          />
        )
      : (
          <Header
            class="lib-toolbar"
            data-app-library-toolbar=""
            data-mode={props.mode}
            data-featured={props.featured ? '' : undefined}
            data-scrolled={scrolled.value ? '' : undefined}
            style={props.mode === 'detail'
              ? { '--lib-header-progress': headerProgress.value }
              : undefined}
            data-library-nav-gutter={collapsed.value && !libraryUi.immersive && !routeState.value.query && props.mode !== 'detail' ? '' : undefined}
          >
            <HeaderStart>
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
            </HeaderStart>
            {props.mode === 'home' && (enabled.value || props.pending) && (
              <label class="lib-search">
                <Icon name={I.SEARCH} size="sm" class="lib-search__icon" aria-hidden="true" />
                <input
                  id="libSearchInput"
                  type="search"
                  value={routeState.value.query}
                  placeholder="搜索影片、演员、文件名"
                  autocomplete="off"
                  spellcheck={false}
                  aria-label="搜索影库"
                  onInput={(event: Event) => void setLibraryRouteSearch(router, (event.target as HTMLInputElement).value)}
                />
                {routeState.value.query && (
                  <button
                    type="button"
                    class="lib-search__clear"
                    aria-label="清除搜索"
                    onClick={() => void setLibraryRouteSearch(router, '')}
                  >
                    <Icon name={I.CLOSE} size="xs" aria-hidden="true" />
                  </button>
                )}
              </label>
            )}
            {props.mode !== 'onboarding' && (
              <HeaderEnd class="lib-toolbar__end">
                <div class="lib-toolbar__actions">
                  {props.mode === 'home' && (enabled.value || props.pending) && !props.hideSort && showSort.value && renderSort()}
                  {props.mode === 'detail' && collapsed.value && navigation && !libraryUi.immersive
                    ? (
                        <>
                          {renderImmersive()}
                          <div
                            ref={detailMenuWrap}
                            class="lib-flt lib-detail-more"
                            onFocusout={(event) => {
                              if (event.relatedTarget instanceof Node && !detailMenuWrap.value?.contains(event.relatedTarget))
                                closeDetailMenu()
                            }}
                          >
                            <button ref={detailMenuTrigger} type="button" class="lib-icon-btn" aria-label="更多选项" aria-expanded={detailMenu.value} onClick={() => detailMenu.value = !detailMenu.value}>
                              <Icon name={I.MORE} size="md" aria-hidden="true" />
                            </button>
                            {detailMenu.value && (
                              <div class="lib-flt-pop lib-flt-pop--right">
                                <button
                                  type="button"
                                  class="lib-flt-opt"
                                  onClick={() => {
                                    dismissDetailMenu()
                                    navigation.value = true
                                  }}
                                >
                                  导航菜单
                                </button>
                                {(enabled.value || props.pending) && renderScan()}
                              </div>
                            )}
                          </div>
                        </>
                      )
                    : (
                        <>
                          {renderImmersive()}
                          {(enabled.value || props.pending) && renderScan()}
                          {libraryUi.immersive && renderGear()}
                        </>
                      )}
                </div>
              </HeaderEnd>
            )}
          </Header>
        )
  },
})
