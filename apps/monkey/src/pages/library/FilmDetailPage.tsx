import type { DetailCredit } from './detailModel'
import type { LibraryFilm, LibraryVersion } from './model'
import { useResizeObserver } from '@vueuse/core'
import { computed, defineComponent, ref, shallowRef, useId, watch, watchPostEffect } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { Main, RouteEmptyState } from '@/components'
import { I, Icon } from '@/icons'
import FilmArtwork from './components/FilmArtwork'
import FilmCover from './components/FilmCover'
import FilmDetailSkeleton from './components/FilmDetailSkeleton'
import FilmStills from './components/FilmStills'
import FilmSynopsis from './components/FilmSynopsis'
import FilmTitle from './components/FilmTitle'
import LibraryRail from './components/LibraryRail'
import LibraryToolbar from './components/LibraryToolbar'
import VersionCard from './components/VersionCard'
import { detailEpisode, detailPlayback, detailProfile, detailSeries } from './detailModel'
import { formatRating, formatRuntime, isLocatableVersion, relatedFilms, resolveLibraryPlayback } from './model'
import { playLibraryFilm, playLibraryVersion } from './playback'
import { libraryGenreTarget, openLibraryProfile, openLibrarySeries, resolveLibraryReturnPath, returnFromLibraryDetail } from './routeState'
import { useLibraryDataStore } from './store'
import { useLibraryPosition } from './useLibraryPosition'
import { useLibraryTaskInsets } from './useLibraryTaskInsets'
import { libraryVisitHistory } from './visitHistory'
import './filmDetail.css'

type FilmLookup
  = { status: 'loading' }
    | { status: 'complete' }
    | { status: 'error', message: string }

type FilmDetailState
  = { status: 'loading' }
    | { status: 'ready', film: LibraryFilm }
    | { status: 'missing' }
    | { status: 'error', message: string }

interface FilmDetailVisit {
  mediaKey: string
  accountUid: string | null
  fileUid?: string
  seriesOpen?: boolean
  castOpen?: boolean
  credit?: string
}

const PLAY_LABEL = {
  unavailable: '播放',
  unwatched: '立即播放',
  resume: '继续播放',
  finished: '重新播放',
} as const

export default defineComponent({
  name: 'LibraryFilmDetailPage',
  setup() {
    const route = useRoute()
    const router = useRouter()
    const data = useLibraryDataStore()

    const mediaKey = computed(() => {
      const params = route.params
      return 'mediaKey' in params && typeof params.mediaKey === 'string' ? params.mediaKey : ''
    })
    const lookup = shallowRef<FilmLookup>({ status: 'loading' })
    const retry = ref(0)
    const reveal = ref(false)
    const film = computed(() => data.findFilm(mediaKey.value))
    const detail = computed<FilmDetailState>(() => {
      if (film.value)
        return { status: 'ready', film: film.value }
      if (lookup.value.status === 'complete')
        return { status: 'missing' }
      return lookup.value
    })
    const related = computed(() => film.value ? relatedFilms(film.value, data.films) : [])
    const visits = libraryVisitHistory(router)
    const position = useLibraryPosition(() => detail.value.status !== 'loading')
    useLibraryTaskInsets(position.scroll)
    const body = shallowRef<HTMLElement>()
    useResizeObserver(body, position.realign)

    watch([mediaKey, () => data.accountUid, retry], ([key, , attempt], [, , previousAttempt], onCleanup) => {
      const controller = new AbortController()
      onCleanup(() => controller.abort())
      lookup.value = { status: 'loading' }
      reveal.value = !film.value
      if (!key)
        return

      void data.loadFilm(key, {
        retry: previousAttempt !== undefined && attempt !== previousAttempt,
        signal: controller.signal,
      }).then(() => {
        if (!controller.signal.aborted)
          lookup.value = { status: 'complete' }
      }, (cause: unknown) => {
        if (!controller.signal.aborted) {
          lookup.value = {
            status: 'error',
            message: cause instanceof Error ? cause.message : '影库数据加载失败',
          }
        }
      })
    }, { immediate: true })

    watch(
      () => film.value?.versions.map(version => [version.fileUid, version.parentNativeId]).join('|'),
      () => {
        const current = film.value
        if (!current)
          return
        void data.ensureFilmLabels(current.versions)
        void data.ensureFolderNames(current.versions.map(version => version.parentNativeId))
      },
      { immediate: true },
    )

    const seriesId = useId()
    const visit = shallowRef<FilmDetailVisit>()
    const fileStates = computed(() => (film.value?.versions ?? []).map(version => ({
      version,
      playback: detailPlayback(version, data.recent),
    })))
    const selected = computed(() => {
      const current = film.value
      if (!current)
        return
      const fileUid = visit.value?.fileUid ?? route.query.file
      const chosen = fileStates.value.find(file => file.version.fileUid === fileUid)
      if (chosen)
        return chosen

      const latest = fileStates.value.reduce<(typeof fileStates.value)[number] | undefined>((best, file) => {
        if (file.playback.status === 'resume' && (best?.playback.status !== 'resume'
          || file.playback.recordIndex < best.playback.recordIndex)) {
          return file
        }
        return best
      }, undefined)
      const defaultVersion = resolveLibraryPlayback(current, false)?.version
        ?? current.versions.find(version => version.presence === 'present')
        ?? current.defaultVersion
      return latest ?? fileStates.value.find(file => file.version.fileUid === defaultVersion?.fileUid) ?? fileStates.value[0]
    })
    const filterableGenres = computed(() => new Set(data.films.filter(item => item.mediaType === film.value?.mediaType).flatMap(item => item.genres)))
    const series = computed(() => film.value ? detailSeries(film.value, data.films, !data.indexPending && !data.error) : undefined)

    watch([router.currentRoute, () => data.accountUid], () => {
      const saved = router.options.history.state.libraryFilmDetail as FilmDetailVisit | undefined
      visit.value = saved?.mediaKey === mediaKey.value && saved.accountUid === (data.accountUid ?? null) ? saved : undefined
    }, { immediate: true })

    const seasons = computed(() => {
      const versions = film.value?.versions ?? []
      if (!versions.some(version => version.season !== undefined))
        return []
      return [...new Set(versions.map(version => version.season))]
        .sort((a, b) => (a ?? Infinity) - (b ?? Infinity))
    })
    const visibleVersions = computed(() => (film.value?.versions ?? [])
      .filter(version => !seasons.value.length || version.season === selected.value?.version.season))
    const profile = computed(() => film.value && detailProfile(film.value))
    let restoredCredit: string | undefined
    watch(position.scrollKey, () => {
      restoredCredit = undefined
    })
    watchPostEffect(() => {
      const credit = visit.value?.credit
      const forward = router.options.history.state.forward
      if (!credit || position.restoring.value || credit === restoredCredit || typeof forward !== 'string'
        || router.resolve(forward).query.profileFrom !== route.fullPath) {
        return
      }
      const control = [...(position.scroll.value?.querySelectorAll<HTMLButtonElement>('[data-detail-credit]') ?? [])]
        .find(button => button.dataset.detailCredit === credit)
      if (control) {
        control.focus({ preventScroll: true })
        restoredCredit = credit
      }
    })

    function updateVisit(patch: Omit<FilmDetailVisit, 'mediaKey' | 'accountUid'>) {
      visit.value = { mediaKey: mediaKey.value, accountUid: data.accountUid ?? null, ...visit.value, ...patch }
      const history = router.options.history
      history.replace(history.location, { libraryFilmDetail: { ...visit.value } })
    }

    function playVersion(version: LibraryVersion) {
      const current = film.value
      const target = fileStates.value.find(file => file.version.fileUid === version.fileUid)?.playback
      if (current && target && target.status !== 'unavailable')
        playLibraryVersion(router, current, version, { startTime: target.startTime })
    }

    function locateVersion(version: LibraryVersion) {
      updateVisit({ fileUid: version.fileUid })
      const returnPath = route.fullPath
      void router.push({
        path: `/drive/${version.parentNativeId || '0'}`,
        query: {
          locate: version.fid,
          from: 'library',
          return: returnPath,
        },
      }).catch(() => {})
    }

    function openFolder(version: LibraryVersion | undefined) {
      if (!version)
        return
      const path = version.parentNativeId && version.parentNativeId !== '0' ? `/drive/${version.parentNativeId}` : '/drive'
      void router.push({
        path,
        query: { from: 'library', return: route.fullPath },
      }).catch(() => {})
    }

    function librarySourcePath(): string | undefined {
      return resolveLibraryReturnPath(router, route.query.from)
    }

    function openFilm(target: LibraryFilm) {
      const from = librarySourcePath()
      void router.push({
        name: 'library-film',
        params: { mediaKey: target.mediaKey },
        ...(from ? { query: { from } } : {}),
        state: { libraryDetailFrom: route.fullPath },
      }).catch(() => {})
    }

    function creditButton(field: DetailCredit, value: string, label: string) {
      const credit = JSON.stringify([field, value])
      return (
        <button
          key={credit}
          type="button"
          data-detail-credit={credit}
          onClick={() => {
            restoredCredit = credit
            updateVisit({ credit })
            void openLibraryProfile(router, field, value)
          }}
        >
          {label}
          <Icon name={I.CHEVRON_RIGHT} size="xs" aria-hidden="true" />
        </button>
      )
    }

    function playRelated(target: LibraryFilm) {
      playLibraryFilm(router, target, true)
    }

    function retryLoad() {
      retry.value += 1
    }

    function renderUnavailable(state: Extract<FilmDetailState, { status: 'missing' | 'error' }>) {
      const failed = state.status === 'error'
      return (
        <div class="lib-detail-missing">
          <RouteEmptyState
            key={state.status}
            icon={I.MEDIA_LIBRARY}
            title={failed ? '影库数据加载失败' : '这部影片不在影库里'}
            description={failed ? state.message : '链接里的记录可能已移出影库，或者还在匹配中。'}
            primaryLabel={failed ? '重试' : '返回影库'}
            onPrimary={failed ? retryLoad : () => returnFromLibraryDetail(router, route.query.from)}
          />
        </div>
      )
    }

    function renderErrorBanner() {
      const message = lookup.value.status === 'error' ? lookup.value.message : data.error
      if (!message)
        return null
      return (
        <div class="lib-banner lib-banner--error" data-app-lib-error-banner="">
          <div class="lib-banner__main">
            <span class="lib-banner__title">影库刷新失败</span>
            <span class="lib-banner__meta">{message}</span>
          </div>
          <div class="lib-banner__actions">
            <button type="button" class="lib-banner__btn" data-action="retry-library" onClick={retryLoad}>
              重试
            </button>
          </div>
        </div>
      )
    }

    function renderFilm(current: LibraryFilm) {
      const version = selected.value?.version
      const play = selected.value?.playback ?? { status: 'unavailable' as const }
      const canLocate = isLocatableVersion(version)
      const folderTarget = version?.presence === 'present' ? version : undefined
      const runtime = formatRuntime(current.durationSec)
      const metadata = profile.value!
      const jav = current.mediaType === 'jav'
      const topics = jav ? current.recordTags.filter(tag => !current.genres.includes(tag)) : []
      const hasProfile = jav && Boolean(metadata.studio || metadata.series || metadata.titles.length || topics.length || current.plot)
      const showKicker = jav ? Boolean(metadata.code) : Boolean(current.categoryLabel || metadata.titles.length)
      const selection = detailEpisode(version) || (current.versions.length > 1 ? version?.fileName : undefined)
      return (
        <div key={current.mediaKey} class={reveal.value ? 'lib-detail-reveal' : undefined}>
          <section class="lib-dt-hero" data-app-film-detail="">
            <FilmArtwork class="lib-dt-hero__bg" film={current} background interactive />
            <div class="lib-dt-hero__shade" aria-hidden="true" />
            <div class="lib-dt-hero__content">
              <div class="lib-dt-poster">
                <FilmCover film={current} eager />
              </div>
              <div class={['lib-dt-info', jav && 'lib-dt-info--profile', !showKicker && 'no-kicker']}>
                {showKicker && (
                  <div class="lib-dt-kicker">
                    <span>
                      {metadata.code ? <span class="lib-dt-code">{metadata.code}</span> : current.categoryLabel}
                      {!jav && metadata.titles.length > 0 && ` · ${metadata.titles.join(' / ')}`}
                    </span>
                  </div>
                )}
                <FilmTitle title={metadata.title} />
                {(metadata.date || runtime || current.rating !== undefined) && (
                  <div class="lib-dt-meta">
                    {metadata.date && <span>{metadata.date}</span>}
                    {runtime && <span>{runtime}</span>}
                    {current.rating !== undefined && (
                      <span class="lib-dt-rate">
                        {`${formatRating(current.rating)} 分${current.ratingSource ? ` · ${current.ratingSource}` : ''}`}
                      </span>
                    )}
                  </div>
                )}
                {current.genres.length > 0 && (
                  <div class="lib-dt-genres" aria-label="题材">
                    {current.genres.map((genre, index) => (
                      <span key={genre} class="lib-dt-genre">
                        {index > 0 && <span class="lib-dt-genre__separator" aria-hidden="true">/</span>}
                        {filterableGenres.value.has(genre)
                          ? (
                              <RouterLink data-library-return-focus={`genre:${genre}`} to={libraryGenreTarget(route, current.mediaType, genre)}>
                                {genre}
                              </RouterLink>
                            )
                          : <span>{genre}</span>}
                      </span>
                    ))}
                  </div>
                )}
                {!jav && current.recordTags.length > 0 && (
                  <div class="lib-dt-tags">{current.recordTags.map(tag => <span class="lib-dt-tag" key={tag}>{tag}</span>)}</div>
                )}
                {!jav && current.plot && <FilmSynopsis key={current.mediaKey} text={current.plot} />}
                {(current.directors.length > 0 || metadata.actors.length > 0 || hasProfile) && (
                  <dl class="lib-dt-credits">
                    {!jav && current.directors.length > 0 && (
                      <>
                        <dt>导演</dt>
                        <dd>{current.directors.join(' / ')}</dd>
                      </>
                    )}
                    {metadata.actors.length > 0 && (
                      <>
                        <dt>{jav ? '演员' : '主演'}</dt>
                        <dd>
                          {jav
                            ? (
                                <div class="lib-dt-credit-links">
                                  {metadata.actors.slice(0, visit.value?.castOpen ? undefined : 3)
                                    .map(([key, name]) => creditButton('actor', key, name))}
                                  {metadata.actors.length > 3 && (
                                    <button
                                      type="button"
                                      class="lib-dt-more"
                                      aria-expanded={visit.value?.castOpen ?? false}
                                      onClick={() => updateVisit({ castOpen: !visit.value?.castOpen })}
                                    >
                                      {visit.value?.castOpen ? '收起演员' : '展开全部演员'}
                                    </button>
                                  )}
                                </div>
                              )
                            : metadata.actors.slice(0, 8).map(([, name]) => name).join(' / ')}
                        </dd>
                      </>
                    )}
                    {jav && metadata.studio && (
                      <>
                        <dt>片商</dt>
                        <dd class="lib-dt-credit-links">{creditButton('studio', metadata.studio, metadata.studio)}</dd>
                      </>
                    )}
                    {jav && metadata.series && (
                      <>
                        <dt>系列</dt>
                        <dd class="lib-dt-credit-links">{creditButton('series', metadata.series, metadata.series)}</dd>
                      </>
                    )}
                    {jav && current.directors.length > 0 && (
                      <>
                        <dt>导演</dt>
                        <dd>{current.directors.join(' / ')}</dd>
                      </>
                    )}
                    {jav && metadata.titles.length > 0 && (
                      <>
                        <dt>别名</dt>
                        <dd>{metadata.titles.join('、')}</dd>
                      </>
                    )}
                    {topics.length > 0 && (
                      <>
                        <dt>标签</dt>
                        <dd>{topics.join(' / ')}</dd>
                      </>
                    )}
                    {jav && current.plot && (
                      <>
                        <dt>简介</dt>
                        <dd>
                          <FilmSynopsis key={current.mediaKey} profile text={current.plot} />
                        </dd>
                      </>
                    )}
                  </dl>
                )}
                {(selection || play.status === 'finished' || play.status === 'resume') && (
                  <div class="lib-dt-episode">
                    {selection}
                    {play.status === 'finished' && <span class="lib-dt-play__progress">已看完</span>}
                    {play.status === 'resume' && play.percent !== undefined && (
                      <div class="lib-dt-play__progress" data-app-detail-progress="">
                        <progress class="lib-dt-progbar" max="100" value={play.percent} aria-label="播放进度" />
                        <span>{`剩余 ${play.remaining} 分钟`}</span>
                      </div>
                    )}
                  </div>
                )}
                <div class="lib-dt-actions">
                  <button
                    type="button"
                    class="lib-btn lib-btn--primary lib-btn--lg"
                    data-action="detail-play"
                    disabled={play.status === 'unavailable'}
                    title={play.status === 'unavailable' ? '当前文件无法播放' : undefined}
                    onClick={() => version && playVersion(version)}
                  >
                    <Icon name={I.PLAY} size="sm" aria-hidden="true" />
                    {PLAY_LABEL[play.status]}
                  </button>
                  <button
                    type="button"
                    class="lib-btn lib-btn--ghost lib-btn--lg"
                    data-action="locate"
                    disabled={!canLocate}
                    title={!canLocate ? '当前文件无法定位' : undefined}
                    onClick={() => version && locateVersion(version)}
                  >
                    <Icon name={I.LIBRARY_LOCATE} size="sm" aria-hidden="true" />
                    定位到网盘
                  </button>
                </div>
              </div>
            </div>
          </section>
          <div ref={body} class="lib-detail-body">
            {renderErrorBanner()}
            {data.recentError && (
              <div class="lib-banner lib-banner--error" role="status" data-app-lib-recent-error="">
                <div class="lib-banner__main">
                  <span class="lib-banner__title">最近播放加载失败</span>
                  <span class="lib-banner__meta">{data.recentError}</span>
                </div>
                <button type="button" class="lib-banner__btn" onClick={() => void data.refreshRecentNow()}>重试</button>
              </div>
            )}
            {series.value && (
              <section class="lib-dt-series" aria-label="影片系列">
                <div class="lib-dt-series__head">
                  <h2>
                    <button type="button" class="lib-dt-series__link" data-library-return-focus="series" onClick={() => void openLibrarySeries(router, current)}>
                      {`系列 · ${series.value.title}`}
                    </button>
                  </h2>
                  <span class="lib-dt-series__inventory">{series.value.inventory}</span>
                  {series.value.members.length > 1 && (
                    <button
                      type="button"
                      class="lib-dt-series__toggle"
                      aria-controls={seriesId}
                      aria-expanded={visit.value?.seriesOpen ?? false}
                      aria-label={visit.value?.seriesOpen ? '收起系列影片' : '展开系列影片'}
                      onClick={() => updateVisit({ seriesOpen: !visit.value?.seriesOpen })}
                    >
                      <Icon name={visit.value?.seriesOpen ? I.CHEVRON_UP : I.CHEVRON_DOWN} size="sm" aria-hidden="true" />
                    </button>
                  )}
                </div>
                {series.value.members.length > 1 && (
                  <ul id={seriesId} hidden={!visit.value?.seriesOpen}>
                    {series.value.members.map(member => (
                      <li key={member.key} aria-current={member.status === 'current' ? 'true' : undefined}>
                        {member.status === 'in-library'
                          ? (
                              <button type="button" data-library-return-focus={`series:${member.key}`} onClick={() => openFilm(member.film)}>
                                <span class="lib-dt-series__title" title={member.title}>{member.title}</span>
                                <span class="lib-dt-series__status">已入库</span>
                              </button>
                            )
                          : (
                              <div>
                                <span class="lib-dt-series__title" title={member.title}>{member.title}</span>
                                <span class="lib-dt-series__status">{member.status === 'current' ? '当前影片' : '缺片'}</span>
                              </div>
                            )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
            {!!current.record?.stills?.length && (
              <FilmStills
                film={current}
                restoreLeft={visits?.active.value?.position?.rails.stills?.left}
                onReady={position.realign}
              />
            )}
            <section class="lib-dt-files">
              <div class="lib-sec-head lib-dt-files-head">
                <div class="lib-sec-head__lead">
                  <h2>文件与版本</h2>
                  <span class="lib-sec-cnt">{current.versions.length}</span>
                </div>
                <div class="lib-sec-head__tools">
                  <button
                    type="button"
                    class="lib-dt-files-link"
                    data-action="open-in-drive"
                    disabled={!folderTarget}
                    title={!folderTarget ? '暂无可打开目录' : undefined}
                    onClick={() => openFolder(folderTarget)}
                  >
                    在网盘中打开
                    <Icon name={I.CHEVRON_RIGHT} size="xs" aria-hidden="true" />
                  </button>
                </div>
              </div>
              {seasons.value.length > 1 && (
                <div class="lib-dt-seasons" role="group" aria-label="选择季">
                  {seasons.value.map(season => (
                    <button
                      key={season ?? 'unknown'}
                      type="button"
                      class="lib-btn lib-btn--ghost"
                      aria-pressed={season === version?.season}
                      onClick={() => updateVisit({ fileUid: current.versions.find(item => item.season === season)?.fileUid })}
                    >
                      {season === undefined ? '未分季' : season === 0 ? '特别篇' : `第 ${season} 季`}
                    </button>
                  ))}
                </div>
              )}
              <div class="ver-list">
                {visibleVersions.value.map(version => (
                  <VersionCard
                    key={version.fileUid}
                    version={version}
                    selected={version.fileUid === selected.value?.version.fileUid}
                    isDefault={current.versions.length > 1 && current.defaultVersion?.fileUid === version.fileUid}
                    labels={data.labelsByFid[version.fid]}
                    folderName={data.folderNames[version.parentNativeId] ?? (version.parentNativeId === '0' ? '全部文件' : '')}
                    onSelect={current.versions.length > 1 ? () => updateVisit({ fileUid: version.fileUid }) : undefined}
                    onPlay={playVersion}
                    onLocate={locateVersion}
                    onOpenFolder={openFolder}
                  />
                ))}
              </div>
            </section>
            {related.value.length > 0 && (
              <section class="lib-detail-related">
                <LibraryRail
                  railId="related"
                  title="相关影片"
                  films={related.value}
                  onOpen={openFilm}
                  onPlay={playRelated}
                />
              </section>
            )}
          </div>
        </div>
      )
    }

    return () => {
      const state = detail.value
      const current = state.status === 'ready' ? state.film : undefined
      return (
        <Main class="relative h-dvh min-h-0 overflow-hidden">
          <div class="lib-page lib-page--detail" data-app-library-detail="" data-film={current?.mediaKey}>
            <LibraryToolbar
              scroll={position.scroll.value ?? undefined}
              restoreTop={position.restoreTop.value}
              mode="detail"
              title={current?.title ?? '影片详情'}
            />
            <div
              key={position.scrollKey.value}
              ref={position.scroll}
              class="lib-page__scroll"
              style={position.restoring.value ? { visibility: 'hidden' } : undefined}
              data-app-library-scroll=""
            >
              {state.status === 'ready'
                ? renderFilm(state.film)
                : state.status === 'loading'
                  ? <FilmDetailSkeleton />
                  : renderUnavailable(state)}
            </div>
          </div>
        </Main>
      )
    }
  },
})
