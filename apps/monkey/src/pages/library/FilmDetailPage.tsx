import type { ToastHandle } from '@115master/ui'
import type { RouteLocationRaw } from 'vue-router'
import type { DisclosureItem } from './components/FilmDetailDisclosure'
import type { LibraryFilm, LibraryVersion } from './model'
import type { DetailCredit } from './profileFilters'
import { useToast } from '@115master/ui'
import { useResizeObserver } from '@vueuse/core'
import { computed, defineComponent, ref, shallowRef, useId, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Link, Main, RouteEmptyState } from '@/components'
import MatchEditor from '@/components/MediaLibrary/MatchEditor'
import { I, Icon } from '@/icons'
import FilmArtwork from './components/FilmArtwork'
import FilmCover from './components/FilmCover'
import FilmDetailDisclosure from './components/FilmDetailDisclosure'
import FilmDetailSkeleton from './components/FilmDetailSkeleton'
import FilmStills from './components/FilmStills'
import FilmTitle from './components/FilmTitle'
import LibraryRail from './components/LibraryRail'
import LibraryToolbar from './components/LibraryToolbar'
import VersionCard from './components/VersionCard'
import { detailEpisode, detailPlayback, detailProfile, detailSeries } from './detailModel'
import { formatRating, formatRuntime, isLocatableVersion, needsDurationReview, relatedFilms, resolveLibraryPlayback } from './model'
import { playLibraryFilm, playLibraryVersion } from './playback'
import { libraryGenreTarget, libraryProfileTarget, openLibrarySeries, resolveLibraryReturnPath, returnFromLibraryDetail } from './routeState'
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

type DetailField = 'genre' | 'plot' | 'director' | 'actor' | 'studio' | 'series' | 'alias' | 'tag'

interface FilmDetailVisit {
  mediaKey: string
  accountUid: string | null
  fileUid?: string
  seriesOpen?: boolean
  expanded?: Partial<Record<DetailField, boolean>>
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
    const toast = useToast()

    const mediaKey = computed(() => {
      const params = route.params
      return 'mediaKey' in params && typeof params.mediaKey === 'string' ? params.mediaKey : ''
    })
    const lookup = shallowRef<FilmLookup>({ status: 'loading' })
    const retry = ref(0)
    const reveal = ref(false)
    const film = computed(() => data.findFilm(mediaKey.value))
    const refreshingFilm = ref(false)
    const correcting = ref<string>()
    let refreshScope: AbortController
    let refreshToast: ToastHandle | undefined
    watch([mediaKey, () => data.accountUid], (_, __, onCleanup) => {
      const controller = new AbortController()
      refreshScope = controller
      onCleanup(() => {
        controller.abort()
        if (refreshToast)
          toast.dismiss(refreshToast.id, { immediate: true })
        refreshToast = undefined
        refreshingFilm.value = false
      })
    }, { immediate: true, flush: 'sync' })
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
    const heroInfo = shallowRef<HTMLElement>()
    const heroContent = shallowRef<HTMLElement>()
    const poster = shallowRef<HTMLElement>()
    const art = shallowRef<HTMLElement>()
    useResizeObserver([heroInfo, heroContent, poster], () => {
      if (!heroInfo.value || !heroContent.value || !poster.value || !art.value)
        return
      const info = heroInfo.value
      const style = getComputedStyle(heroContent.value)
      let collapsedHeight = info.getBoundingClientRect().height
      for (const disclosure of info.querySelectorAll<HTMLElement>('.lib-dt-disclosure--full')) {
        const preview = disclosure.dataset.previewHeight
        if (preview)
          collapsedHeight += Number(preview) - disclosure.getBoundingClientRect().height
      }
      const frame = (property: string) => Number.parseFloat(style.getPropertyValue(property)) || 0
      const spacing = frame('padding-top') + frame('padding-bottom') + frame('border-top-width')
      const height = Math.max(frame('min-height'), spacing + Math.max(collapsedHeight, poster.value.getBoundingClientRect().height))
      art.value.style.setProperty('--detail-art-height', `${height}px`)
    })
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
    const series = computed(() => film.value ? detailSeries(film.value, data.films, !data.indexPending && !data.error) : undefined)

    watch([position.scrollKey, () => data.accountUid], () => {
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

    function creditButton(current: LibraryFilm, field: DetailCredit, value: string, label: string, collection: boolean) {
      const key = collection ? 'series' : JSON.stringify([field, value])
      const navigate = () => collection
        ? openLibrarySeries(router, current)
        : router.push(libraryProfileTarget(route, current.mediaType, field, value)).catch(() => {})
      return (
        <button
          class="lib-dt-text-link"
          type="button"
          data-library-return-focus={key}
          onClick={() => void navigate()}
        >
          <span class="lib-dt-text-label">{label}</span>
        </button>
      )
    }

    function detailLink(key: string, label: string, target: RouteLocationRaw) {
      return (
        <Link class="lib-dt-text-link" data-library-return-focus={key} to={target}>
          <span class="lib-dt-text-label">{label}</span>
        </Link>
      )
    }

    function disclosureState(field: DetailField) {
      const focus = position.restoring.value ? visits?.active.value?.position?.focus : undefined
      return {
        returnFocus: focus && 'control' in focus ? focus.control : undefined,
        expanded: visit.value?.expanded?.[field] ?? false,
        onToggle: (open: boolean) => updateVisit({ expanded: { ...visit.value?.expanded, [field]: open } }),
      }
    }

    function entries(values: readonly string[]) {
      return values.map(label => ({ key: label, label }))
    }

    function creditList(current: LibraryFilm, field: DetailCredit, label: string, items: DisclosureItem[], collection = false) {
      if (!items.length)
        return null
      return (
        <>
          <dt>{label}</dt>
          <dd>
            <FilmDetailDisclosure
              label={label}
              items={items}
              {...disclosureState(field)}
              renderItem={({ key, label }) => field === 'studio' || field === 'series'
                ? creditButton(current, field, key, label, collection)
                : detailLink(JSON.stringify([field, key]), label, libraryProfileTarget(route, current.mediaType, field, key))}
            />
          </dd>
        </>
      )
    }

    function valueList(field: 'alias' | 'tag', label: string, values: string[]) {
      if (!values.length)
        return null
      return (
        <>
          <dt>{label}</dt>
          <dd><FilmDetailDisclosure label={label} items={entries(values)} {...disclosureState(field)} /></dd>
        </>
      )
    }

    function playRelated(target: LibraryFilm) {
      playLibraryFilm(router, target, true)
    }

    function retryLoad() {
      retry.value += 1
    }

    async function refreshFilm() {
      const record = film.value?.record
      if (!record || refreshingFilm.value)
        return
      const { signal } = refreshScope
      refreshToast?.dismiss()
      const notice = toast.loading({ title: '正在重新获取影片资料…', duration: 0 })
      refreshToast = notice
      refreshingFilm.value = true
      const showFailure = (description: string) => notice.update({
        type: 'error',
        title: '重新获取数据失败',
        description,
        duration: 8000,
        closable: true,
        action: { label: '重试', onClick: () => signal.aborted ? undefined : refreshFilm() },
      })
      try {
        const result = await data.refreshFilm(record, selected.value?.version.fileUid, signal)
        if (signal.aborted)
          return
        if (result.status === 'unavailable') {
          showFailure(result.message)
          return
        }
        if (result.status === 'busy') {
          notice.update({ type: 'info', title: result.message, duration: 3500, closable: true })
          return
        }
        const updated = result.status === 'updated'
        notice.update({ type: updated ? 'success' : 'info', title: updated ? '影片资料已更新' : '影片资料已是最新', duration: 3500, closable: true })
      }
      catch {
        if (!signal.aborted)
          showFailure('暂时无法获取影片资料')
      }
      finally {
        if (!signal.aborted)
          refreshingFilm.value = false
      }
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
      const filmSeries = series.value
      const profileSeries = metadata.series ?? filmSeries?.title.trim()
      const repeatsSeries = filmSeries?.title.trim() === profileSeries
      const hasCredits = metadata.directors.length || metadata.actors.length || metadata.studio || metadata.publisher || profileSeries
        || metadata.aliases.length || metadata.tags.length
      const category = metadata.code ?? current.categoryLabel
      const showKicker = Boolean(category || metadata.originalTitle)
      const selection = detailEpisode(version) || (current.versions.length > 1 ? version?.fileName : undefined)
      return (
        <div key={current.mediaKey} class={reveal.value ? 'lib-detail-reveal' : undefined}>
          <section class="lib-dt-hero" data-app-film-detail="">
            <div ref={art} class="lib-dt-hero__art">
              <FilmArtwork class="lib-dt-hero__bg" film={current} background interactive />
              <div class="lib-dt-hero__shade" aria-hidden="true" />
            </div>
            <div ref={heroContent} class="lib-dt-hero__content">
              <div ref={poster} class="lib-dt-poster">
                <FilmCover film={current} eager />
              </div>
              <div ref={heroInfo} class={['lib-dt-info', !showKicker && 'no-kicker']}>
                {showKicker && (
                  <div class="lib-dt-kicker">
                    {metadata.code ? <span class="lib-dt-code">{metadata.code}</span> : current.categoryLabel}
                    {metadata.originalTitle && (category ? ` · ${metadata.originalTitle}` : metadata.originalTitle)}
                  </div>
                )}
                <FilmTitle title={metadata.title} />
                {(metadata.date || runtime || current.rating !== undefined) && (
                  <div class="lib-dt-meta">
                    {metadata.date && <span>{metadata.date}</span>}
                    {runtime && <span>{runtime}</span>}
                    {current.rating !== undefined && (
                      <span class="lib-dt-rate">
                        {`${formatRating(current.rating)} 分${current.ratingSource ? ` · ${current.ratingSource}` : ''}${current.ratingVotes ? ` · ${current.ratingVotes} 条评价` : ''}`}
                      </span>
                    )}
                  </div>
                )}
                {version && version.presence === 'present' && needsDurationReview(current.durationSec, version.durationSec) && (
                  <div class="mt-2 text-sm" data-duration-review="">
                    {`资料片长 ${runtime}，当前视频 ${formatRuntime(version.durationSec)}，请核对是否为同一部影片。`}
                    <button type="button" class="ml-2 cursor-pointer underline" onClick={() => correcting.value = version.fileUid}>更正匹配</button>
                    {correcting.value === version.fileUid && (
                      <MatchEditor
                        key={version.fileUid}
                        fileUid={version.fileUid}
                        fileName={version.fileName}
                        title={current.title}
                        year={current.year}
                        onClose={() => correcting.value = undefined}
                        onSaved={() => correcting.value = undefined}
                      />
                    )}
                  </div>
                )}
                {metadata.genres.length > 0 && (
                  <div class="lib-dt-genres" aria-label="题材">
                    <FilmDetailDisclosure
                      label="题材"
                      items={entries(metadata.genres)}
                      {...disclosureState('genre')}
                      renderItem={({ label }) => detailLink(`genre:${label}`, label, libraryGenreTarget(route, current.mediaType, label))}
                    />
                  </div>
                )}
                {current.plot?.trim() && <FilmDetailDisclosure label="简介" text={current.plot.trim()} {...disclosureState('plot')} />}
                {!!hasCredits && (
                  <dl class="lib-dt-credits">
                    {creditList(current, 'director', '导演', entries(metadata.directors))}
                    {creditList(current, 'actor', '主演', metadata.actors.map(([key, label]) => ({ key, label })))}
                    {creditList(current, 'studio', '片商', entries(metadata.studio ? [metadata.studio] : []))}
                    {metadata.publisher && metadata.publisher !== metadata.studio && (
                      <>
                        <dt>厂牌</dt>
                        <dd>{metadata.publisher}</dd>
                      </>
                    )}
                    {creditList(current, 'series', '系列', entries(profileSeries ? [profileSeries] : []), !metadata.series)}
                    {valueList('alias', '别名', metadata.aliases)}
                    {valueList('tag', '标签', metadata.tags)}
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
                    data-library-return-focus="detail-play"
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
                    data-library-return-focus="detail-locate"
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
            {filmSeries && !(current.mediaType === 'jav' && metadata.series && repeatsSeries) && (
              <section class="lib-dt-series" aria-label="影片系列">
                <div class="lib-dt-series__head">
                  <h2>
                    {repeatsSeries && !metadata.series
                      ? '系列影片'
                      : (
                          <button type="button" class="lib-dt-series__link lib-dt-text-link" data-library-return-focus="series" onClick={() => void openLibrarySeries(router, current)}>
                            {repeatsSeries
                              ? '系列影片'
                              : (
                                  <>
                                    {'系列 · '}
                                    <span class="lib-dt-text-label">{filmSeries.title}</span>
                                  </>
                                )}
                          </button>
                        )}
                  </h2>
                  <span class="lib-dt-series__inventory">{filmSeries.inventory}</span>
                  {filmSeries.members.length > 1 && (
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
                {filmSeries.members.length > 1 && (
                  <ul id={seriesId} hidden={!visit.value?.seriesOpen}>
                    {filmSeries.members.map(member => (
                      <li key={member.key} aria-current={member.status === 'current' ? 'true' : undefined}>
                        {member.status === 'in-library'
                          ? (
                              <button type="button" class="lib-dt-text-link" data-library-return-focus={`series:${member.key}`} onClick={() => openFilm(member.film)}>
                                <span class="lib-dt-series__title lib-dt-text-label" title={member.title}>{member.title}</span>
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
                    class="lib-dt-files-link lib-dt-text-link"
                    data-action="open-in-drive"
                    data-library-return-focus="open-in-drive"
                    disabled={!folderTarget}
                    title={!folderTarget ? '暂无可打开目录' : undefined}
                    onClick={() => openFolder(folderTarget)}
                  >
                    <span class="lib-dt-text-label">在网盘中打开</span>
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
            <LibraryRail
              class="lib-detail-related"
              railId="related"
              title="相关影片"
              films={related.value}
              onOpen={openFilm}
              onPlay={playRelated}
            />
          </div>
        </div>
      )
    }

    return () => {
      const state = detail.value
      const current = state.status === 'ready' ? state.film : undefined
      return (
        <Main data-library-main="" class="relative h-dvh min-h-0 overflow-hidden">
          <div class="lib-page lib-page--detail" data-app-library-detail="" data-film={current?.mediaKey}>
            <LibraryToolbar
              scroll={position.scroll.value ?? undefined}
              restoreTop={position.restoreTop.value}
              mode="detail"
              record={current?.record}
              refreshFilm={current?.record ? refreshFilm : undefined}
              refreshingFilm={refreshingFilm.value}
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
                  ? <FilmDetailSkeleton episodic={mediaKey.value.startsWith('tmdb:tv:')} />
                  : renderUnavailable(state)}
            </div>
          </div>
        </Main>
      )
    }
  },
})
