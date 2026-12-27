import type { LibraryFilm } from './model'
import { FloatingDock, Loading, Pagination, Skeleton, StatusFeedback } from '@115master/ui'
import { onClickOutside, useEventListener, useResizeObserver } from '@vueuse/core'
import { computed, defineComponent, nextTick, onBeforeUnmount, onMounted, ref, watch, watchPostEffect } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAppModal } from '@/app/modalContext'
import { Main } from '@/components'
import LibraryEmptyState from '@/components/MediaLibrary/LibraryEmptyState'
import { PAGINATION_LABELS, PAGINATION_PAGE_SIZE_OPTIONS } from '@/constants'
import { useAppCompact } from '@/hooks/useAppCompact'
import { useDriveListMode } from '@/hooks/useDriveListMode'
import { useFilePageSize } from '@/hooks/useFilePageSize'
import { useNestedScroll } from '@/hooks/useNestedScroll'
import { useViewportVisibility } from '@/hooks/useViewportVisibility'
import { I, Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { useLibraryArtwork } from './artwork'
import FilmArtwork from './components/FilmArtwork'
import { FilmPosterCard } from './components/FilmCard'
import { openLibraryAdvancedFilters } from './components/LibraryAdvancedFilters'
import LibraryCategoryNav from './components/LibraryCategoryNav'
import LibraryHero from './components/LibraryHero'
import LibraryOnboarding from './components/LibraryOnboarding'
import LibraryRail from './components/LibraryRail'
import LibrarySortMenu from './components/LibrarySortMenu'
import LibraryToolbar from './components/LibraryToolbar'
import { useGridTaskOverlap } from './components/useGridTaskOverlap'
import { detailSeries } from './detailModel'
import { focusOpenListbox, handleListboxMenuKeydown, handleListboxTriggerKeydown, restoreListboxTriggerSoon } from './listboxKeyboard'
import {
  continueWatchingFilms,
  filterLibraryFilms,
  categoryOptions as getCategoryOptions,
  genreOptions as getGenreOptions,
  tagOptions as getTagOptions,
  hasActiveLibraryFilter,
  heroCandidates,
  highRatedFilms,
  sortLibraryFilms,
} from './model'
import { playLibraryFilm, playLibraryVersion } from './playback'
import { LIBRARY_PROFILE_FIELDS, profileValues } from './profileFilters'
import {
  clearLibraryRouteFilters,
  closeLibraryRouteViewAll,
  libraryFilmTarget,
  libraryGenreTarget,
  openLibraryRouteViewAll,
  readLibraryRouteState,
  returnFromLibraryProfile,
  setLibraryRouteFilter,
  setLibraryRouteSearch,
} from './routeState'
import { closeLibraryOnboardingPreview, libraryUi } from './state'
import { useLibraryDataStore } from './store'
import { useLibraryPosition } from './useLibraryPosition'
import { useLibraryTaskInsets } from './useLibraryTaskInsets'
import './libraryFront.css'
import './components/libraryResults.css'

type FilterMenu = 'genre' | 'tag'

const QUICK_GENRE_ORDER = ['科幻', '冒险', '剧情', '动作', '悬疑', '喜剧', '爱情', '奇幻', '犯罪', '惊悚', '音乐', '历史', '战争']

export const LIBRARY_RAIL_PREVIEW_LIMIT = 16

export function matchingPercent(snapshot: { counts: { processed: number, presentFiles: number }, progressTotal?: number }, fallback?: number): number | undefined {
  if (fallback !== undefined)
    return fallback
  const denominator = snapshot.progressTotal ?? snapshot.counts.presentFiles
  if (denominator <= 0)
    return undefined
  return Math.max(0, Math.min(99, Math.floor((snapshot.counts.processed / denominator) * 100)))
}

export default defineComponent({
  name: 'LibraryHome',
  setup() {
    const router = useRouter()
    const route = useRoute()
    const mediaLibrary = useMediaLibraryStore()
    const data = useLibraryDataStore()
    const compact = useAppCompact()
    const modal = useAppModal()
    const filterMenu = ref<FilterMenu | null>(null)
    const filtersRef = ref<HTMLElement | null>(null)
    const enabled = computed(() => mediaLibrary.snapshot.enabled)
    const scanning = computed(() => {
      const snapshot = mediaLibrary.snapshot
      return snapshot.enabled && (
        snapshot.syncing
        || snapshot.indexPhase === 'scanning_full'
        || snapshot.indexPhase === 'syncing_incremental'
        || mediaLibrary.displayState === 'building'
      )
    })
    const routeState = computed(() => readLibraryRouteState(route))
    const viewAllRail = computed(() => routeState.value.view)
    const favoritesView = computed(() => viewAllRail.value === 'favorites')
    const filmFolderCids = computed(() => {
      const cids = new Set<string>()
      for (const film of data.films) {
        for (const version of film.versions) {
          const needsStar = favoritesView.value && version.presence === 'present' && version.starred === undefined
          if (!needsStar && !data.needsFolderLabels(version))
            continue
          const cid = version.parentNativeId || '0'
          if (cid)
            cids.add(cid)
        }
      }
      return [...cids]
    })
    const labelsPending = computed(() => {
      if (!enabled.value || scanning.value)
        return false
      return filmFolderCids.value.some((cid) => {
        const state = data.labelFolderStates?.[cid]
        return state !== 'ready' && state !== 'error'
      })
    })
    const categories = computed(() => getCategoryOptions(data.films))
    const category = computed(() => routeState.value.category)
    const genre = computed(() => {
      const value = routeState.value.genre
      return value !== 'all' && getGenreOptions(data.films).some(option => option.value === value) ? value : 'all'
    })
    const categoryFilms = computed(() => category.value === 'all'
      ? data.films
      : data.films.filter(film => film.mediaType === category.value))
    const genres = computed(() => getGenreOptions(categoryFilms.value))
    const tags = computed(() => getTagOptions(data.films, data.tagsById))
    const labelsFailed = computed(() => filmFolderCids.value
      .some(cid => data.labelFolderStates[cid] === 'error'))
    const query = computed(() => routeState.value.query)
    const tag = computed(() => {
      const value = routeState.value.tag
      if (value === 'all')
        return 'all'
      if (tags.value.some(option => option.value === value))
        return value
      return labelsPending.value || labelsFailed.value || scanning.value || !data.initialized ? value : 'all'
    })
    const sort = computed(() => routeState.value.sort)
    const favoriteFiles = computed(() => new Map(data.films.flatMap((film) => {
      const starred = film.versions.filter(version => version.presence === 'present' && version.starred === true)
      const rank = (uid: string) => data.favoriteRanks.get(uid) ?? Infinity
      const version = starred.sort((a, b) => rank(a.fileUid) - rank(b.fileUid)
        || Number(b.fileUid === film.defaultVersion?.fileUid) - Number(a.fileUid === film.defaultVersion?.fileUid))[0]
      return version ? [[film.mediaKey, version] as const] : []
    })))

    const recentFavorites = computed(() => {
      const ranks = data.favoriteRanks
      return data.films.flatMap((film) => {
        const version = favoriteFiles.value.get(film.mediaKey)
        const rank = version && ranks.get(version.fileUid)
        return rank === undefined ? [] : [{ film, rank }]
      }).sort((a, b) => a.rank - b.rank).map(item => item.film)
    })

    onMounted(data.openHome)

    const onboardingPreview = computed(() => enabled.value && libraryUi.onboardingPreview)
    const homeState = computed(() => {
      const catalog = mediaLibrary.localCatalog
      if (catalog.kind === 'loading')
        return { kind: 'loading' } as const
      if (catalog.kind === 'failed')
        return catalog
      if (!enabled.value || onboardingPreview.value)
        return { kind: 'onboarding' } as const
      if (data.films.length)
        return { kind: 'films' } as const
      if (data.error && !data.indexReading)
        return { kind: 'failed', message: data.error } as const
      if (scanning.value)
        return { kind: 'matching' } as const
      if (data.indexPending)
        return { kind: 'loading' } as const

      const { counts, error, backgroundPaused } = mediaLibrary.snapshot
      if (error)
        return { kind: 'waiting', icon: I.TOAST_WARNING, title: '影库同步遇到问题', description: error.message } as const
      if (counts.presentFiles === 0) {
        return {
          kind: 'empty',
          icon: I.LIBRARY_FOLDER,
          title: '影库里还没有视频',
          description: '所选目录中暂无已入库的视频。添加视频后可在扫描管理中同步。',
        } as const
      }
      if (counts.unmatched === counts.presentFiles) {
        return {
          kind: 'unmatched',
          icon: I.LIBRARY_SCAN,
          title: '还没有匹配到影片',
          description: `已读取 ${counts.unmatched} 个视频。可在扫描管理中手动匹配。`,
        } as const
      }
      return {
        kind: 'waiting',
        icon: backgroundPaused ? I.PAUSE : I.HISTORY,
        title: backgroundPaused ? '后台匹配已暂停' : '暂时没有可显示的影片',
        description: '可在扫描管理中查看待处理的视频和匹配记录。',
      } as const
    })
    const onboardingMode = computed(() => homeState.value.kind === 'onboarding')
    const loadingHome = computed(() => homeState.value.kind === 'loading')
    const revealOnLoad = !data.films.length
    const scanPercent = computed(() => matchingPercent(mediaLibrary.snapshot, mediaLibrary.percent))
    const profileSource = computed(() => typeof route.query.profileFrom === 'string' ? route.query.profileFrom : undefined)
    const filtersActive = computed(() => Boolean(profileSource.value) || hasActiveLibraryFilter({
      query: query.value,
      category: category.value,
      genre: genre.value,
      tag: tag.value,
      refinements: routeState.value.refinements,
    }))
    watch(() => homeState.value.kind === 'films' && !scanning.value && !data.refreshing
      && (favoritesView.value || (!filtersActive.value && !viewAllRail.value)), (ready) => {
      if (ready)
        void data.refreshFavorites()
    }, { immediate: true })

    const sortedFilms = computed(() => sortLibraryFilms(data.films, sort.value))
    const highRated = computed(() => highRatedFilms(data.films))
    const seriesListing = computed(() => {
      const key = route.query.seriesFor
      if (!profileSource.value || typeof key !== 'string')
        return
      const film = data.findFilm(key)
      if (film)
        return detailSeries(film, data.films, !data.indexPending && !data.error)
    })
    const listSource = computed(() => {
      if (seriesListing.value)
        return seriesListing.value.localFilms
      if (favoritesView.value)
        return data.films.filter(film => favoriteFiles.value.has(film.mediaKey))
      if (viewAllRail.value === 'top')
        return highRated.value
      return categoryFilms.value
    })
    const searchFilms = computed(() => query.value.trim()
      ? filterLibraryFilms(listSource.value, {
          query: query.value,
          category: 'all',
          genre: 'all',
          tag: 'all',
        }, 'added', data.tagsById)
      : listSource.value)
    const orderedGenres = (films: readonly LibraryFilm[]) => {
      const available = new Set(films.flatMap(film => film.genres))
      return new Set([...QUICK_GENRE_ORDER.filter(genre => available.has(genre)), ...available])
    }
    const quickGenres = computed(() => [
      { value: 'all', label: '全部' },
      ...[...orderedGenres(searchFilms.value)].map(value => ({ value, label: value })),
    ])
    const exploreGenres = computed(() => {
      const movies = data.films.filter(film => film.mediaType === 'movie')
      const artwork = new Map<string, LibraryFilm>()
      for (const film of movies) {
        for (const genre of film.genres) {
          if (!artwork.has(genre))
            artwork.set(genre, film)
        }
      }
      return [...orderedGenres(movies)].map(value => ({ value, film: artwork.get(value) }))
    })
    const visibleFilms = computed(() => filterLibraryFilms(listSource.value, {
      query: query.value,
      category: category.value,
      genre: genre.value,
      tag: tag.value,
      refinements: routeState.value.refinements,
    }, sort.value, data.tagsById))
    const heroList = computed(() => heroCandidates(data.films, 3))
    const activeHero = computed(() => heroList.value.find(film => film.mediaKey === libraryUi.heroId) ?? heroList.value[0])
    const showHero = computed(() => homeState.value.kind === 'films' && !scanning.value && !filtersActive.value && !viewAllRail.value && heroList.value.length > 0)
    const loadingHero = computed(() => loadingHome.value && !viewAllRail.value && !hasActiveLibraryFilter(routeState.value))
    const heroElement = ref<HTMLElement>()
    const heroVisible = useViewportVisibility(heroElement, true)
    const { src: heroArt, pending: heroPending } = useLibraryArtwork(
      () => showHero.value ? activeHero.value : undefined,
      'backdrop',
      () => heroVisible.value,
      true,
    )
    const continueWatching = computed(() => continueWatchingFilms(data.films))
    const showTopRail = computed(() => sort.value !== 'rating' && highRated.value.length > 0)
    const allRailTitle = computed(() => sort.value === 'added' ? '最近加入' : '全部影片')
    const viewAllTitle = computed(() => {
      if (favoritesView.value)
        return '收藏'
      if (viewAllRail.value === 'cw')
        return '继续观看'
      if (viewAllRail.value === 'top')
        return '高分推荐'
      return '最近加入'
    })
    const viewAllFilms = computed(() => {
      if (favoritesView.value)
        return visibleFilms.value
      if (viewAllRail.value === 'cw')
        return continueWatching.value
      if (viewAllRail.value === 'top')
        return sort.value === 'added' ? highRated.value : sortLibraryFilms(highRated.value, sort.value)
      if (viewAllRail.value === 'all')
        return sortedFilms.value
      return []
    })
    const activeGridFilms = computed(() => filtersActive.value ? visibleFilms.value : viewAllFilms.value)
    const waitingForHistory = computed(() => !data.initialized && data.refreshing && !scanning.value
      && !filtersActive.value && (!viewAllRail.value || viewAllRail.value === 'cw'))
    const position = useLibraryPosition(
      () => !loadingHome.value && !waitingForHistory.value && ((!favoritesView.value && tag.value === 'all') || !labelsPending.value),
      {
        active: () => !!viewAllRail.value || filtersActive.value,
        mode: useDriveListMode(),
        size: useFilePageSize(),
        films: () => activeGridFilms.value,
        reloadUid: () => homeState.value.kind === 'films' ? mediaLibrary.snapshot.uid : undefined,
      },
    )
    useLibraryTaskInsets(position.scroll)
    useNestedScroll(() => Number(onboardingPreview.value), () => position.scroll.value)
    const windowedFilms = computed(() => activeGridFilms.value.slice(position.start.value, position.end.value))
    const infinite = computed(() => position.mode.value === 'infinite')
    const hasMoreGrid = computed(() => position.end.value < activeGridFilms.value.length)
    const requestedBatch = ref<number>()
    const loadingBatch = computed(() => requestedBatch.value !== undefined && data.indexReading)
    const batchError = computed(() => requestedBatch.value !== undefined && !data.indexReading ? data.error : '')
    const showDock = computed(() => !infinite.value && !batchError.value
      && homeState.value.kind === 'films' && !waitingForHistory.value
      && activeGridFilms.value.length > (compact.value ? position.size.value : 0))
    const sentinel = ref<HTMLElement>()
    const gridRef = ref<HTMLElement>()
    useGridTaskOverlap(gridRef, windowedFilms)

    watch([position.scrollKey, position.size, position.mode], () => {
      requestedBatch.value = undefined
    }, { flush: 'sync' })

    function requestBatch(batch: number) {
      if (batch === (requestedBatch.value ?? position.displayedBatch.value))
        return
      if (data.indexReading || data.error) {
        requestedBatch.value = batch
        if (!infinite.value && position.scroll.value)
          position.scroll.value.scrollTop = 0
      }
      else {
        position.setBatch(batch)
      }
    }

    watch([() => data.indexReading, () => data.error], ([reading, error]) => {
      if (reading || error || requestedBatch.value === undefined)
        return
      position.setBatch(requestedBatch.value)
      requestedBatch.value = undefined
    })

    function checkMore() {
      const scroll = position.scroll.value
      if (!scroll || !sentinel.value || !hasMoreGrid.value || position.restoring.value
        || requestedBatch.value !== undefined || position.atRestoredPosition()) {
        return
      }
      if (sentinel.value.getBoundingClientRect().top <= scroll.getBoundingClientRect().bottom + 480)
        requestBatch(position.displayedBatch.value + 1)
    }

    useEventListener(position.scroll, 'scroll', checkMore, { passive: true })
    useResizeObserver([position.scroll, gridRef], checkMore)
    watchPostEffect(checkMore)

    const toolbarElement = computed(() => position.scroll.value?.parentElement?.querySelector<HTMLElement>('[data-app-library-toolbar]'))
    const filterTop = ref(0)
    const filterHeight = ref(0)
    useResizeObserver([position.scroll, filtersRef, toolbarElement], () => {
      const scroll = position.scroll.value
      const header = toolbarElement.value
      if (!scroll || !header)
        return
      filterTop.value = Math.max(0, header.getBoundingClientRect().bottom - scroll.getBoundingClientRect().top)
      filterHeight.value = filtersRef.value?.offsetHeight ?? 0
    })
    const immersiveFlow = computed(() => libraryUi.immersive && !showHero.value && !loadingHero.value)

    const categoryLabel = computed(() => category.value === 'tv' ? '电视剧' : category.value === 'anime' ? '动漫' : categories.value.find(option => option.value === category.value)?.label ?? '全部')
    const genreLabel = computed(() => routeState.value.refinements?.genres?.length
      ? `已组合 ${routeState.value.refinements.genres.length} 项`
      : genre.value === 'all' ? '全部' : genre.value)
    const tagLabel = computed(() => {
      if (tag.value === 'all')
        return '全部'
      const matched = tags.value.find(option => option.value === tag.value)?.label
      if (matched)
        return matched
      return labelsPending.value ? '加载中…' : data.tagsById[tag.value]?.name ?? '所选标签'
    })

    onClickOutside(filtersRef, () => {
      filterMenu.value = null
    })
    useEventListener(window, 'keydown', (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !filterMenu.value)
        return
      const menu = filterMenu.value
      filterMenu.value = null
      void nextTick(() => {
        filtersRef.value?.querySelector<HTMLElement>(`[data-menu="${menu}"]`)?.focus()
      })
    })

    watch(enabled, (value) => {
      if (!value) {
        closeLibraryOnboardingPreview()
        filterMenu.value = null
      }
    })

    onBeforeUnmount(() => {
      closeLibraryOnboardingPreview()
    })

    watch(
      [
        () => [...filmFolderCids.value].sort().join(','),
        scanning,
        enabled,
      ],
      () => {
        if (!enabled.value || scanning.value)
          return
        const labelCids = filmFolderCids.value.filter(cid => data.labelFolderStates[cid] !== 'error')
        if (labelCids.length)
          void data.ensureFolderLabels(labelCids).catch(() => {})
      },
      { immediate: true },
    )

    function openFilm(film: LibraryFilm, favorite = favoritesView.value) {
      const fileUid = favorite ? favoriteFiles.value.get(film.mediaKey)?.fileUid : undefined
      void router.push(libraryFilmTarget(film.mediaKey, route.fullPath, fileUid)).catch(() => {})
    }

    function playFilm(film: LibraryFilm, favorite = favoritesView.value) {
      const version = favorite ? favoriteFiles.value.get(film.mediaKey) : undefined
      if (version)
        playLibraryVersion(router, film, version, true)
      else
        playLibraryFilm(router, film, true)
    }

    function scrollToTop() {
      if (position.scroll.value)
        position.scroll.value.scrollTop = 0
    }

    function openViewAll(railId: string) {
      if (railId === 'cw' || railId === 'all' || railId === 'top' || railId === 'favorites') {
        filterMenu.value = null
        void openLibraryRouteViewAll(router, railId)
      }
    }

    function closeViewAll() {
      void closeLibraryRouteViewAll(router)
    }

    function toggleFilterMenu(menu: FilterMenu) {
      filterMenu.value = filterMenu.value === menu ? null : menu
    }

    function pickFilter(menu: FilterMenu, value: string) {
      filterMenu.value = null
      const patch = menu === 'genre' ? { genre: value } : { tag: value }
      return setLibraryRouteFilter(router, patch, { keepView: true })
    }

    function renderFilterMenu(
      key: FilterMenu,
      label: string,
      currentText: string,
      isSet: boolean,
      value: string,
      options: Array<{ value: string, label: string, count: number }>,
      listLabel: string,
    ) {
      const open = filterMenu.value === key
      return (
        <div class="lib-flt" key={key} data-listbox-root="">
          <button
            type="button"
            class={['lib-flt-btn', isSet && 'is-set']}
            data-action="lib-filter-menu"
            data-listbox-trigger=""
            data-menu={key}
            aria-haspopup="listbox"
            aria-expanded={open}
            onClick={(event) => {
              const opening = filterMenu.value !== key
              toggleFilterMenu(key)
              if (opening) {
                const root = (event.currentTarget as HTMLElement).closest<HTMLElement>('[data-listbox-root]')
                void nextTick(() => focusOpenListbox(root))
              }
            }}
            onKeydown={handleListboxTriggerKeydown}
          >
            <span class="lib-flt-btn__label">{label}</span>
            <span class="lib-flt-btn__value">{currentText}</span>
            <Icon name={I.EXPAND} size="xs" class="lib-flt-btn__chev" aria-hidden="true" />
          </button>
          {open && (
            <div
              class="lib-flt-pop"
              role="listbox"
              aria-label={listLabel}
              data-listbox-menu=""
              onKeydown={handleListboxMenuKeydown}
            >
              {options.map(option => (
                <button
                  type="button"
                  key={option.value}
                  class={['lib-flt-opt', option.value === value && 'is-on']}
                  role="option"
                  aria-selected={option.value === value}
                  data-action={`lib-${key}`}
                  data-val={option.value}
                  onClick={(event) => {
                    const trigger = (event.currentTarget as HTMLElement)
                      .closest<HTMLElement>('[data-listbox-root]')
                      ?.querySelector<HTMLElement>('[data-listbox-trigger]')
                    pickFilter(key, option.value)
                    restoreListboxTriggerSoon(trigger)
                  }}
                >
                  <Icon name={I.APPLY} size="xs" aria-hidden="true" />
                  <span class="lib-flt-opt__label">{option.label}</span>
                  <span class="lib-flt-opt__n">{option.count}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )
    }

    const appliedChips = computed(() => {
      const chips: Array<{ key: string, label: string, clear: () => void }> = []
      const refinements = routeState.value.refinements
      for (const field of LIBRARY_PROFILE_FIELDS) {
        const values = refinements?.[field] ?? []
        if (!values.length)
          continue
        const names = new Map<string, string>()
        for (const film of categoryFilms.value) {
          for (const option of profileValues(film, field))
            names.set(option.value, option.label)
        }
        const labels = values.map(value => names.get(value) ?? (field === 'actor' ? '所选演员' : value.replace(/^prefix:/, '').toUpperCase()))
        chips.push({
          key: field,
          label: labels.join('、'),
          clear: () => void setLibraryRouteFilter(router, { refinements: { ...refinements, [field]: undefined } }, { keepView: true }),
        })
      }
      if (tag.value !== 'all')
        chips.push({ key: 'tag', label: tagLabel.value, clear: () => { void setLibraryRouteFilter(router, { tag: 'all' }, { keepView: true }) } })
      return chips
    })

    function renderFilterChips() {
      const chips = appliedChips.value
      if (!chips.length)
        return
      return (
        <div class="empty-chips lib-applied-filters" aria-label="当前筛选条件">
          {chips.map(chip => (
            <button
              type="button"
              key={chip.key}
              class="empty-chip"
              data-action="lib-chip-clear"
              data-chip={chip.key}
              onClick={chip.clear}
            >
              {chip.label}
              <Icon name={I.CLOSE} size="xs" aria-hidden="true" />
            </button>
          ))}
          <button type="button" class="lib-flt-clear" data-action="clear-filters" onClick={clearListRefinements}>清空</button>
        </div>
      )
    }

    async function clearListRefinements() {
      await setLibraryRouteFilter(router, { genre: 'all', tag: 'all', refinements: undefined }, { replace: true, keepView: true })
      await nextTick()
      const all = filtersRef.value?.querySelector<HTMLButtonElement>('[data-genre="all"]')
      if (all)
        all.focus({ preventScroll: true })
      else
        position.scroll.value?.closest('.lib-page')?.querySelector<HTMLInputElement>('#libSearchInput')?.focus({ preventScroll: true })
    }

    function focusNavigation() {
      position.scroll.value?.closest('.lib-page')?.querySelector<HTMLButtonElement>('.lib-category-nav [aria-current="page"]')?.focus({ preventScroll: true })
    }

    async function browseLibrary() {
      await clearLibraryRouteFilters(router)
      await nextTick()
      focusNavigation()
    }

    function clearEmptySearch(event: MouseEvent) {
      const page = (event.currentTarget as HTMLElement).closest<HTMLElement>('.lib-page')
      const width = page?.clientWidth ?? 0
      const action = width > 0 && width <= 990
        ? '[data-library-cancel-search]'
        : '.lib-search__clear'
      const button = page?.querySelector<HTMLButtonElement>(action)
      if (button)
        button.click()
      else
        void setLibraryRouteSearch(router, '')
    }

    function renderEmptyState(icon: typeof I[keyof typeof I], kind: string, title: string, description: string, label: string, action: (event: MouseEvent) => void) {
      return (
        <LibraryEmptyState class="lib-list-empty" data-app-lib-empty="" data-empty-kind={kind} icon={icon} title={title} description={description}>
          <button type="button" class="lib-list-empty__action" onClick={action}>{label}</button>
        </LibraryEmptyState>
      )
    }

    function renderListEmpty() {
      if (favoritesView.value && !listSource.value.length)
        return renderEmptyState(I.STAR, 'favorites', '还没有收藏', '可在影片详情的文件管理菜单中收藏影片。', '浏览影库', browseLibrary)
      if (genre.value !== 'all' || tag.value !== 'all' || routeState.value.refinements)
        return renderEmptyState(I.FILTER, 'filter', '没有符合条件的影片', query.value ? '可清空筛选条件，保留搜索词。' : '可清空筛选条件，查看更多影片。', '清空筛选', clearListRefinements)
      if (query.value.trim())
        return renderEmptyState(I.SEARCH, 'search', '没有找到相关影片', '换个片名、演员或文件名试试。', '清空搜索', clearEmptySearch)
      if (viewAllRail.value === 'cw')
        return renderEmptyState(I.HISTORY, 'resume', '暂无继续观看的影片', '播放过的影片会在这里显示观看进度。', '返回首页', closeViewAll)
      if (viewAllRail.value === 'top')
        return renderEmptyState(I.STAR, 'rated', '暂无高分推荐', '这里展示评分达到 8 分的影片。', '返回首页', closeViewAll)
      return renderEmptyState(I.MEDIA_LIBRARY, 'category', viewAllRail.value === 'all' ? '暂无最近加入的影片' : '此分类暂无影片', '可返回首页浏览其他影片。', '返回首页', browseLibrary)
    }

    function openAdvancedFilters() {
      const source = route.fullPath
      let navigation: Promise<void> | undefined
      const dialog = openLibraryAdvancedFilters({
        modal,
        films: () => listSource.value,
        labels: () => data.tagsById,
        query: query.value,
        category: category.value,
        initial: { genre: genre.value, tag: tag.value, refinements: routeState.value.refinements },
        apply: (selection) => {
          if (route.fullPath === source)
            navigation = setLibraryRouteFilter(router, selection, { keepView: true })
        },
      })
      void dialog.closed.then(async () => {
        if (!navigation)
          return
        await navigation
        await nextTick()
        if (document.activeElement === document.body)
          filtersRef.value?.querySelector<HTMLButtonElement>('.lib-list-filter-trigger')?.focus({ preventScroll: true })
      }).catch(() => {})
    }

    function renderHomeFilters() {
      return (
        <section class="lib-filters" aria-label="影库筛选" ref={filtersRef}>
          <div class="lib-flt-row lib-quick-genres" role="group" aria-label="快捷题材">
            {quickGenres.value.map((option) => {
              const active = option.value === genre.value && !routeState.value.refinements?.genres?.length
              return (
                <button
                  type="button"
                  key={option.value}
                  class={['lib-flt-btn', active && 'is-set']}
                  aria-pressed={active}
                  onClick={() => pickFilter('genre', option.value)}
                >
                  {option.value === 'all' ? '全部题材' : option.label}
                </button>
              )
            })}
          </div>
          <div class="lib-flt-row lib-filter-actions">
            {renderFilterMenu('genre', '更多题材', genreLabel.value, genre.value !== 'all', genre.value, genres.value, '按类型筛选')}
            {renderFilterMenu('tag', '115 标签', tagLabel.value, tag.value !== 'all', tag.value, tags.value, '按 115 标签筛选')}
            <button type="button" class="lib-flt-btn" aria-haspopup="dialog" onClick={openAdvancedFilters}>
              <Icon name={I.FILTER} size="xs" aria-hidden="true" />
              高级筛选
            </button>
            <button
              type="button"
              class="lib-flt-btn"
              aria-pressed={favoritesView.value}
              onClick={() => favoritesView.value ? closeViewAll() : void openLibraryRouteViewAll(router, 'favorites')}
            >
              <Icon name={I.BOOKMARK} size="xs" aria-hidden="true" />
              收藏
            </button>
            {filtersActive.value && (
              <span class="lib-flt-tail">
                <button type="button" class="lib-flt-clear" data-action="clear-filters" onClick={() => void clearLibraryRouteFilters(router)}>
                  清除筛选
                </button>
              </span>
            )}
          </div>
        </section>
      )
    }

    const quickRow = ref<HTMLElement>()
    const quickOverflow = ref(false)
    const measureQuickRow = () => {
      const el = quickRow.value
      if (el)
        quickOverflow.value = el.scrollWidth > el.clientWidth + 1
    }
    useResizeObserver(quickRow, measureQuickRow)
    watchPostEffect(() => {
      const row = quickRow.value
      const selected = row && genre.value !== 'all' && row.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
      if (row && selected) {
        const viewport = row.getBoundingClientRect()
        const choice = selected.getBoundingClientRect()
        if (choice.right > viewport.right || choice.left < viewport.left)
          row.scrollLeft += choice.left - viewport.left
      }
    })
    watch(quickGenres, () => void nextTick(measureQuickRow))

    function openQuickGenres() {
      const handle = modal.open({
        title: '全部题材',
        immersive: false,
        showCancel: false,
        showConfirm: false,
        headerActions: () => <button type="button" class="lib-advanced-close" aria-label="关闭" onClick={() => handle.close()}><Icon name={I.CLOSE} size="sm" /></button>,
        content: () => <div class="lib-advanced-fields lib-advanced-genres">{renderGenreButtons(selectGenre)}</div>,
      })

      async function selectGenre(value: string) {
        handle.close()
        await Promise.all([handle.closed, pickFilter('genre', value)])
        await nextTick()
        if (document.activeElement === document.body)
          filtersRef.value?.querySelector<HTMLButtonElement>('[data-menu="genre"]')?.focus({ preventScroll: true })
      }
    }

    function renderGenreButtons(select = (value: string) => pickFilter('genre', value)) {
      return quickGenres.value.map(({ value, label }) => (
        <button
          type="button"
          key={value}
          class="lib-genre-chip"
          data-genre={value}
          aria-pressed={value === genre.value && !routeState.value.refinements?.genres?.length}
          onClick={() => select(value)}
        >
          {label}
        </button>
      ))
    }

    const folded = ref(false)
    useEventListener(position.scroll, 'scroll', () => {
      const top = position.scroll.value?.scrollTop ?? 0
      if (top > 35 || top < 16)
        folded.value = top > 35
    }, { passive: true })

    function renderListFilters() {
      const search = Boolean(query.value.trim())
      const title = seriesListing.value?.title ?? (search ? '搜索结果' : viewAllRail.value ? viewAllTitle.value : category.value === 'all' ? '筛选结果' : categoryLabel.value)
      const back = profileSource.value || search || (viewAllRail.value && !favoritesView.value)
      const fields = routeState.value.refinements
      const selectedGenres = fields?.genres?.length ?? 0
      const badge = LIBRARY_PROFILE_FIELDS.filter(field => fields?.[field]?.length).length + Number(tag.value !== 'all') + (selectedGenres > 1 ? selectedGenres : 0)
      const showTools = viewAllRail.value !== 'cw' && Boolean(searchFilms.value.length || badge || selectedGenres || genre.value !== 'all')
      return (
        <section class={['lib-filters lib-list-filters', folded.value && !back && 'lib-list-filters--folded']} aria-label="影库筛选" ref={filtersRef}>
          <div class="lib-result-head">
            {back && (
              <button
                type="button"
                data-action="back-home"
                class="lib-list-back"
                aria-label={profileSource.value && router.resolve(profileSource.value).name === 'library-film' ? '返回影片详情' : '返回影库'}
                onClick={() => {
                  if (profileSource.value)
                    returnFromLibraryProfile(router, profileSource.value)
                  else if (search)
                    void setLibraryRouteSearch(router, '')
                  else
                    closeViewAll()
                }}
              >
                <Icon name={I.CHEVRON_LEFT} size="md" />
              </button>
            )}
            <h2>{title}</h2>
            <span class="lib-result-cnt" aria-live="polite">
              {seriesListing.value
                ? `${seriesListing.value.inventory} · 筛选出 ${activeGridFilms.value.length} 部`
                : `${activeGridFilms.value.length} 部`}
            </span>
            {showTools && (
              <div class="lib-list-tools">
                <LibrarySortMenu />
                <button type="button" class="lib-list-filter-trigger" aria-label={selectedGenres > 1 ? `筛选，已选题材 ${fields!.genres!.join('、')}` : badge ? `筛选，${badge} 项条件` : '筛选'} aria-haspopup="dialog" onClick={openAdvancedFilters}>
                  <Icon name={I.LIBRARY_MANAGE} size="sm" />
                  <span>筛选</span>
                  {badge > 0 && <b>{badge}</b>}
                </button>
              </div>
            )}
          </div>
          {showTools && (
            <div class="lib-list-genre-bar">
              <div class="lib-quick-genres" data-ui-scrollbar-hidden="" ref={quickRow} role="group" aria-label="快捷题材">{renderGenreButtons()}</div>
              {quickOverflow.value && <button type="button" data-menu="genre" aria-label="展开全部题材" onClick={openQuickGenres}><Icon name={I.EXPAND} size="sm" /></button>}
            </div>
          )}
          {renderFilterChips()}
        </section>
      )
    }

    function renderScanBanner() {
      const snapshot = mediaLibrary.snapshot
      const scanningFull = snapshot.indexPhase === 'scanning_full'
      const discovered = snapshot.scanProgress?.discoveredVideos ?? 0
      const total = snapshot.progressTotal ?? snapshot.counts.presentFiles
      const processed = snapshot.counts.processed
      const meta = scanningFull
        ? discovered > 0 ? `已发现 ${discovered} 个视频` : '正在统计视频总数'
        : total > 0 ? `已处理 ${processed} / ${total} 个视频` : '正在统计视频总数'
      const percent = scanPercent.value
      return (
        <div class="lib-banner lib-banner--scan" data-app-lib-scan-banner="">
          <div class="lib-banner__main">
            <Icon name={I.RESTART} size="sm" aria-hidden="true" />
            <span class="lib-banner__title">{scanningFull ? '正在扫描网盘视频目录' : '正在匹配海报与简介'}</span>
            <span class="lib-banner__meta">{meta}</span>
          </div>
          <span class={['lib-banner__bar', percent === undefined && 'is-indeterminate']} aria-hidden="true">
            <i style={percent !== undefined ? { width: `${percent}%` } : undefined} />
          </span>
          <div class="lib-banner__actions">
            <button type="button" class="lib-banner__btn" onClick={(event: MouseEvent) => mediaLibrary.openPanel('home', event.currentTarget instanceof HTMLElement ? event.currentTarget : undefined)}>
              查看进度
            </button>
          </div>
        </div>
      )
    }

    function renderLoadingHero() {
      return (
        <div class="hero-wrap">
          <section class="lib-hero lib-loading-hero">
            <div class="lib-hero__body">
              <Loading label="正在加载影库…" />
              <Skeleton class="lib-loading-title" />
              <Skeleton class="lib-loading-meta" shape="line" />
              <Skeleton class="lib-loading-copy" shape="line" />
              <Skeleton class="lib-loading-copy lib-loading-copy--short" shape="line" />
              <div class="lib-hero__actions" aria-hidden="true">
                <Skeleton class="lib-loading-action" />
                <Skeleton class="lib-loading-action" />
              </div>
            </div>
            <div class="lib-hero__picks" aria-hidden="true">
              {[0, 1, 2].map(slot => <Skeleton class="lib-loading-pick" key={slot} />)}
            </div>
          </section>
        </div>
      )
    }

    function renderLoadingCards(kind: 'rail' | 'landscape' | 'grid') {
      const landscape = kind === 'landscape'
      const cards = (landscape ? [0] : [0, 1, 2, 3, 4, 5, 6]).map(slot => (
        <div class={landscape ? 'lib-cwcard lib-loading-card' : 'lib-pcard lib-loading-card'} key={slot}>
          <Skeleton class={landscape ? 'lib-cwcard__art' : 'lib-pcard__art'} />
          <div class={landscape ? 'lib-cwcard__info' : 'lib-pcard__info'}>
            <Skeleton shape="line" class="lib-loading-card-title" />
            <Skeleton shape="line" class="lib-loading-card-meta" />
          </div>
        </div>
      ))
      if (kind === 'grid') {
        return (
          <section class="lib-results" aria-hidden="true" inert>
            <div class="lib-result-head"><Skeleton shape="line" class="lib-loading-rail-title" /></div>
            <div class="lib-poster-grid">{cards}</div>
          </section>
        )
      }
      return (
        <section class="lib-rail-sec" aria-hidden="true" inert>
          <div class="lib-sec-head"><Skeleton shape="line" class="lib-loading-rail-title" /></div>
          <div class={['lib-rail', landscape && 'lib-rail--landscape']}>{cards}</div>
        </section>
      )
    }

    function setHeroElement(element: HTMLElement | undefined) {
      heroElement.value = element
    }

    function selectHero(key: string) {
      libraryUi.heroId = key
    }

    function renderHeroArea() {
      const film = activeHero.value
      if (!showHero.value || !film)
        return null
      return (
        <div class={['hero-wrap lib-home-ready', revealOnLoad && 'lib-home-reveal']}>
          <LibraryHero
            film={film}
            picks={heroList.value}
            backdrop={heroArt.value}
            pending={heroPending.value}
            onElement={setHeroElement}
            onOpen={openFilm}
            onPlay={playFilm}
            onPick={selectHero}
          />
        </div>
      )
    }

    function renderResultError(error: string, compact = false) {
      return (
        <div class={['lib-result-error', compact && 'lib-result-error--compact']} data-app-lib-result-error="">
          <StatusFeedback
            status="error"
            layout={compact ? 'compact' : 'page'}
            message="加载失败，请重试"
            retryLabel="重试"
            onRetry={data.retryHome}
            detailLabel="详情"
            onDetail={() => modal.alert({ title: '错误信息', content: error })}
          />
        </div>
      )
    }

    function renderGrid() {
      return (
        <>
          {!infinite.value && batchError.value && renderResultError(batchError.value, true)}
          {!infinite.value && loadingBatch.value && <Loading class="lib-loading-inline" label="正在加载下一页…" />}
          <div ref={gridRef} class="lib-poster-grid" data-app-lib-result-grid="">
            {windowedFilms.value.map(film => (
              <FilmPosterCard
                key={film.mediaKey}
                film={film}
                onOpen={openFilm}
                onPlay={playFilm}
              />
            ))}
          </div>
          {infinite.value && (
            <div ref={sentinel} role="status" aria-label="影片加载状态" aria-live="polite" class="ui-text-muted flex h-16 items-center justify-center text-xs">
              {loadingBatch.value && <Loading variant="spinner" size="xs" layout="inline" tone="neutral" announce={false} label="正在加载更多…" />}
              {batchError.value && (
                <button type="button" class="btn btn-ghost btn-sm" title={batchError.value} onClick={data.retryHome}>
                  加载失败，点击重试
                </button>
              )}
              {!loadingBatch.value && !batchError.value && !hasMoreGrid.value && `已加载全部 ${windowedFilms.value.length} 部`}
            </div>
          )}
        </>
      )
    }

    function renderDock() {
      return (
        <div class="lib-results-dock ui-z-elevated" data-app-lib-pagination={showDock.value || undefined}>
          <FloatingDock contentKey={showDock.value ? 'pagination' : null}>
            <Pagination
              class="lib-results-dock__pagination"
              currentPage={requestedBatch.value ?? position.displayedBatch.value}
              currentPageSize={position.size.value}
              total={activeGridFilms.value.length}
              labels={PAGINATION_LABELS}
              pageSizeOptions={PAGINATION_PAGE_SIZE_OPTIONS}
              onCurrentPageChange={requestBatch}
              onCurrentPageSizeChange={size => position.size.value = size}
            />
          </FloatingDock>
        </div>
      )
    }

    function renderNotices() {
      return (
        <>
          {labelsFailed.value && (
            <div class="lib-banner lib-banner--error" role="status" data-app-lib-labels-error="">
              <div class="lib-banner__main">
                <span class="lib-banner__title">部分 115 标签加载失败</span>
                <span class="lib-banner__meta">标签筛选可能不完整。</span>
              </div>
              <button type="button" class="lib-banner__btn" onClick={() => void data.ensureFolderLabels(filmFolderCids.value, { retry: true })}>
                重试
              </button>
            </div>
          )}
          {data.recentError && (
            <div class="lib-banner lib-banner--error" data-app-lib-recent-error="">
              <div class="lib-banner__main">
                <span class="lib-banner__title">最近播放加载失败</span>
                <span class="lib-banner__meta">{data.recentError}</span>
              </div>
              <div class="lib-banner__actions">
                <button type="button" class="lib-banner__btn" data-action="retry-recent" onClick={() => void data.refreshRecentNow()}>
                  重试
                </button>
              </div>
            </div>
          )}
        </>
      )
    }

    function renderLibraryResult() {
      const state = homeState.value
      if (state.kind === 'loading') {
        return (
          <>
            {loadingHero.value
              ? (
                  <>
                    {renderLoadingCards('landscape')}
                    {renderLoadingCards('rail')}
                  </>
                )
              : (
                  <>
                    <Loading class="lib-loading-inline" label="正在加载影库…" />
                    {renderLoadingCards('grid')}
                  </>
                )}
          </>
        )
      }
      if (state.kind === 'matching')
        return <LibraryEmptyState icon={I.LIBRARY_SCAN} title="正在后台匹配影片" description="正在查找海报与简介，匹配到的影片会陆续显示在这里。" />
      if (state.kind === 'failed') {
        if (viewAllRail.value || filtersActive.value)
          return renderResultError(state.message)
        return (
          <LibraryEmptyState data-app-lib-error="" icon={I.TOAST_WARNING} title="影库读取失败" description={state.message}>
            <button
              type="button"
              class="lib-list-empty__action"
              data-action="retry-library"
              onClick={() => {
                focusNavigation()
                data.retryHome()
              }}
            >
              重试
            </button>
          </LibraryEmptyState>
        )
      }
      if (state.kind !== 'empty' && state.kind !== 'unmatched' && state.kind !== 'waiting')
        return null
      return (
        <LibraryEmptyState data-app-lib-empty="" data-empty-kind={state.kind} icon={state.icon} title={state.title} description={state.description}>
          <button type="button" class="lib-list-empty__action" onClick={event => mediaLibrary.openPanel(state.kind === 'unmatched' ? 'results' : 'home', event.currentTarget as HTMLElement)}>
            打开扫描管理
          </button>
        </LibraryEmptyState>
      )
    }

    function renderContent() {
      if (homeState.value.kind !== 'films')
        return renderLibraryResult()
      if (waitingForHistory.value) {
        return (
          <>
            {viewAllRail.value ? renderLoadingCards('grid') : renderLoadingCards('landscape')}
            {!viewAllRail.value && renderLoadingCards('rail')}
          </>
        )
      }
      if (tag.value !== 'all' && labelsPending.value && !visibleFilms.value.length) {
        return (
          <div class="lib-empty-card" data-app-lib-labels-loading="">
            <Icon name={I.MEDIA_LIBRARY} size="lg" aria-hidden="true" />
            <p>正在加载 115 标签…</p>
          </div>
        )
      }
      if (filtersActive.value) {
        return (
          <section class="lib-results">
            {renderListFilters()}
            {visibleFilms.value.length
              ? renderGrid()
              : renderListEmpty()}
          </section>
        )
      }
      if (viewAllRail.value) {
        return (
          <section class="lib-results lib-results--view-all" data-app-lib-view-all={viewAllRail.value}>
            {renderListFilters()}
            {viewAllFilms.value.length
              ? renderGrid()
              : renderListEmpty()}
          </section>
        )
      }
      return (
        <>
          <LibraryRail
            railId="cw"
            title="继续观看"
            films={continueWatching.value}
            kind="landscape"
            limit={LIBRARY_RAIL_PREVIEW_LIMIT}
            onOpen={openFilm}
            onPlay={playFilm}
            onViewAll={openViewAll}
          />
          <LibraryRail
            railId="all"
            title={allRailTitle.value}
            films={sortedFilms.value}
            limit={LIBRARY_RAIL_PREVIEW_LIMIT}
            onOpen={openFilm}
            onPlay={playFilm}
            onViewAll={openViewAll}
          />
          <LibraryRail
            railId="favorites"
            title="最近收藏"
            films={recentFavorites.value}
            limit={LIBRARY_RAIL_PREVIEW_LIMIT}
            onOpen={film => openFilm(film, true)}
            onPlay={film => playFilm(film, true)}
            onViewAll={openViewAll}
          />
          {showTopRail.value && (
            <LibraryRail
              railId="top"
              title="高分推荐"
              films={highRated.value}
              limit={LIBRARY_RAIL_PREVIEW_LIMIT}
              onOpen={openFilm}
              onPlay={playFilm}
              onViewAll={openViewAll}
            />
          )}
          <LibraryRail railId="topics" title="探索题材" kind="landscape" itemCount={exploreGenres.value.length}>
            {exploreGenres.value.map(({ value, film }) => (
              <button type="button" key={value} class="lib-explore__tile" data-topic={value} data-library-return-focus={value} onClick={() => void router.push(libraryGenreTarget(route, 'movie', value))}>
                {film && <FilmArtwork film={film} />}
                <b>{value}</b>
              </button>
            ))}
          </LibraryRail>
        </>
      )
    }

    return () => (
      <Main class="relative h-dvh min-h-0 overflow-hidden">
        <div class={['lib-page', immersiveFlow.value && 'lib-page--immersive-flow']} data-app-library-home="">
          <LibraryToolbar
            featured={showHero.value}
            hideSort={filtersActive.value || Boolean(viewAllRail.value)}
            v-slots={{ navigation: () => <LibraryCategoryNav onReselect={scrollToTop} /> }}
            mode={onboardingMode.value ? 'onboarding' : 'home'}
            pending={loadingHome.value && !enabled.value}
            scroll={position.scroll.value ?? undefined}
            restoreTop={position.restoreTop.value}
          />
          {homeState.value.kind === 'films' && (data.indexReading || data.error) && requestedBatch.value === undefined && (
            <div class="lib-refresh-note" data-app-lib-refresh="">
              {data.indexReading
                ? <Loading label="正在刷新影库…" size="xs" />
                : (
                    <div data-app-lib-error-banner="" role="status">
                      <span title={data.error}>{`影库刷新失败：${data.error}`}</span>
                      <button type="button" class="lib-banner__btn" data-action="retry-library" onClick={data.retryHome}>重试</button>
                    </div>
                  )}
            </div>
          )}
          <div
            ref={position.scroll}
            class={['lib-page__scroll', showDock.value && 'lib-page__scroll--with-dock']}
            style={{
              '--lib-filters-top': `${filterTop.value}px`,
              '--lib-filters-height': `${filterHeight.value}px`,
              'visibility': position.restoring.value ? 'hidden' : undefined,
            }}
            data-app-library-scroll=""
          >
            {onboardingMode.value
              ? <LibraryOnboarding preview={onboardingPreview.value} />
              : (
                  <div class={['lib-page__body', showHero.value && 'lib-front']}>
                    {loadingHero.value ? renderLoadingHero() : renderHeroArea()}
                    <div class={['lib-content', (filtersActive.value || viewAllRail.value) && 'lib-content--listing']}>
                      {scanning.value && renderScanBanner()}
                      {renderNotices()}
                      {!showHero.value && !filtersActive.value && !viewAllRail.value && renderHomeFilters()}
                      <div key={position.scrollKey.value} class={homeState.value.kind === 'films' && revealOnLoad && 'lib-home-reveal'}>{renderContent()}</div>
                    </div>
                  </div>
                )}
          </div>
          {renderDock()}
        </div>
      </Main>
    )
  },
})
