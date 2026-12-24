import type { LibraryFilm, LibraryVersion } from './model'
import { computed, defineComponent, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Main } from '@/components'
import { I, Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'
import LibraryRail from './components/LibraryRail'
import LibraryToolbar from './components/LibraryToolbar'
import VersionCard from './components/VersionCard'
import LibraryCinema from './LibraryCinema'
import {
  formatRating,
  formatRuntime,
  relatedFilms,
  resolveStartTime,
} from './model'
import { closeLibraryCinema, libraryUi, openLibraryCinema } from './state'
import { useLibraryDataStore } from './store'

export default defineComponent({
  name: 'LibraryFilmDetailPage',
  setup() {
    const route = useRoute()
    const router = useRouter()
    const mediaLibrary = useMediaLibraryStore()
    const data = useLibraryDataStore()
    const scrollRef = ref<HTMLElement | null>(null)

    const mediaKey = computed(() => {
      const params = route.params
      return 'mediaKey' in params && typeof params.mediaKey === 'string' ? params.mediaKey : ''
    })
    const film = computed<LibraryFilm | undefined>(() => data.findFilm(mediaKey.value))
    const related = computed(() => film.value ? relatedFilms(film.value, data.films) : [])

    const scanning = computed(() => {
      const snapshot = mediaLibrary.snapshot
      return snapshot.enabled && (
        snapshot.syncing
        || snapshot.indexPhase === 'scanning_full'
        || snapshot.indexPhase === 'syncing_incremental'
        || mediaLibrary.displayState === 'building'
      )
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
      if (previous)
        scrollRef.value?.scrollTo({ top: 0 })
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

    function playVersion(version: LibraryVersion, useProgress = false) {
      const current = film.value
      if (!current || !version.pickCode)
        return
      if (libraryUi.cinema)
        closeLibraryCinema()
      const progress = useProgress && current.progress && current.progress.version?.fileUid === version.fileUid
        ? current.progress
        : undefined
      const startTime = resolveStartTime(progress, version)
      openLibraryCinema({
        filmKey: current.mediaKey,
        versionUid: version.fileUid,
        ...(startTime !== undefined ? { startTime } : {}),
      })
    }

    function locateVersion(version: LibraryVersion) {
      const returnPath = route.fullPath
      closeLibraryCinema()
      void router.push({
        path: `/drive/${version.parentNativeId || '0'}`,
        query: {
          locate: version.fid,
          from: 'library',
          return: returnPath,
        },
      })
    }

    function openFolder(version: LibraryVersion) {
      void router.push(version.parentNativeId && version.parentNativeId !== '0' ? `/drive/${version.parentNativeId}` : '/drive')
    }

    function openFilm(target: LibraryFilm) {
      void router.push({ name: 'library-film', params: { mediaKey: target.mediaKey } })
    }

    function primaryPlay() {
      const current = film.value
      if (!current)
        return
      const version = current.progress?.version ?? current.defaultVersion
      if (version)
        playVersion(version, Boolean(current.progress))
    }

    function primaryLocate() {
      const current = film.value
      if (!current)
        return
      const version = current.progress?.version ?? current.defaultVersion
      if (version)
        locateVersion(version)
    }

    function renderNotFound() {
      return (
        <div class="lib-detail-missing">
          <Icon name={I.MEDIA_LIBRARY} size="lg" aria-hidden="true" />
          <h1>影片尚未载入</h1>
          <p>这条影片记录可能已被移除，或影库还在扫描中。</p>
          <button type="button" class="lib-btn lib-btn--soft" onClick={() => void router.push({ name: 'library' })}>
            返回影库
          </button>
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
              <LibraryCinema />
            </div>
          </Main>
        )
      }
      const backdrop = current.backdropUrl || current.posterUrl
      const primaryVersion = current.progress?.version ?? current.defaultVersion
      const runtime = formatRuntime(current.durationSec)
      const tagsById = data.tagsById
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
                  <div class="lib-dt-info">
                    <div class="lib-dt-kicker">
                      <span>{current.categoryLabel}</span>
                      {current.ratingSource && (
                        <>
                          <i aria-hidden="true" />
                          <span>{current.ratingSource}</span>
                        </>
                      )}
                    </div>
                    <h1>{current.title}</h1>
                    {current.originalTitle && <p class="lib-dt-original">{current.originalTitle}</p>}
                    <div class="lib-dt-meta">
                      {current.year && <span>{current.year}</span>}
                      {runtime && <span>{runtime}</span>}
                      {current.rating !== undefined && (
                        <span class="lib-dt-rate">
                          ★
                          {formatRating(current.rating)}
                        </span>
                      )}
                      {current.genres.map(genre => <span class="lib-dt-genre" key={genre}>{genre}</span>)}
                      {current.recordTags.map(tag => <span class="lib-dt-tag" key={`record:${tag}`}>{tag}</span>)}
                    </div>
                    {current.plot && <p class="lib-dt-plot">{current.plot}</p>}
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
                      {current.labelIds.length > 0 && (
                        <>
                          <dt>115 标签</dt>
                          <dd class="lib-dt-taglist">
                            {current.labelIds.map(id => (
                              <span key={id} class="lib-file-tag" style={tagsById[id]?.color ? { '--tag-color': tagsById[id]!.color } : undefined}>
                                {tagsById[id]?.name ?? id}
                              </span>
                            ))}
                          </dd>
                        </>
                      )}
                    </dl>
                    {current.progress && (
                      <div class="lib-dt-progress" data-app-detail-progress="">
                        <span class="lib-dt-progline">{`已看 ${current.progress.percent}%`}</span>
                        <span class="lib-dt-progbar" aria-hidden="true"><i style={{ width: `${current.progress.percent}%` }} /></span>
                      </div>
                    )}
                    <div class="lib-dt-actions">
                      <button
                        type="button"
                        class="lib-btn lib-btn--primary lib-btn--lg"
                        data-action="detail-play"
                        disabled={!primaryVersion?.pickCode}
                        onClick={primaryPlay}
                      >
                        <Icon name={I.PLAY} size="sm" aria-hidden="true" />
                        {current.progress ? `继续播放 ${current.progress.percent}%` : '进入影厅'}
                      </button>
                      <button
                        type="button"
                        class="lib-btn lib-btn--ghost lib-btn--lg"
                        data-action="locate"
                        disabled={!primaryVersion}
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
                {scanning.value && (
                  <div class="lib-banner lib-banner--scan">
                    <span class="lib-banner__dot is-busy" aria-hidden="true" />
                    <span>影库正在扫描与匹配，新版本会自动出现在这里</span>
                    <button type="button" class="lib-banner__btn" onClick={() => mediaLibrary.openPanel('home')}>查看进度</button>
                  </div>
                )}
                <section class="lib-dt-files">
                  <div class="lib-sec-head">
                    <h2>文件与版本</h2>
                    <span class="lib-sec-cnt">{`${current.versions.length} 个版本`}</span>
                    <span class="lib-sec-sub">同一部影片的不同文件会聚合在一起</span>
                  </div>
                  <div class="lib-file-list">
                    {current.versions.map((version, index) => (
                      <VersionCard
                        key={version.fileUid}
                        film={current}
                        version={version}
                        index={index}
                        isDefault={current.versions.length > 1 && current.defaultVersion?.fileUid === version.fileUid}
                        labels={data.labelsByFid[version.fid] ?? []}
                        folderName={data.folderNames[version.parentNativeId] ?? (version.parentNativeId === '0' ? '全部文件' : '')}
                        progressPercent={current.progress?.version?.fileUid === version.fileUid ? current.progress.percent : undefined}
                        onPlay={version => playVersion(version, true)}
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
                      subtitle="相似题材与演职员"
                      films={related.value}
                      onOpen={openFilm}
                    />
                  </section>
                )}
              </div>
            </div>
            <LibraryCinema />
          </div>
        </Main>
      )
    }
  },
})
