import type { LibraryFilm } from './model'
import { Button } from '@115master/ui'
import { computed, defineComponent, onMounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Main } from '@/components'
import { I, Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { FilmPosterCard } from './components/FilmCard'
import LibraryRail from './components/LibraryRail'
import LibraryToolbar from './components/LibraryToolbar'
import LibraryCinema from './LibraryCinema'
import {
  buildFolderSummaries,
  continueWatchingFilms,
  filterLibraryFilms,
  formatRating,
  formatRuntime,
  categoryOptions as getCategoryOptions,
  genreOptions as getGenreOptions,
  tagOptions as getTagOptions,
  hasActiveLibraryFilter,
  heroCandidates,
  highRatedFilms,
  librarySortLabel,
  resolveStartTime,
  sortLibraryFilms,
} from './model'
import { clearLibraryFilters, closeLibraryCinema, libraryUi, openLibraryCinema } from './state'
import { useLibraryDataStore } from './store'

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
    const mediaLibrary = useMediaLibraryStore()
    const data = useLibraryDataStore()

    onMounted(() => {
      void data.ensureLoaded()
    })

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
    const scanPercent = computed(() => matchingPercent(mediaLibrary.snapshot, mediaLibrary.percent))
    const pendingCount = computed(() => {
      const counts = mediaLibrary.snapshot.counts
      return counts.unmatched + counts.failed
    })
    const filtersActive = computed(() => hasActiveLibraryFilter({
      query: libraryUi.query,
      category: libraryUi.category,
      genre: libraryUi.genre,
      tag: libraryUi.tag,
    }))
    const sortedFilms = computed(() => sortLibraryFilms(data.films, libraryUi.sort))
    const visibleFilms = computed(() => filterLibraryFilms(data.films, {
      query: libraryUi.query,
      category: libraryUi.category,
      genre: libraryUi.genre,
      tag: libraryUi.tag,
    }, libraryUi.sort, data.tagsById))
    const heroList = computed(() => heroCandidates(data.films, 3))
    const activeHero = computed(() => heroList.value.find(film => film.mediaKey === libraryUi.heroId) ?? heroList.value[0])
    const showHero = computed(() => !scanning.value && !filtersActive.value && heroList.value.length > 0)
    const continueWatching = computed(() => continueWatchingFilms(data.films))
    const highRated = computed(() => highRatedFilms(data.films))
    const showTopRail = computed(() => libraryUi.sort !== 'rating' && highRated.value.length > 0)
    const allRailTitle = computed(() => libraryUi.sort === 'added' ? '最近加入' : '全部影片')
    const allRailSubtitle = computed(() => libraryUi.sort === 'added' ? '新加入的排在前面' : `当前排序 · ${librarySortLabel(libraryUi.sort)}`)
    const categories = computed(() => getCategoryOptions(data.films))
    const genres = computed(() => getGenreOptions(data.films))
    const tags = computed(() => getTagOptions(data.films, data.tagsById))
    const folderSummaries = computed(() => buildFolderSummaries(data.films, data.audits))

    watch(
      [
        () => folderSummaries.value.slice(0, 6).map(folder => folder.cid).join(','),
        () => folderSummaries.value.filter(folder => folder.matchedCount > 0).map(folder => folder.cid).join(','),
        scanning,
        enabled,
      ],
      () => {
        if (!enabled.value || scanning.value)
          return
        const namedCids = folderSummaries.value.slice(0, 6).map(folder => folder.cid).filter(Boolean)
        const labelCids = folderSummaries.value.filter(folder => folder.matchedCount > 0).map(folder => folder.cid).filter(Boolean)
        if (!namedCids.length && !labelCids.length)
          return
        void data.ensureFolderNames(namedCids).then(() => data.ensureFolderLabels(labelCids)).catch(() => {})
      },
      { immediate: true },
    )

    function openFilm(film: LibraryFilm) {
      void router.push({ name: 'library-film', params: { mediaKey: film.mediaKey } })
    }

    function playFilm(film: LibraryFilm, useProgress = false) {
      const version = useProgress
        ? (film.progress?.version ?? film.defaultVersion)
        : film.defaultVersion
      const startTime = useProgress ? resolveStartTime(film.progress, version) : undefined
      if (libraryUi.cinema)
        closeLibraryCinema()
      openLibraryCinema({
        filmKey: film.mediaKey,
        ...(version ? { versionUid: version.fileUid } : {}),
        ...(startTime !== undefined ? { startTime } : {}),
      })
    }

    function openFolder(cid: string) {
      void router.push(cid === '0' ? '/drive' : `/drive/${cid}`)
    }

    function renderOnboarding() {
      return (
        <div class="lib-onboarding" data-app-library-onboarding="">
          <section class="lib-onb-hero">
            <div class="lib-onb-glow" aria-hidden="true" />
            <div class="lib-onb-copy">
              <span class="lib-onb-kicker">
                <Icon name={I.MEDIA_LIBRARY} size="sm" aria-hidden="true" />
                {' '}
                115Master 影库
              </span>
              <h1>把网盘里的视频，整理成一座影库</h1>
              <p>自动识别影片、聚合同一部的多个版本，补上海报、简介、评分和演职员。原来的网盘文件和文件夹保持原样。</p>
              <ul class="lib-onb-points">
                <li>
                  <Icon name={I.CHECK} size="sm" aria-hidden="true" />
                  {' '}
                  按影片聚合，不重复堆放版本
                </li>
                <li>
                  <Icon name={I.CHECK} size="sm" aria-hidden="true" />
                  {' '}
                  影库与网盘双向定位，文件还在原目录
                </li>
                <li>
                  <Icon name={I.CHECK} size="sm" aria-hidden="true" />
                  {' '}
                  沿用已有外部影片源与本地匹配面板
                </li>
              </ul>
              <div class="lib-onb-actions">
                <Button color="primary" size="lg" data-action="open-panel" onClick={() => mediaLibrary.openPanel('home')}>
                  开启影库
                </Button>
                <span class="lib-onb-hint">开启前可在面板里选择扫描范围</span>
              </div>
            </div>
            <div class="lib-onb-preview" aria-hidden="true">
              <span class="lib-onb-mini lib-onb-mini--a" />
              <span class="lib-onb-mini lib-onb-mini--b" />
              <span class="lib-onb-mini lib-onb-mini--c" />
            </div>
          </section>
        </div>
      )
    }

    function renderBanners() {
      const snapshot = mediaLibrary.snapshot
      return (
        <div class="lib-banners">
          {scanning.value && (
            <div class="lib-banner lib-banner--scan" data-app-lib-scan-banner="">
              <span class="lib-banner__dot is-busy" aria-hidden="true" />
              <span>
                正在匹配海报与简介
                {scanPercent.value !== undefined ? ` · ${scanPercent.value}%` : ''}
              </span>
              <button type="button" class="lib-banner__btn" onClick={() => mediaLibrary.openPanel('home')}>
                查看进度
              </button>
            </div>
          )}
          {!scanning.value && snapshot.error && (
            <div class="lib-banner lib-banner--warn">
              <Icon name={I.MEDIA_LIBRARY_WARN} size="sm" aria-hidden="true" />
              <span>
                影库需要处理：
                {snapshot.error.message}
              </span>
              <button type="button" class="lib-banner__btn" onClick={() => mediaLibrary.openPanel('home')}>
                查看详情
              </button>
            </div>
          )}
          {!scanning.value && !snapshot.error && snapshot.backgroundPaused && (
            <div class="lib-banner lib-banner--warn">
              <Icon name={I.PAUSE} size="sm" aria-hidden="true" />
              <span>影库后台已暂停</span>
              <button type="button" class="lib-banner__btn" onClick={() => mediaLibrary.openPanel('home')}>
                继续
              </button>
            </div>
          )}
          {!scanning.value && !snapshot.error && !snapshot.backgroundPaused && pendingCount.value > 0 && (
            <div class="lib-banner lib-banner--warn" data-app-lib-pending-banner="">
              <Icon name={I.MEDIA_LIBRARY_WARN} size="sm" aria-hidden="true" />
              <span>{`${pendingCount.value} 个视频还没匹配，不影响已整理影片观看`}</span>
              <button type="button" class="lib-banner__btn" onClick={() => mediaLibrary.openPanel('results')}>
                查看匹配记录
              </button>
            </div>
          )}
        </div>
      )
    }

    function renderChips() {
      return (
        <section class="lib-chips" aria-label="影库筛选">
          <div class="lib-chip-row">
            <span class="lib-cr-label">分类</span>
            {categories.value.map(option => (
              <button
                type="button"
                key={`cat:${option.value}`}
                class={['lib-chip', libraryUi.category === option.value && 'is-on']}
                data-action="lib-cat"
                data-val={option.value}
                aria-pressed={libraryUi.category === option.value}
                onClick={() => libraryUi.category = option.value}
              >
                {option.label}
                <span class="lib-chip__n">{option.count}</span>
              </button>
            ))}
            <span class="lib-cr-sep" aria-hidden="true" />
            <span class="lib-cr-label">类型</span>
            {genres.value.map(option => (
              <button
                type="button"
                key={`genre:${option.value}`}
                class={['lib-chip', libraryUi.genre === option.value && 'is-on']}
                data-action="lib-genre"
                data-val={option.value}
                aria-pressed={libraryUi.genre === option.value}
                onClick={() => libraryUi.genre = option.value}
              >
                {option.label}
                <span class="lib-chip__n">{option.count}</span>
              </button>
            ))}
            <span class="lib-cr-sep" aria-hidden="true" />
            <span class="lib-cr-label">115 标签</span>
            {tags.value.map(option => (
              <button
                type="button"
                key={`tag:${option.value}`}
                class={['lib-chip', libraryUi.tag === option.value && 'is-on']}
                data-action="lib-tag"
                data-val={option.value}
                aria-pressed={libraryUi.tag === option.value}
                onClick={() => libraryUi.tag = option.value}
              >
                {option.label}
                <span class="lib-chip__n">{option.count}</span>
              </button>
            ))}
            {filtersActive.value && (
              <button type="button" class="lib-chip lib-chip--clear" data-action="clear-filters" onClick={clearLibraryFilters}>
                清除筛选
              </button>
            )}
          </div>
        </section>
      )
    }

    function renderHero(film: LibraryFilm) {
      const picks = heroList.value
      const backdrop = film.backdropUrl || film.posterUrl
      const runtime = formatRuntime(film.durationSec)
      return (
        <section class="lib-hero" data-app-lib-hero="" data-hero-film={film.mediaKey}>
          <div
            class="lib-hero__bg"
            style={backdrop ? { backgroundImage: `url("${backdrop}")` } : undefined}
            aria-hidden="true"
          />
          <div class="lib-hero__shade" aria-hidden="true" />
          {film.progress && (
            <span class="lib-hero__prog" aria-hidden="true">
              <i style={{ width: `${film.progress.percent}%` }} />
            </span>
          )}
          <div class="lib-hero__body">
            <div class="lib-hero__kicker">
              <span>
                {film.categoryLabel}
                {film.ratingSource ? ` · ${film.ratingSource}` : ''}
              </span>
              <i aria-hidden="true" />
              <span>本期主推</span>
            </div>
            <h1>{film.title}</h1>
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
                  <span class="lib-hero__rate">
                    ★
                    {formatRating(film.rating)}
                  </span>
                </>
              )}
              {film.originalTitle && <span class="lib-hero__original">{film.originalTitle}</span>}
            </div>
            {film.plot && <p class="lib-hero__syn">{film.plot}</p>}
            <div class="lib-hero__actions">
              <button
                type="button"
                class="lib-btn lib-btn--hero"
                data-action="hero-play"
                onClick={() => playFilm(film, true)}
              >
                <Icon name={I.PLAY} size="sm" aria-hidden="true" />
                {film.progress ? `继续播放 ${film.progress.percent}%` : '立即播放'}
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

    function renderContent() {
      if (!data.initialized && data.loading) {
        return (
          <div class="lib-empty-card">
            <Icon name={I.MEDIA_LIBRARY} size="lg" aria-hidden="true" />
            <p>正在加载影库…</p>
          </div>
        )
      }
      if (filtersActive.value) {
        return (
          <section class="lib-results">
            <div class="lib-result-head">
              <h2>筛选结果</h2>
              <span class="lib-result-cnt">{`${visibleFilms.value.length} 部`}</span>
              {libraryUi.query.trim() && (
                <span class="lib-result-sub">{`搜索「${libraryUi.query.trim()}」`}</span>
              )}
              <button type="button" class="lib-btn lib-btn--soft lib-btn--sm" data-action="clear-filters" onClick={clearLibraryFilters}>
                清除筛选
              </button>
            </div>
            {visibleFilms.value.length
              ? (
                  <div class="lib-poster-grid">
                    {visibleFilms.value.map(film => (
                      <FilmPosterCard key={film.mediaKey} film={film} onOpen={openFilm} />
                    ))}
                  </div>
                )
              : (
                  <div class="lib-empty-card">
                    <p>{scanning.value ? '正在匹配第一批影片，马上就会出现。' : '没有符合条件的影片。'}</p>
                    <button type="button" class="lib-btn lib-btn--soft lib-btn--sm" data-action="clear-filters" onClick={clearLibraryFilters}>
                      清除筛选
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
                subtitle="接着上次的进度"
                films={continueWatching.value}
                kind="landscape"
                onOpen={openFilm}
                onPlay={film => playFilm(film, true)}
              />
              <LibraryRail
                railId="all"
                title={allRailTitle.value}
                subtitle={allRailSubtitle.value}
                films={sortedFilms.value}
                onOpen={openFilm}
              />
              {showTopRail.value && (
                <LibraryRail
                  railId="top"
                  title="高分推荐"
                  subtitle="8 分以上"
                  films={highRated.value}
                  onOpen={openFilm}
                />
              )}
            </>
          )}
          {!hasFilms && (
            <div class="lib-empty-card" data-app-lib-empty="">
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
            <h2>按网盘目录</h2>
            <span class="lib-sec-sub">文件归文件夹管，影片归影库管，两边互通</span>
          </div>
          <div class="lib-folder-grid">
            {folderSummaries.value.slice(0, 6).map(folder => (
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
                    {`${folder.filmKeys.length} 部影片 · ${folder.videoCount} 个视频${folder.pendingCount > 0 ? ` · ${folder.pendingCount} 个待匹配` : ''}`}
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
        <div class="lib-page" data-app-library-home="">
          <LibraryToolbar mode="home" />
          <div class="lib-page__scroll" data-app-library-scroll="">
            {!enabled.value
              ? renderOnboarding()
              : (
                  <div class="lib-page__body">
                    {showHero.value && activeHero.value && renderHero(activeHero.value)}
                    {renderBanners()}
                    {renderChips()}
                    {renderContent()}
                    {renderFolders()}
                  </div>
                )}
          </div>
          <LibraryCinema />
        </div>
      </Main>
    )
  },
})
