import type { LibraryFilm } from './model'
import type { ProfileField } from './profileFilters'
import { issueCounts } from '@115master/media-library'
import { FloatingDock, Pagination, StatusFeedback } from '@115master/ui'
import { useElementSize, useEventListener, useResizeObserver } from '@vueuse/core'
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
import { I, Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { libraryActivity } from './activity'
import { resolveActorChoices } from './actorProfiles'
import { FilmPosterCard } from './components/FilmCard'
import { openLibraryAdvancedFilters } from './components/LibraryAdvancedFilters'
import LibraryCategoryNav from './components/LibraryCategoryNav'
import LibraryGenreBar from './components/LibraryGenreBar'
import LibraryHero from './components/LibraryHero'
import LibraryOnboarding from './components/LibraryOnboarding'
import LibraryRail from './components/LibraryRail'
import { GridSkeleton, HeroSkeleton, PosterSkeletons, ShelfSkeleton } from './components/LibrarySkeleton'
import LibrarySortMenu from './components/LibrarySortMenu'
import LibraryToolbar from './components/LibraryToolbar'
import { useFileSearch } from './components/useFileSearch'
import { useGridTaskOverlap } from './components/useGridTaskOverlap'
import { detailSeries } from './detailModel'
import { LIBRARY_RAIL_PREVIEW_LIMIT } from './homeIndex'
import {
  availableGenres,
  continueWatchingFilms,
  filterLibraryFilms,
  categoryOptions as getCategoryOptions,
  tagOptions as getTagOptions,
  hasActiveLibraryFilter,
  heroCandidates,
  highRatedFilms,
  orderedGenres,
  sortLibraryFilms,
} from './model'
import { playLibraryFilm, playLibraryVersion } from './playback'
import { LIBRARY_PROFILE_FIELDS, profileValueLabel, profileValues } from './profileFilters'
import {
  clearLibraryRouteFilters,
  closeLibraryRouteViewAll,
  libraryFilmTarget,
  openLibraryRouteViewAll,
  readLibraryRouteState,
  resolveLibraryReturnPath,
  returnFromLibraryProfile,
  setLibraryRouteFilter,
  setLibraryRouteSearch,
} from './routeState'
import { stableFilms } from './stableFilms'
import { closeLibraryOnboardingPreview, libraryUi } from './state'
import { useLibraryDataStore } from './store'
import { useLibraryPosition } from './useLibraryPosition'
import { useLibraryTaskInsets } from './useLibraryTaskInsets'
import { libraryVisitHistory, libraryVisitKey } from './visitHistory'
import './components/libraryResults.css'

export { LIBRARY_RAIL_PREVIEW_LIMIT }

export default defineComponent({
  name: 'LibraryHome',
  setup() {
    const router = useRouter()
    const route = useRoute()
    const mediaLibrary = useMediaLibraryStore()
    const data = useLibraryDataStore()
    const compact = useAppCompact()
    const modal = useAppModal()
    const filtersRef = ref<HTMLElement | null>(null)
    const enabled = computed(() => mediaLibrary.snapshot.enabled)
    const scanning = computed(() => Boolean(libraryActivity(mediaLibrary)))
    const routeState = computed(() => {
      const state = readLibraryRouteState(route)
      if (state.refinements?.actor)
        state.refinements.actor = resolveActorChoices(data.films, state.refinements.actor)
      return state
    })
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
      if (!enabled.value)
        return false
      return filmFolderCids.value.some((cid) => {
        const state = data.labelFolderStates?.[cid]
        return state !== 'ready' && state !== 'error'
      })
    })
    const categories = computed(() => getCategoryOptions(data.films))
    const category = computed(() => routeState.value.category)
    const categoryFilms = computed(() => category.value === 'all'
      ? data.films
      : data.films.filter(film => film.mediaType === category.value))
    const tags = computed(() => getTagOptions(data.films, data.tagsById))
    const labelsFailed = computed(() => filmFolderCids.value
      .some(cid => data.labelFolderStates[cid] === 'error'))
    const query = computed(() => routeState.value.query)
    const fileSearch = useFileSearch(query)
    const needsPortraitAliases = computed(() => route.name === 'library' && Boolean(query.value.trim())
      && (category.value === 'all' || category.value === 'jav')
      && data.films.some(film => film.mediaType === 'jav' && film.actors.length > 0))
    watch(needsPortraitAliases, (needed) => {
      if (needed)
        void data.loadPortraitAliases()
    }, { immediate: true })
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

    const favoriteList = computed(() => {
      const ranks = data.favoriteRanks
      return data.films.flatMap((film) => {
        const version = favoriteFiles.value.get(film.mediaKey)
        const rank = version && ranks.get(version.fileUid)
        return version ? [{ film, rank: rank ?? Infinity }] : []
      }).sort((a, b) => a.rank - b.rank).map(item => item.film)
    })

    const previewRoute = computed(() => {
      const state = readLibraryRouteState(route)
      return !state.view && !route.query.profileFrom && state.sort === 'added' && !hasActiveLibraryFilter(state)
    })
    onMounted(() => data.openHome(previewRoute.value))
    watch(previewRoute, (preview) => {
      if (route.name === 'library')
        data.openHome(preview)
    })

    const onboardingPreview = computed(() => enabled.value && libraryUi.onboardingPreview)
    const homeState = computed(() => {
      const catalog = mediaLibrary.localCatalog
      if (catalog.kind === 'loading')
        return { kind: 'loading' } as const
      if (catalog.kind === 'failed')
        return catalog
      if (!enabled.value || onboardingPreview.value)
        return { kind: 'onboarding' } as const
      if (!previewRoute.value && data.preview) {
        return data.error && !data.indexReading
          ? { kind: 'failed', message: data.error } as const
          : { kind: 'loading' } as const
      }
      if (data.films.length || (query.value.trim() && data.initialized && mediaLibrary.snapshot.counts.presentFiles > 0))
        return { kind: 'films' } as const
      if (data.error && !data.indexReading)
        return { kind: 'failed', message: data.error } as const
      if (scanning.value && (!data.indexPending || !mediaLibrary.snapshot.counts.matched))
        return { kind: 'matching' } as const
      if (data.indexPending)
        return { kind: 'loading' } as const

      const { counts, error, backgroundPaused } = mediaLibrary.snapshot
      const issues = issueCounts(counts)
      if (error)
        return { kind: 'waiting', icon: I.TOAST_WARNING, title: '影库同步遇到问题', description: error.message } as const
      if (backgroundPaused && (counts.pending || counts.pendingRetry))
        return { kind: 'waiting', icon: I.PAUSE, title: '后台匹配已暂停', description: '可在扫描管理中继续匹配。' } as const
      return {
        kind: 'empty',
        icon: I.LIBRARY_FOLDER,
        title: issues.total ? '有视频尚未匹配' : counts.presentFiles ? '暂无已匹配影片' : '所选范围内没有视频',
        description: issues.total
          ? '可搜索文件名定位视频，或打开待处理记录查看原因和可用操作。'
          : counts.presentFiles ? '可搜索文件名定位视频。' : '添加视频后，可在更多选项中更新影库。',
      } as const
    })
    const onboardingMode = computed(() => homeState.value.kind === 'onboarding')
    const loadingHome = computed(() => homeState.value.kind === 'loading')
    const revealOnLoad = !data.films.length
    const profileSource = computed(() => typeof route.query.profileFrom === 'string' ? route.query.profileFrom : undefined)
    const history = libraryVisitHistory(router)
    const viewIdentity = () => JSON.stringify([mediaLibrary.snapshot.uid, history?.active.value?.id ?? libraryVisitKey(route)])
    const stableShelf = (source: () => LibraryFilm[], restore?: 'picks' | 'recent', limit?: number) =>
      stableFilms(source, () => scanning.value, viewIdentity, limit, () => {
        const home = history?.active.value?.position?.home
        return restore && home && home.uid === mediaLibrary.snapshot.uid ? home[restore] : undefined
      })
    const recentFavorites = stableShelf(() => favoriteList.value)
    const sortedFilms = stableShelf(() => sortLibraryFilms(data.films, sort.value), 'recent')
    const highRated = stableShelf(() => highRatedFilms(data.films))
    const seriesListing = computed(() => {
      const key = route.query.seriesFor
      if (!profileSource.value || typeof key !== 'string')
        return
      const film = data.findFilm(key)
      if (film)
        return detailSeries(film, data.films, !data.indexPending && !data.error)
    })
    const listSource = computed(() => {
      if (profileSource.value && typeof route.query.seriesFor === 'string')
        return seriesListing.value?.localFilms ?? []
      if (favoritesView.value)
        return categoryFilms.value.filter(film => favoriteFiles.value.has(film.mediaKey))
      if (viewAllRail.value === 'top')
        return highRatedFilms(categoryFilms.value)
      return categoryFilms.value
    })
    const searchFilms = computed(() => query.value.trim()
      ? filterLibraryFilms(listSource.value, {
          query: query.value,
          category: category.value,
          genre: 'all',
          tag: 'all',
        }, 'added', data.tagsById)
      : listSource.value)
    const genre = computed(() => {
      const value = routeState.value.genre
      // 题材是否有效取决于当前列表，换关键词导致的零命中不能取消已选题材。
      return value !== 'all' && listSource.value.some(film => film.genres.includes(value)) ? value : 'all'
    })
    const filtersActive = computed(() => Boolean(profileSource.value) || hasActiveLibraryFilter({
      query: query.value,
      category: category.value,
      genre: genre.value,
      tag: tag.value,
      refinements: routeState.value.refinements,
    }))
    watch(() => homeState.value.kind === 'films' && !scanning.value && !data.refreshing
      && favoritesView.value, (ready) => {
      if (ready)
        void data.refreshFavorites()
    }, { immediate: true })

    const quickGenres = computed(() => {
      const available = availableGenres(searchFilms.value, tag.value, routeState.value.refinements)
      if (genre.value !== 'all')
        available.add(genre.value)
      return [
        { value: 'all', label: '全部' },
        ...[...orderedGenres(available)].map(value => ({ value, label: value })),
      ]
    })
    const visibleFilms = computed(() => {
      // 默认搜索结果与题材候选共用一次匹配。
      if (query.value.trim() && sort.value === 'added' && genre.value === 'all' && tag.value === 'all' && !routeState.value.refinements)
        return searchFilms.value
      return filterLibraryFilms(listSource.value, {
        query: query.value,
        category: category.value,
        genre: genre.value,
        tag: tag.value,
        refinements: routeState.value.refinements,
      }, sort.value, data.tagsById)
    })
    const heroList = stableShelf(() => heroCandidates(data.films, data.films.length), 'picks', 3)
    const activeHero = computed(() => heroList.value.find(film => film.mediaKey === libraryUi.heroId) ?? heroList.value[0])
    const showHero = computed(() => homeState.value.kind === 'films' && !filtersActive.value && !viewAllRail.value && heroList.value.length > 0)
    const loadingHero = computed(() => loadingHome.value && !profileSource.value && !viewAllRail.value && !hasActiveLibraryFilter(routeState.value))
    const continueWatching = stableShelf(() => continueWatchingFilms(data.films))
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
      if (favoritesView.value || viewAllRail.value === 'top')
        return visibleFilms.value
      if (viewAllRail.value === 'cw')
        return continueWatching.value
      if (viewAllRail.value === 'all')
        return sortedFilms.value
      return []
    })
    const hasListBack = computed(() => Boolean(profileSource.value || query.value.trim() || (viewAllRail.value && !favoritesView.value)))
    const listing = computed(() => !!viewAllRail.value || filtersActive.value)
    const activeGridFilms = stableShelf(() => filtersActive.value ? visibleFilms.value : viewAllFilms.value)
    const waitingForHistory = computed(() => viewAllRail.value === 'cw' && !filtersActive.value
      && !continueWatching.value.length && !data.recentError && (scanning.value || (!data.initialized && data.refreshing)))
    const position = useLibraryPosition(
      () => !loadingHome.value && !waitingForHistory.value && ((!favoritesView.value && tag.value === 'all') || activeGridFilms.value.length > 0 || !labelsPending.value),
      {
        active: () => listing.value,
        mode: useDriveListMode(),
        size: useFilePageSize(),
        films: () => activeGridFilms.value,
        reloadUid: () => homeState.value.kind === 'films' ? mediaLibrary.snapshot.uid : undefined,
      },
    )
    useLibraryTaskInsets(position.scroll, filtersRef)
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

    const toolbarMode = computed(() => onboardingMode.value ? 'onboarding' : 'home')
    const toolbar = ref<InstanceType<typeof LibraryToolbar>>()
    const { height: filterTop } = useElementSize(toolbar, undefined, { box: 'border-box' })
    const { height: filterHeight } = useElementSize(filtersRef, undefined, { box: 'border-box' })
    // 动画期间只更新滚动容器，避免每帧让整页海报继承新的高度变量。
    watch([position.scroll, filterTop, filterHeight, listing], ([scroll, top, height, isListing]) => {
      if (scroll)
        scroll.style.scrollPaddingTop = `${top + (isListing ? height : 0)}px`
      position.realign()
    }, { flush: 'post' })

    const categoryLabel = computed(() => category.value === 'tv' ? '电视剧' : category.value === 'anime' ? '动漫' : categories.value.find(option => option.value === category.value)?.label ?? '全部')
    const tagLabel = computed(() => {
      if (tag.value === 'all')
        return '全部'
      const matched = tags.value.find(option => option.value === tag.value)?.label
      if (matched)
        return matched
      return data.tagsById[tag.value]?.name ?? '所选标签'
    })

    watch(enabled, (value) => {
      if (value)
        scrollToTop()
      else
        closeLibraryOnboardingPreview()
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
        void openLibraryRouteViewAll(router, railId)
      }
    }

    function closeViewAll() {
      void closeLibraryRouteViewAll(router)
    }

    let quickGenreScroll: { value: string, left: number } | undefined

    async function pickQuickGenre(value: string, left?: number) {
      const snapshot = left === undefined ? undefined : { value, left }
      quickGenreScroll = snapshot
      await setLibraryRouteFilter(router, { genre: value }, { keepView: true })
      await nextTick()
      if (quickGenreScroll === snapshot)
        quickGenreScroll = undefined
      if (document.activeElement === document.body)
        filtersRef.value?.querySelector<HTMLButtonElement>('[data-genre][aria-pressed="true"]')?.focus({ preventScroll: true })
    }

    const actorLabels = computed(() => {
      const labels = new Map<string, string>()
      for (const film of categoryFilms.value) {
        for (const option of profileValues(film, 'actor'))
          labels.set(option.value, option.label)
      }
      return labels
    })

    function selectedLabel(field: ProfileField | 'tag', value: string) {
      if (field === 'tag')
        return value === tag.value ? tagLabel.value : data.tagsById[value]?.name ?? '所选标签'
      if (field === 'actor')
        return actorLabels.value.get(value) ?? '所选演员'
      return profileValueLabel(field, value)
    }

    const appliedChips = computed(() => {
      const chips: Array<{ key: string, label: string, clear: () => Promise<void> }> = []
      const refinements = routeState.value.refinements
      if (refinements?.genres?.length) {
        chips.push({
          key: 'genres',
          label: refinements.genres.join(refinements.genreMatch === 'all' ? ' 且 ' : ' 或 '),
          clear: () => pickQuickGenre('all'),
        })
      }
      for (const field of LIBRARY_PROFILE_FIELDS) {
        const values = refinements?.[field] ?? []
        if (!values.length)
          continue
        const labels = values.map(value => selectedLabel(field, value))
        chips.push({
          key: field,
          label: labels.join('、'),
          clear: () => setLibraryRouteFilter(router, { refinements: { ...refinements, [field]: undefined } }, { keepView: true }),
        })
      }
      if (tag.value !== 'all')
        chips.push({ key: 'tag', label: tagLabel.value, clear: () => setLibraryRouteFilter(router, { tag: 'all' }, { keepView: true }) })
      return chips
    })

    function renderFilterChips() {
      const chips = appliedChips.value
      if (!chips.length)
        return
      return (
        <div class="empty-chips lib-applied-filters" aria-label="当前筛选条件">
          {chips.map((chip, index) => (
            <button
              type="button"
              key={chip.key}
              class="empty-chip"
              data-action="lib-chip-clear"
              data-chip={chip.key}
              aria-label={`移除筛选条件：${chip.label}`}
              title={chip.label}
              onClick={async () => {
                await chip.clear()
                await nextTick()
                if (document.activeElement === document.body)
                  focusAfterFilterRemoval(index)
              }}
            >
              <span>{chip.label}</span>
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
      focusAfterFilterRemoval()
    }

    function focusAfterFilterRemoval(index?: number) {
      const filters = filtersRef.value
      if (index !== undefined) {
        const chips = filters?.querySelectorAll<HTMLButtonElement>('[data-chip]')
        if (chips?.length) {
          chips[Math.min(index, chips.length - 1)]?.focus()
          return
        }
      }
      const target = filters?.querySelector<HTMLButtonElement>(index === undefined ? '[data-genre="all"]' : '.lib-list-filter-trigger')
      if (target)
        target.focus({ preventScroll: true })
      else if (query.value.trim())
        position.scroll.value?.closest('.lib-page')?.querySelector<HTMLInputElement>('#libSearchInput')?.focus({ preventScroll: true })
      else
        focusNavigation()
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
        <LibraryEmptyState class="lib-list-empty" style={{ '--lib-filters-height': `${filterHeight.value}px` }} data-app-lib-empty="" data-empty-kind={kind} icon={icon} title={title} description={description}>
          <button type="button" class="lib-list-empty__action" onClick={action}>{label}</button>
        </LibraryEmptyState>
      )
    }

    function renderListEmpty() {
      if (favoritesView.value && !listSource.value.length)
        return renderEmptyState(I.STAR, 'favorites', '还没有收藏', '可在影片详情的文件管理菜单中收藏影片。', '浏览影库', browseLibrary)
      if (routeState.value.genre !== 'all' || tag.value !== 'all' || routeState.value.refinements)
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
        films: () => searchFilms.value,
        labels: () => data.tagsById,
        selectedLabel,
        category: category.value,
        initial: { genre: genre.value, tag: tag.value, refinements: routeState.value.refinements },
        apply: (selection) => {
          if (route.fullPath === source)
            navigation = setLibraryRouteFilter(router, selection, { keepView: true })
        },
      })
      /** 浏览器后退可以直接离开列表。此时旧筛选框的确认操作已经失效。 */
      const stop = router.afterEach((to, _from, failure) => {
        if (!failure && !navigation && to.fullPath !== source)
          dialog.close()
      })
      void dialog.closed.finally(stop).then(async () => {
        if (!navigation)
          return
        await navigation
        await nextTick()
        if (document.activeElement === document.body)
          filtersRef.value?.querySelector<HTMLButtonElement>('.lib-list-filter-trigger')?.focus({ preventScroll: true })
      }).catch(() => {})
    }

    function renderListFilters() {
      const search = Boolean(query.value.trim())
      const count = activeGridFilms.value.length
      const title = seriesListing.value?.title ?? (search ? '搜索结果' : viewAllRail.value ? viewAllTitle.value : category.value === 'all' ? '筛选结果' : categoryLabel.value)
      const back = hasListBack.value
      const source = resolveLibraryReturnPath(router, profileSource.value || (search && route.query.searchFrom))
      const fields = routeState.value.refinements
      const selectedGenres = fields?.genres?.length ?? 0
      const badge = LIBRARY_PROFILE_FIELDS.filter(field => fields?.[field]?.length).length + Number(tag.value !== 'all') + (selectedGenres > 1 ? selectedGenres : 0)
      const showTools = viewAllRail.value !== 'cw' && Boolean(searchFilms.value.length || badge || selectedGenres || genre.value !== 'all')
      return (
        <section class={['lib-filters lib-list-filters', showTools && !back && 'lib-list-filters--collapsible']} aria-label="影库筛选" ref={filtersRef}>
          <div class="lib-result-head">
            {back && (
              <button
                type="button"
                data-action="back-home"
                class="lib-list-back"
                aria-label={source && router.resolve(source).name === 'library-film' ? '返回影片详情' : '返回影库'}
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
                ? `${seriesListing.value.inventory} · 筛选出 ${count} 部`
                : search && fileSearch.fileCount.value
                  ? [count ? `${count} 部` : '', `${fileSearch.fileCount.value} 个文件`].filter(Boolean).join(' · ')
                  : viewAllRail.value === 'all' && !filtersActive.value ? `${mediaLibrary.snapshot.counts.matched} 个视频匹配到 ${count} 部影片` : `${count} 部`}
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
            <LibraryGenreBar
              scroll={position.scroll.value ?? undefined}
              options={quickGenres.value}
              selected={selectedGenres ? undefined : genre.value}
              initialScrollLeft={quickGenreScroll?.value === genre.value ? quickGenreScroll?.left : undefined}
              onSelect={pickQuickGenre}
            />
          )}
          {renderFilterChips()}
        </section>
      )
    }

    function selectHero(key: string) {
      libraryUi.heroId = key
    }

    function renderHeroArea() {
      if (!showHero.value)
        return null
      const film = activeHero.value
      if (!film)
        return null
      return (
        <div class={['hero-wrap lib-home-ready', revealOnLoad && 'lib-home-reveal']}>
          <LibraryHero
            film={film}
            picks={heroList.value}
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

          <div ref={gridRef} class="lib-poster-grid" data-app-lib-result-grid="">
            {(!loadingBatch.value || infinite.value) && windowedFilms.value.map(film => (
              <FilmPosterCard
                key={film.mediaKey}
                film={film}
                onOpen={openFilm}
                onPlay={playFilm}
              />
            ))}
            {loadingBatch.value && <PosterSkeletons count={Math.min(16, position.size.value)} />}
          </div>
          {infinite.value && (
            <div ref={sentinel} role="status" aria-label="影片加载状态" aria-live="polite" class="ui-text-muted flex h-16 items-center justify-center text-xs">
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

    function renderIssues(empty = false) {
      const { total, automatic } = issueCounts(mediaLibrary.snapshot.counts)
      if (!total)
        return null
      return (
        <button
          type="button"
          class={empty ? 'lib-list-empty__action' : 'lib-sec-more lib-issues-link'}
          data-library-issues=""
          onClick={(event) => {
            mediaLibrary.returnFocusTarget = event.currentTarget as HTMLElement
            void router.push({ query: { ...route.query, panel: 'results', panelTab: 'issues' } })
          }}
        >
          {`${total} 项待处理`}
          {automatic > 0 && ` · ${automatic} 项等待重试`}
          <Icon name={I.CHEVRON_RIGHT} size="xs" aria-hidden="true" />
        </button>
      )
    }

    function renderNotices() {
      return (
        <>
          {favoritesView.value && data.favoritesError && (
            <div class="lib-banner lib-banner--error" role="status" data-app-lib-favorites-error="">
              <span class="lib-banner__title">{data.favoritesError}</span>
              {data.canRetryFavorites && <button type="button" class="lib-banner__btn" onClick={() => void data.refreshFavorites()}>重试</button>}
            </div>
          )}
          {labelsFailed.value && (
            <div class="lib-banner lib-banner--error" role="status" data-app-lib-labels-error="">
              <div class="lib-banner__main">
                <span class="lib-banner__title">部分网盘标签加载失败</span>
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
      if (state.kind === 'loading')
        return loadingHero.value ? <ShelfSkeleton /> : <GridSkeleton history={viewAllRail.value === 'cw'} back={hasListBack.value} />
      if (state.kind === 'matching')
        return null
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
      if (state.kind !== 'empty' && state.kind !== 'waiting')
        return null
      return (
        <LibraryEmptyState data-app-lib-empty="" data-empty-kind={state.kind} icon={state.icon} title={state.title} description={state.description}>
          {renderIssues(true)}
          <button type="button" class="lib-list-empty__action" onClick={event => mediaLibrary.openPanel(state.kind === 'empty' ? 'scope' : 'home', event.currentTarget as HTMLElement)}>
            {state.kind === 'empty' ? '检查扫描范围' : '打开扫描管理'}
          </button>
        </LibraryEmptyState>
      )
    }

    function renderContent() {
      if (homeState.value.kind !== 'films')
        return renderLibraryResult()
      if (favoritesView.value && !listSource.value.length) {
        if (data.favoritesLoading)
          return <GridSkeleton history={false} back={false} />
        if (data.favoritesError)
          return null
      }
      const needsLabels = tag.value !== 'all' || favoritesView.value
      const waitingForAliases = needsPortraitAliases.value && data.portraitAliasesLoading
      if (listing.value && !activeGridFilms.value.length && (waitingForAliases || waitingForHistory.value || (needsLabels && labelsPending.value)))
        return <GridSkeleton history={viewAllRail.value === 'cw'} back={hasListBack.value} />
      if (listing.value && !activeGridFilms.value.length && ((needsLabels && labelsFailed.value) || (viewAllRail.value === 'cw' && data.recentError)))
        return null
      if (filtersActive.value) {
        return (
          <section class="lib-results">
            {renderListFilters()}
            {fileSearch.render()}
            {query.value && visibleFilms.value.length > 0 && <h3 class="lib-file-section-title">{`已匹配影片 · ${visibleFilms.value.length}`}</h3>}
            {visibleFilms.value.length
              ? renderGrid()
              : fileSearch.hasResults.value ? null : renderListEmpty()}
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
            v-slots={{ tools: () => renderIssues() }}
            films={sortedFilms.value}
            total={data.preview?.total}
            limit={LIBRARY_RAIL_PREVIEW_LIMIT}
            onOpen={openFilm}
            onPlay={playFilm}
            onViewAll={openViewAll}
          />
          <LibraryRail
            railId="favorites"
            title="最近收藏"
            films={recentFavorites.value}
            total={data.favoriteTotal || undefined}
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
              total={data.preview?.highRated}
              limit={LIBRARY_RAIL_PREVIEW_LIMIT}
              onOpen={openFilm}
              onPlay={playFilm}
              onViewAll={openViewAll}
            />
          )}
        </>
      )
    }

    return () => (
      <Main data-library-main="" class="relative h-dvh min-h-0 overflow-hidden">
        <div class={['lib-page', listing.value && 'lib-page--listing']} data-app-library-home="">
          <LibraryToolbar
            featured={showHero.value || loadingHero.value}
            v-slots={{ navigation: () => <LibraryCategoryNav onReselect={scrollToTop} /> }}
            key={toolbarMode.value}
            ref={toolbar}
            mode={toolbarMode.value}
            pending={loadingHome.value && !enabled.value}
            scroll={position.scroll.value ?? undefined}
            filters={filtersRef.value ?? undefined}
            restoreTop={position.restoreTop.value}
          />
          {homeState.value.kind === 'films' && !data.indexReading && data.error && requestedBatch.value === undefined && (
            <div class="lib-refresh-note" data-app-lib-error-banner="" role="status">
              <span title={data.error}>{`影库刷新失败：${data.error}`}</span>
              <button type="button" class="lib-banner__btn" data-action="retry-library" onClick={data.retryHome}>重试</button>
            </div>
          )}
          <div
            ref={position.scroll}
            class={['lib-page__scroll', showDock.value && 'lib-page__scroll--with-dock']}
            style={{
              '--lib-filters-top': showHero.value ? undefined : `${filterTop.value}px`,
              'visibility': position.restoring.value ? 'hidden' : undefined,
            }}
            aria-busy={loadingHome.value || waitingForHistory.value || loadingBatch.value}
            data-app-library-scroll=""
          >
            {onboardingMode.value
              ? <LibraryOnboarding preview={onboardingPreview.value} />
              : (
                  <div class={['lib-page__body', (showHero.value || loadingHero.value) && 'lib-front']}>
                    {loadingHero.value ? <HeroSkeleton /> : renderHeroArea()}
                    <div class={['lib-content', listing.value ? 'lib-content--listing' : !showHero.value && !loadingHero.value && 'lib-content--shelves']}>
                      {renderNotices()}
                      <div key={position.scrollKey.value} class={homeState.value.kind === 'films' && revealOnLoad && 'lib-home-reveal'}>
                        {renderContent()}
                      </div>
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
