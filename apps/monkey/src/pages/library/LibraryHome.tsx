import type { LibraryFilm } from './model'
import { onClickOutside, useEventListener } from '@vueuse/core'
import { computed, defineComponent, nextTick, onBeforeUnmount, onMounted, ref, Transition, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Main } from '@/components'
import { I, Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { FilmPosterCard } from './components/FilmCard'
import LibraryOnboarding from './components/LibraryOnboarding'
import LibraryRail from './components/LibraryRail'
import LibraryToolbar from './components/LibraryToolbar'
import { heroPalette } from './heroPalette'
import { focusOpenListbox, handleListboxMenuKeydown, handleListboxTriggerKeydown, restoreListboxTriggerSoon } from './listboxKeyboard'
import {
  continueWatchingFilms,
  filmDisplayTitle,
  filterLibraryFilms,
  formatRating,
  formatRuntime,
  categoryOptions as getCategoryOptions,
  genreOptions as getGenreOptions,
  tagOptions as getTagOptions,
  hasActiveLibraryFilter,
  heroCandidates,
  highRatedFilms,
  resolveLibraryPlayback,
  sortLibraryFilms,
} from './model'
import { playLibraryFilm } from './playback'
import {
  clearLibraryRouteFilters,
  closeLibraryRouteViewAll,
  openLibraryRouteViewAll,
  readLibraryRouteState,
  setLibraryRouteFilter,
} from './routeState'
import { closeLibraryOnboardingPreview, libraryUi } from './state'
import { useLibraryDataStore } from './store'

type FilterMenu = 'cat' | 'genre' | 'tag'

export const LIBRARY_GRID_PAGE_SIZE = 48
export const LIBRARY_RAIL_PREVIEW_LIMIT = 20
const FOLDER_CARD_LIMIT = 6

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
    const filterMenu = ref<FilterMenu | null>(null)
    const filtersRef = ref<HTMLElement | null>(null)
    const resultLimit = ref(LIBRARY_GRID_PAGE_SIZE)
    const foldersExpanded = ref(false)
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
    const filmFolderCids = computed(() => {
      const cids = new Set<string>()
      for (const film of data.films) {
        for (const version of film.versions) {
          if (!data.needsFolderLabels(version))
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
    const genres = computed(() => getGenreOptions(data.films))
    const tags = computed(() => getTagOptions(data.films, data.tagsById))
    const labelsFailed = computed(() => filmFolderCids.value
      .some(cid => data.labelFolderStates[cid] === 'error'))
    const query = computed(() => routeState.value.query)
    const category = computed(() => routeState.value.category)
    const genre = computed(() => {
      const value = routeState.value.genre
      return value !== 'all' && genres.value.some(option => option.value === value) ? value : 'all'
    })
    const tag = computed(() => {
      const value = routeState.value.tag
      if (value === 'all')
        return 'all'
      if (tags.value.some(option => option.value === value))
        return value
      return labelsPending.value || labelsFailed.value || scanning.value || !data.initialized ? value : 'all'
    })
    const sort = computed(() => routeState.value.sort)
    const viewAllRail = computed(() => routeState.value.view)

    onMounted(() => {
      void data.ensureLoaded()
    })

    const onboardingPreview = computed(() => enabled.value && libraryUi.onboardingPreview)
    const onboardingMode = computed(() => !enabled.value || onboardingPreview.value)
    const scanPercent = computed(() => matchingPercent(mediaLibrary.snapshot, mediaLibrary.percent))
    const filtersActive = computed(() => hasActiveLibraryFilter({
      query: query.value,
      category: category.value,
      genre: genre.value,
      tag: tag.value,
    }))
    const sortedFilms = computed(() => sortLibraryFilms(data.films, sort.value))
    const emptyPosters = computed(() => {
      const urls = sortedFilms.value
        .map(film => film.posterUrl || film.backdropUrl)
        .filter((url): url is string => Boolean(url))
      return [0, 1, 2].map(index => urls.length ? urls[index % urls.length] : undefined)
    })
    const visibleFilms = computed(() => filterLibraryFilms(data.films, {
      query: query.value,
      category: category.value,
      genre: genre.value,
      tag: tag.value,
    }, sort.value, data.tagsById))
    const heroList = computed(() => heroCandidates(data.films, 3))
    const activeHero = computed(() => heroList.value.find(film => film.mediaKey === libraryUi.heroId) ?? heroList.value[0])
    const showHero = computed(() => !scanning.value && !filtersActive.value && !viewAllRail.value && heroList.value.length > 0)
    const continueWatching = computed(() => continueWatchingFilms(data.films))
    const highRated = computed(() => highRatedFilms(data.films))
    const showTopRail = computed(() => sort.value !== 'rating' && highRated.value.length > 0)
    const allRailTitle = computed(() => sort.value === 'added' ? '最近加入' : '全部影片')
    const viewAllTitle = computed(() => {
      if (viewAllRail.value === 'cw')
        return '继续观看'
      if (viewAllRail.value === 'top')
        return '高分推荐'
      return allRailTitle.value
    })
    const viewAllFilms = computed(() => {
      if (viewAllRail.value === 'cw')
        return continueWatching.value
      if (viewAllRail.value === 'top')
        return highRated.value
      if (viewAllRail.value === 'all')
        return sortedFilms.value
      return []
    })
    const activeGridFilms = computed(() => filtersActive.value ? visibleFilms.value : viewAllFilms.value)
    const windowedFilms = computed(() => activeGridFilms.value.slice(0, resultLimit.value))
    const hasMoreGrid = computed(() => activeGridFilms.value.length > windowedFilms.value.length)
    const folderSummaries = computed(() => data.folderSummaries ?? [])
    const visibleFolders = computed(() => (
      foldersExpanded.value ? folderSummaries.value : folderSummaries.value.slice(0, FOLDER_CARD_LIMIT)
    ))
    const hasMoreFolders = computed(() => folderSummaries.value.length > FOLDER_CARD_LIMIT)
    const immersiveFlow = computed(() => libraryUi.immersive && !showHero.value)

    const categoryLabel = computed(() => categories.value.find(option => option.value === category.value)?.label ?? '全部')
    const genreLabel = computed(() => genre.value === 'all' ? '全部' : genre.value)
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

    watch(
      () => [routeState.value.query, routeState.value.category, routeState.value.genre, routeState.value.tag, routeState.value.sort, routeState.value.view].join('\u0000'),
      () => {
        resultLimit.value = LIBRARY_GRID_PAGE_SIZE
      },
    )

    onBeforeUnmount(() => {
      closeLibraryOnboardingPreview()
    })

    watch(
      [
        () => visibleFolders.value.map(folder => `${folder.cid}:${folder.matchedCount > 0 ? 1 : 0}`).join(','),
        scanning,
        enabled,
      ],
      () => {
        if (!enabled.value || scanning.value)
          return
        const namedCids = visibleFolders.value.map(folder => folder.cid).filter(Boolean)
        if (namedCids.length)
          void data.ensureFolderNames(namedCids).catch(() => {})
      },
      { immediate: true },
    )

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

    watch(folderSummaries, () => {
      if (!hasMoreFolders.value)
        foldersExpanded.value = false
    })

    function openFilm(film: LibraryFilm) {
      void router.push({
        name: 'library-film',
        params: { mediaKey: film.mediaKey },
        query: { from: route.fullPath },
      }).catch(() => {})
    }

    function playFilm(film: LibraryFilm) {
      playLibraryFilm(router, film, true)
    }

    function openFolder(cid: string) {
      const path = cid === '0' ? '/drive' : `/drive/${cid}`
      void router.push({
        path,
        query: { from: 'library', return: route.fullPath },
      }).catch(() => {})
    }

    function openViewAll(railId: string) {
      if (railId === 'cw' || railId === 'all' || railId === 'top') {
        filterMenu.value = null
        void openLibraryRouteViewAll(router, railId)
      }
    }

    function closeViewAll() {
      void closeLibraryRouteViewAll(router)
    }

    function loadMoreResults() {
      if (hasMoreGrid.value)
        resultLimit.value += LIBRARY_GRID_PAGE_SIZE
    }

    function toggleFilterMenu(menu: FilterMenu) {
      filterMenu.value = filterMenu.value === menu ? null : menu
    }

    function pickFilter(menu: FilterMenu, value: string) {
      filterMenu.value = null
      const patch = menu === 'cat'
        ? { category: value }
        : menu === 'genre'
          ? { genre: value }
          : { tag: value }
      void setLibraryRouteFilter(router, patch)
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

    function activeFilterChips() {
      const chips: Array<{ key: string, label: string, clear: () => void }> = []
      const trimmedQuery = query.value.trim()
      if (trimmedQuery)
        chips.push({ key: 'query', label: `搜索：${trimmedQuery}`, clear: () => { void setLibraryRouteFilter(router, { query: '' }) } })
      if (category.value !== 'all')
        chips.push({ key: 'cat', label: `分类：${categoryLabel.value}`, clear: () => { void setLibraryRouteFilter(router, { category: 'all' }) } })
      if (genre.value !== 'all')
        chips.push({ key: 'genre', label: `类型：${genreLabel.value}`, clear: () => { void setLibraryRouteFilter(router, { genre: 'all' }) } })
      if (tag.value !== 'all')
        chips.push({ key: 'tag', label: `标签：${tagLabel.value}`, clear: () => { void setLibraryRouteFilter(router, { tag: 'all' }) } })
      return chips
    }

    function renderEmptyState() {
      const chips = activeFilterChips()
      return (
        <div class="lib-empty-state" data-app-lib-empty="" data-empty-kind="filter">
          <div class="empty-art" aria-hidden="true">
            <div class="empty-art__glow" />
            <div class="empty-art__cards">
              {emptyPosters.value.map((url, index) => (
                <span class={`empty-poster empty-poster--${index === 0 ? 'a' : index === 1 ? 'b' : 'c'}`} key={index}>
                  {url && <img src={url} alt="" loading="lazy" decoding="async" draggable={false} />}
                </span>
              ))}
            </div>
            <div class="empty-art__icon">
              <Icon name={I.SEARCH_EMPTY} size="lg" aria-hidden="true" />
            </div>
          </div>
          <div class="empty-copy">
            <span class="empty-eyebrow">筛选结果</span>
            <h3>没有符合条件的影片</h3>
            <p>当前筛选条件下暂时没有匹配的影片。可以清除筛选，或换一个关键词再找找。</p>
          </div>
          {chips.length > 0 && (
            <div class="empty-chips" aria-label="当前筛选条件">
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
            </div>
          )}
          <div class="empty-actions">
            <button type="button" class="lib-btn lib-btn--primary" data-action="clear-filters" onClick={() => void clearLibraryRouteFilters(router)}>
              清除筛选
            </button>
          </div>
        </div>
      )
    }

    function renderFilters() {
      return (
        <section class="lib-filters" aria-label="影库筛选" ref={filtersRef}>
          <div class="lib-flt-row">
            {renderFilterMenu('cat', '分类', categoryLabel.value, category.value !== 'all', category.value, categories.value, '按分类筛选')}
            {renderFilterMenu('genre', '类型', genreLabel.value, genre.value !== 'all', genre.value, genres.value, '按类型筛选')}
            {renderFilterMenu('tag', '115 标签', tagLabel.value, tag.value !== 'all', tag.value, tags.value, '按 115 标签筛选')}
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
            <button type="button" class="lib-banner__btn" onClick={() => mediaLibrary.openPanel('home')}>
              查看进度
            </button>
          </div>
        </div>
      )
    }

    function heroAmbientStyle(film: LibraryFilm) {
      const palette = heroPalette(film)
      const backdrop = film.backdropUrl || film.posterUrl
      return {
        '--glow-a': palette.a,
        '--glow-b': palette.b,
        '--glow-c': palette.c,
        '--glow-a-pos': palette.aPos,
        '--glow-b-pos': palette.bPos,
        ...(backdrop ? { '--hero-art': `url("${backdrop}")` } : {}),
      }
    }

    function renderHeroArea() {
      const film = activeHero.value
      if (!showHero.value || !film)
        return null
      return (
        <div class="hero-wrap">
          {renderHero(film)}
          <Transition name="lib-hero-crossfade">
            <div
              key={film.mediaKey}
              class="lib-hero__ambient"
              style={heroAmbientStyle(film)}
              aria-hidden="true"
            />
          </Transition>
        </div>
      )
    }

    function renderHero(film: LibraryFilm) {
      const picks = heroList.value
      const backdrop = film.backdropUrl || film.posterUrl
      const runtime = formatRuntime(film.durationSec)
      const playback = resolveLibraryPlayback(film)
      const progress = playback?.progress
      return (
        <section class="lib-hero" data-app-lib-hero="" data-hero-film={film.mediaKey}>
          <Transition name="lib-hero-crossfade">
            <div
              key={film.mediaKey}
              class="lib-hero__bg"
              style={backdrop ? { backgroundImage: `url("${backdrop}")` } : undefined}
              aria-hidden="true"
            />
          </Transition>
          <div class="lib-hero__shade" aria-hidden="true" />
          {progress && (
            <span class="lib-hero__prog" aria-hidden="true">
              <i style={{ width: `${progress.percent}%` }} />
            </span>
          )}
          <div class="lib-hero__body">
            <div class="lib-hero__kicker">
              <span>
                {film.code ? <span class="lib-hero__code">{film.code}</span> : film.categoryLabel}
                {film.ratingSource ? ` · ${film.ratingSource}` : ''}
              </span>
              <i aria-hidden="true" />
              <span>本期主推</span>
            </div>
            <h1>{filmDisplayTitle(film)}</h1>
            <div class="lib-hero__meta">
              {film.year && <span>{film.year}</span>}
              {runtime && (
                <>
                  <i class="lib-dot-sep" aria-hidden="true" />
                  <span>{runtime}</span>
                </>
              )}
              {film.genres.length > 0 && (
                <>
                  <i class="lib-dot-sep" aria-hidden="true" />
                  <span>{film.genres.slice(0, 3).join(' / ')}</span>
                </>
              )}
              {film.rating !== undefined && (
                <>
                  <i class="lib-dot-sep" aria-hidden="true" />
                  <span class="lib-hero__rate">{`${formatRating(film.rating)} 分`}</span>
                </>
              )}
              {film.originalTitle && (
                <>
                  <i class="lib-dot-sep" aria-hidden="true" />
                  <span class="lib-hero__original">{film.originalTitle}</span>
                </>
              )}
            </div>
            {film.plot && <p class="lib-hero__syn">{film.plot}</p>}
            <div class="lib-hero__actions">
              <button
                type="button"
                class="lib-btn lib-btn--hero"
                data-action="hero-play"
                disabled={!playback}
                title={!playback ? '暂无可播放版本' : undefined}
                onClick={() => playFilm(film)}
              >
                <Icon name={I.PLAY} size="sm" aria-hidden="true" />
                {progress ? `继续播放 ${progress.percent}%` : '立即播放'}
              </button>
              <button
                type="button"
                class="lib-btn lib-btn--ghost"
                data-action="hero-detail"
                onClick={() => openFilm(film)}
              >
                查看详情
                <Icon name={I.CHEVRON_RIGHT} size="xs" aria-hidden="true" />
              </button>
            </div>
          </div>
          {picks.length > 1 && (
            <div class="lib-hero__picks" aria-label="主推影片">
              {picks.map(pick => (
                <button
                  type="button"
                  key={pick.mediaKey}
                  class={['lib-hero-pick', pick.mediaKey === film.mediaKey && 'is-on']}
                  data-action="hero-pick"
                  data-film={pick.mediaKey}
                  aria-label={pick.title}
                  aria-pressed={pick.mediaKey === film.mediaKey}
                  style={(pick.backdropUrl || pick.posterUrl) ? { backgroundImage: `url("${pick.backdropUrl || pick.posterUrl}")` } : undefined}
                  onClick={() => libraryUi.heroId = pick.mediaKey}
                >
                  <span>{pick.title}</span>
                </button>
              ))}
            </div>
          )}
        </section>
      )
    }

    function renderGrid() {
      const total = activeGridFilms.value.length
      const shown = windowedFilms.value.length
      return (
        <>
          <div class="lib-poster-grid">
            {windowedFilms.value.map(film => (
              <FilmPosterCard
                key={film.mediaKey}
                film={film}
                onOpen={openFilm}
                onPlay={playFilm}
              />
            ))}
          </div>
          {hasMoreGrid.value && (
            <div class="lib-grid-more">
              <button type="button" class="lib-btn lib-btn--soft" data-action="load-more-results" onClick={loadMoreResults}>
                {`加载更多（剩余 ${total - shown} 部）`}
              </button>
            </div>
          )}
        </>
      )
    }

    function renderNotices() {
      return (
        <>
          {data.error && data.films.length > 0 && (
            <div class="lib-banner lib-banner--error" data-app-lib-error-banner="">
              <div class="lib-banner__main">
                <span class="lib-banner__title">影库刷新失败</span>
                <span class="lib-banner__meta">{data.error}</span>
              </div>
              <div class="lib-banner__actions">
                <button type="button" class="lib-banner__btn" data-action="retry-library" onClick={() => void data.refresh()}>
                  重试
                </button>
              </div>
            </div>
          )}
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

    function renderErrorCard() {
      return (
        <div class="lib-empty-card lib-empty-card--error" data-app-lib-error="">
          <Icon name={I.MEDIA_LIBRARY} size="lg" aria-hidden="true" />
          <p>{data.error || '影库数据加载失败'}</p>
          <button type="button" class="lib-btn lib-btn--soft lib-btn--sm" data-action="retry-library" onClick={() => void data.refresh()}>
            重试
          </button>
        </div>
      )
    }

    function renderContent() {
      if (!data.initialized && data.loading) {
        return (
          <div class="lib-empty-card">
            <Icon name={I.MEDIA_LIBRARY} size="lg" aria-hidden="true" />
            <p>正在加载影库…</p>
          </div>
        )
      }
      if (data.error && !data.films.length)
        return renderErrorCard()
      if (tag.value !== 'all' && labelsPending.value) {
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
            <div class="lib-result-head">
              <h2>筛选结果</h2>
              <span class="lib-result-cnt">{`${visibleFilms.value.length} 部`}</span>
              {query.value.trim() && (
                <span class="lib-result-sub">{`搜索「${query.value.trim()}」`}</span>
              )}
            </div>
            {visibleFilms.value.length
              ? renderGrid()
              : renderEmptyState()}
          </section>
        )
      }
      if (viewAllRail.value) {
        return (
          <section class="lib-results lib-results--view-all" data-app-lib-view-all={viewAllRail.value}>
            <div class="lib-result-head">
              <h2>{viewAllTitle.value}</h2>
              <span class="lib-result-cnt">{`${viewAllFilms.value.length} 部`}</span>
              <button type="button" class="lib-btn lib-btn--soft lib-btn--sm" data-action="back-home" onClick={closeViewAll}>
                返回影库
              </button>
            </div>
            {viewAllFilms.value.length
              ? renderGrid()
              : (
                  <div class="lib-empty-card">
                    <p>没有符合条件的影片。</p>
                    <button type="button" class="lib-btn lib-btn--soft lib-btn--sm" data-action="back-home" onClick={closeViewAll}>
                      返回影库
                    </button>
                  </div>
                )}
          </section>
        )
      }
      const hasFilms = sortedFilms.value.length > 0
      return (
        <>
          {hasFilms && (
            <>
              <LibraryRail
                railId="cw"
                title="继续观看"
                films={continueWatching.value}
                kind="landscape"
                limit={LIBRARY_RAIL_PREVIEW_LIMIT}
                dragScroll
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
            </>
          )}
          {!hasFilms && (
            <div class="lib-empty-card" data-app-lib-empty="" data-empty-kind="library">
              <Icon name={I.MEDIA_LIBRARY} size="lg" aria-hidden="true" />
              <p>{scanning.value ? '正在扫描网盘，匹配到的影片会实时出现。' : '还没有匹配到影片。可以重新扫描或查看匹配记录。'}</p>
              <button type="button" class="lib-btn lib-btn--soft lib-btn--sm" onClick={() => mediaLibrary.openPanel(scanning.value ? 'home' : 'results')}>
                {scanning.value ? '查看扫描进度' : '打开影库面板'}
              </button>
            </div>
          )}
        </>
      )
    }

    function renderFolders() {
      if (!folderSummaries.value.length)
        return null
      return (
        <section class="lib-folders">
          <div class="lib-sec-head">
            <div class="lib-sec-head__lead">
              <h2>按网盘目录</h2>
              <span class="lib-sec-cnt">{`${folderSummaries.value.length} 个目录`}</span>
              <span class="lib-sec-sub">文件归文件夹管，影片归影库管，两边互通</span>
            </div>
            {hasMoreFolders.value && (
              <div class="lib-sec-head__tools">
                <button
                  type="button"
                  class="lib-btn lib-btn--soft lib-btn--sm"
                  data-action="toggle-folders"
                  aria-expanded={foldersExpanded.value}
                  onClick={() => { foldersExpanded.value = !foldersExpanded.value }}
                >
                  {foldersExpanded.value ? '收起目录' : `查看全部目录（共 ${folderSummaries.value.length} 个）`}
                </button>
              </div>
            )}
          </div>
          <div class="lib-folder-grid">
            {visibleFolders.value.map(folder => (
              <button
                type="button"
                key={folder.cid}
                class="lib-folder-card"
                data-action="open-folder"
                data-cid={folder.cid}
                onClick={() => openFolder(folder.cid)}
              >
                <span class="lib-folder-card__icon"><Icon name={I.LIBRARY_FOLDER} size="md" aria-hidden="true" /></span>
                <span class="lib-folder-card__body">
                  <span class="lib-folder-card__name">{data.folderNames[folder.cid] || (folder.cid === '0' ? '全部文件' : `目录 ${folder.cid}`)}</span>
                  <span class="lib-folder-card__meta">
                    {`${folder.filmKeys.length} 部影片 · ${folder.videoCount} 个视频`}
                  </span>
                </span>
                <Icon name={I.CHEVRON_RIGHT} size="sm" class="lib-folder-card__arrow" aria-hidden="true" />
              </button>
            ))}
          </div>
        </section>
      )
    }

    return () => (
      <Main class="relative h-dvh min-h-0 overflow-hidden">
        <div class={['lib-page', immersiveFlow.value && 'lib-page--immersive-flow']} data-app-library-home="">
          <LibraryToolbar mode={onboardingMode.value ? 'onboarding' : 'home'} />
          <div class="lib-page__scroll" data-app-library-scroll="">
            {onboardingMode.value
              ? <LibraryOnboarding preview={onboardingPreview.value} />
              : (
                  <div class="lib-page__body">
                    {renderHeroArea()}
                    <div class="lib-content">
                      {scanning.value && renderScanBanner()}
                      {renderNotices()}
                      {renderFilters()}
                      {renderContent()}
                      {renderFolders()}
                    </div>
                  </div>
                )}
          </div>
        </div>
      </Main>
    )
  },
})
