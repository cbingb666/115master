import type { LibraryFilm, LibraryVersion } from './model'
import { computed, defineComponent, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Main, RouteEmptyState } from '@/components'
import { I, Icon } from '@/icons'
import LibraryRail from './components/LibraryRail'
import LibraryToolbar from './components/LibraryToolbar'
import VersionCard from './components/VersionCard'
import {
  filmDisplayTitle,
  formatRating,
  formatRuntime,
  relatedFilms,
  remainingMinutes,
  resolveLibraryLocateVersion,
  resolveLibraryPlayback,
} from './model'
import { playLibraryFilm, playLibraryVersion } from './playback'
import { resolveLibraryReturnPath, returnFromLibraryDetail } from './routeState'
import { useLibraryDataStore } from './store'

export default defineComponent({
  name: 'LibraryFilmDetailPage',
  setup() {
    const route = useRoute()
    const router = useRouter()
    const data = useLibraryDataStore()
    const scrollRef = ref<HTMLElement | null>(null)

    const mediaKey = computed(() => {
      const params = route.params
      return 'mediaKey' in params && typeof params.mediaKey === 'string' ? params.mediaKey : ''
    })
    const film = computed<LibraryFilm | undefined>(() => data.findFilm(mediaKey.value))
    const related = computed(() => film.value ? relatedFilms(film.value, data.films) : [])
    const folderNamesText = computed(() => {
      const current = film.value
      if (!current)
        return ''
      const names = [...new Set(current.versions.map(version => (
        data.folderNames[version.parentNativeId] || (version.parentNativeId === '0' ? '全部文件' : '')
      )).filter(Boolean))]
      return names.join(' / ') || '—'
    })
    const tagNamesText = computed(() => {
      const current = film.value
      if (!current)
        return '无'
      const names = [...new Set(current.labelIds.map(id => data.tagsById[id]?.name).filter(Boolean))]
      return names.length ? names.join(' · ') : '无'
    })

    function loadCurrent() {
      const key = mediaKey.value
      if (!key)
        return
      void data.loadFilm(key).then((loaded) => {
        if (loaded) {
          void data.ensureFilmLabels(loaded.versions)
          void data.ensureFolderNames(loaded.versions.map(version => version.parentNativeId))
        }
      })
    }

    watch(mediaKey, (key, previous) => {
      if (!key)
        return
      loadCurrent()
      if (previous && typeof scrollRef.value?.scrollTo === 'function')
        scrollRef.value.scrollTo({ top: 0 })
    }, { immediate: true })

    watch(
      () => [film.value?.versions.length, film.value?.mediaKey].join('|'),
      () => {
        const current = film.value
        if (!current)
          return
        void data.ensureFilmLabels(current.versions)
        void data.ensureFolderNames(current.versions.map(version => version.parentNativeId))
      },
      { immediate: true },
    )

    function playVersion(version: LibraryVersion) {
      const current = film.value
      if (!current)
        return
      playLibraryVersion(router, current, version, true)
    }

    function locateVersion(version: LibraryVersion) {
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
      }).catch(() => {})
    }

    function playRelated(target: LibraryFilm) {
      playLibraryFilm(router, target, true)
    }

    function primaryPlay() {
      const current = film.value
      if (!current)
        return
      const target = resolveLibraryPlayback(current)
      if (target)
        playLibraryVersion(router, current, target.version, true)
    }

    function primaryLocate() {
      const current = film.value
      if (!current)
        return
      const version = resolveLibraryLocateVersion(current)
      if (version)
        locateVersion(version)
    }

    function retryLoad() {
      const key = mediaKey.value
      if (!key)
        return
      void data.loadFilm(key)
    }

    function renderNotFound() {
      if (data.error) {
        return (
          <div class="lib-detail-missing">
            <RouteEmptyState
              icon={I.MEDIA_LIBRARY}
              title="影库数据加载失败"
              description={data.error}
              primaryLabel="重试"
              onPrimary={retryLoad}
            />
          </div>
        )
      }
      return (
        <div class="lib-detail-missing">
          <RouteEmptyState
            icon={I.MEDIA_LIBRARY}
            title="这部影片不在影库里"
            description="链接里的记录可能已移出影库，或者还在匹配中。"
            primaryLabel="返回影库"
            onPrimary={() => returnFromLibraryDetail(router, route.query.from)}
          />
        </div>
      )
    }

    function renderErrorBanner() {
      if (!data.error)
        return null
      return (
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
      )
    }

    return () => {
      const current = film.value
      if (!current) {
        return (
          <Main class="relative h-dvh min-h-0 overflow-hidden">
            <div class="lib-page lib-page--detail" data-app-library-detail="">
              <LibraryToolbar mode="detail" title="影片详情" />
              <div class="lib-page__scroll" ref={scrollRef} data-app-library-scroll="">
                {data.loading || !data.initialized
                  ? (
                      <div class="lib-empty-card"><p>正在载入影片资料…</p></div>
                    )
                  : renderNotFound()}
              </div>
            </div>
          </Main>
        )
      }
      const backdrop = current.backdropUrl || current.posterUrl
      const playbackTarget = resolveLibraryPlayback(current)
      const locateTarget = resolveLibraryLocateVersion(current)
      const folderTarget = [current.defaultVersion, ...current.versions]
        .find(version => version?.presence === 'present' && version.parentNativeId)
      const progress = playbackTarget?.progress
      const runtime = formatRuntime(current.durationSec)
      const remaining = progress ? remainingMinutes(current) : undefined
      const showKicker = Boolean(current.code || current.categoryLabel !== '番号' || current.originalTitle)
      return (
        <Main class="relative h-dvh min-h-0 overflow-hidden">
          <div class="lib-page lib-page--detail" data-app-library-detail="" data-film={current.mediaKey}>
            <LibraryToolbar mode="detail" title={current.title} />
            <div class="lib-page__scroll" ref={scrollRef} data-app-library-scroll="">
              <section class="lib-dt-hero" data-app-film-detail="">
                <div
                  class="lib-dt-hero__bg"
                  style={backdrop ? { backgroundImage: `url("${backdrop}")` } : undefined}
                  aria-hidden="true"
                />
                <div class="lib-dt-hero__shade" aria-hidden="true" />
                <div class="lib-dt-hero__content">
                  <div class="lib-dt-poster">
                    {current.posterUrl
                      ? <img src={current.posterUrl} alt={`${current.title} 海报`} onError={(event) => { (event.currentTarget as HTMLImageElement).style.opacity = '0' }} />
                      : <span class="lib-dt-poster__fallback"><Icon name={I.FILE_VIDEO} size="lg" aria-hidden="true" /></span>}
                  </div>
                  <div class={['lib-dt-info', !showKicker && 'no-kicker']}>
                    {showKicker && (
                      <div class="lib-dt-kicker">
                        <span>
                          {current.code ? <span class="lib-dt-code">{current.code}</span> : current.categoryLabel}
                          {current.originalTitle ? ` · ${current.originalTitle}` : ''}
                        </span>
                      </div>
                    )}
                    <h1>{filmDisplayTitle(current)}</h1>
                    <div class="lib-dt-meta">
                      {current.year && <span>{current.year}</span>}
                      {runtime && (
                        <>
                          {current.year && <i class="lib-dt-dot" aria-hidden="true" />}
                          <span>{runtime}</span>
                        </>
                      )}
                      {current.genres.length > 0 && (
                        <>
                          {(current.year || runtime) && <i class="lib-dt-dot" aria-hidden="true" />}
                          <span>{current.genres.join(' / ')}</span>
                        </>
                      )}
                      {current.rating !== undefined && (
                        <>
                          {(current.year || runtime || current.genres.length > 0) && <i class="lib-dt-dot" aria-hidden="true" />}
                          <span class="lib-dt-rate">
                            {`${formatRating(current.rating)} 分${current.ratingSource ? ` · ${current.ratingSource}` : ''}`}
                          </span>
                        </>
                      )}
                      {current.recordTags.map(tag => <span class="lib-dt-tag" key={`record:${tag}`}>{tag}</span>)}
                    </div>
                    {current.plot && <p class="lib-dt-plot">{current.plot}</p>}
                    {(current.directors.length > 0 || current.actors.length > 0) && (
                      <dl class="lib-dt-credits">
                        {current.directors.length > 0 && (
                          <>
                            <dt>导演</dt>
                            <dd>{current.directors.join(' / ')}</dd>
                          </>
                        )}
                        {current.actors.length > 0 && (
                          <>
                            <dt>主演</dt>
                            <dd>{current.actors.slice(0, 8).map(actor => actor.name).join(' / ')}</dd>
                          </>
                        )}
                      </dl>
                    )}
                    {progress && (
                      <div class="lib-dt-progress" data-app-detail-progress="">
                        <span class="lib-dt-progline">{`已看 ${progress.percent}%`}</span>
                        <span class="lib-dt-progbar" aria-hidden="true"><i style={{ width: `${progress.percent}%` }} /></span>
                        {remaining !== undefined && <span>{`还剩 ${remaining} 分钟`}</span>}
                      </div>
                    )}
                    <div class="lib-dt-actions">
                      <button
                        type="button"
                        class="lib-btn lib-btn--primary lib-btn--lg"
                        data-action="detail-play"
                        disabled={!playbackTarget}
                        title={!playbackTarget ? '暂无可播放版本' : undefined}
                        onClick={primaryPlay}
                      >
                        <Icon name={I.PLAY} size="sm" aria-hidden="true" />
                        {progress ? `继续播放 ${progress.percent}%` : '播放'}
                      </button>
                      <button
                        type="button"
                        class="lib-btn lib-btn--ghost lib-btn--lg"
                        data-action="locate"
                        disabled={!locateTarget}
                        title={!locateTarget ? '暂无可定位版本' : undefined}
                        onClick={primaryLocate}
                      >
                        <Icon name={I.LIBRARY_LOCATE} size="sm" aria-hidden="true" />
                        定位到网盘
                      </button>
                    </div>
                  </div>
                </div>
              </section>
              <div class="lib-detail-body">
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
                  <div class="ver-list">
                    {current.versions.map((version, index) => (
                      <VersionCard
                        key={version.fileUid}
                        film={current}
                        version={version}
                        index={index}
                        isDefault={current.versions.length > 1 && current.defaultVersion?.fileUid === version.fileUid}
                        labels={data.labelsByFid[version.fid]}
                        folderName={data.folderNames[version.parentNativeId] ?? (version.parentNativeId === '0' ? '全部文件' : '')}
                        progressPercent={progress?.version?.fileUid === version.fileUid ? progress.percent : undefined}
                        onPlay={playVersion}
                        onLocate={locateVersion}
                        onOpenFolder={openFolder}
                      />
                    ))}
                  </div>
                  <div class="ver-foot" data-app-detail-foot="">
                    <span class="ver-foot__item">
                      <Icon name={I.LIBRARY_FOLDER} size="sm" aria-hidden="true" />
                      <span>所在目录</span>
                      <b>{folderNamesText.value}</b>
                    </span>
                    <span class="ver-foot__item">
                      <Icon name={I.TAG} size="sm" aria-hidden="true" />
                      <span>115 标签</span>
                      <b>{tagNamesText.value}</b>
                    </span>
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
          </div>
        </Main>
      )
    }
  },
})
