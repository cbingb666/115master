import type { Subtitle } from '@115master/player-features'
import type { PlaybackEvent } from '@115master/player-session'
import type { XPlayerExposed } from '@115master/player-ui'
import type { LibraryFilm, LibraryVersion } from './model'
import { unsafeWindow } from '$'
import { XPlayer } from '@115master/player-ui'
import { computed, defineComponent, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { I, Icon } from '@/icons'
import { subtitleSourceLabel } from '@/pages/video/data/subtitleSourceLabel'
import { useDataHistory } from '@/pages/video/data/useDataHistory'
import { useDataVideoSources } from '@/pages/video/data/useVideoSource'
import { videoDriverOptions } from '@/pages/video/driverOptions'
import { decodeSubtitleText } from '@/utils/encoding'
import { formatClock, resolveStartTime } from './model'
import { closeLibraryCinema, libraryUi } from './state'
import { useLibraryDataStore } from './store'

const CinemaSession = defineComponent({
  name: 'LibraryCinemaSession',
  props: {
    filmKey: { type: String, required: true },
    versionUid: { type: String, default: undefined },
    startTime: { type: Number, default: undefined },
  },
  setup(props) {
    const data = useLibraryDataStore()
    const preferences = usePlayerPreferences()
    const router = useRouter()
    const route = useRoute()
    const xplayerRef = ref<XPlayerExposed>()

    const sources = useDataVideoSources(() => preferences.value.autoSwitchOnBuffering)
    const history = useDataHistory()
    const emptySubtitles = shallowRef<Subtitle[] | null>([])
    const subtitlesReady = ref(true)
    const subtitlesLoading = ref(false)

    const film = computed<LibraryFilm | undefined>(() => data.findFilm(props.filmKey))
    const versions = computed(() => film.value?.versions ?? [])
    const activeUid = ref<string | undefined>(props.versionUid)
    const activeVersion = computed<LibraryVersion | undefined>(() => {
      const list = versions.value
      if (activeUid.value) {
        const picked = list.find(version => version.fileUid === activeUid.value)
        if (picked)
          return picked
      }
      return film.value?.progress?.version
        ?? film.value?.defaultVersion
        ?? list[0]
    })

    const loading = ref(false)
    const loadError = ref('')
    const paused = ref(true)
    const currentTime = ref(0)
    const duration = ref(0)
    const startAt = ref<number | undefined>(props.startTime)

    let loadSeq = 0
    let shutdownDone = false

    const progressPercent = computed(() => {
      if (!duration.value || duration.value <= 0)
        return 0
      return Math.max(0, Math.min(100, (currentTime.value / duration.value) * 100))
    })
    const backdrop = computed(() => film.value?.backdropUrl || film.value?.posterUrl)

    function startTimeFor(version: LibraryVersion, firstLoad: boolean): number | undefined {
      const progress = film.value?.progress
      if (firstLoad && props.startTime !== undefined) {
        if (!props.versionUid || props.versionUid === version.fileUid)
          return props.startTime
      }
      if (progress && progress.version?.fileUid === version.fileUid)
        return resolveStartTime(progress, version)
      return undefined
    }

    function syncPaused() {
      const player = xplayerRef.value
      if (player)
        paused.value = player.isPaused
    }

    function loadVersion(version: LibraryVersion, firstLoad: boolean) {
      const seq = ++loadSeq
      sources.clear()
      history.clear()
      const start = startTimeFor(version, firstLoad)
      startAt.value = start
      currentTime.value = start ?? 0
      duration.value = version.durationSec ?? 0
      paused.value = true
      loadError.value = ''
      if (!version.pickCode) {
        loading.value = false
        loadError.value = '这个版本缺少播放地址，暂时无法播放'
        return
      }
      loading.value = true
      void history.fetch(version.pickCode).catch(() => {})
      void sources.fetch(version.pickCode, preferences.value.quality).then(() => {
        if (seq !== loadSeq)
          return
        if (!sources.initialList.value.length && !sources.error.value && !loadError.value) {
          loading.value = false
          loadError.value = '未能获取播放地址，请稍后重试'
        }
      })
    }

    watch(
      () => activeVersion.value?.fileUid,
      (_uid, previous) => {
        const version = activeVersion.value
        if (!version)
          return
        const firstLoad = previous === undefined
        loadVersion(version, firstLoad)
      },
      { immediate: true },
    )

    watch(
      () => sources.initialList.value.length,
      (length) => {
        if (length > 0) {
          loading.value = false
          loadError.value = ''
        }
      },
    )

    watch(
      () => sources.error.value,
      (error) => {
        if (error) {
          loading.value = false
          loadError.value = error.message || '未能获取播放地址'
        }
      },
    )

    function matches(mediaId: string) {
      return mediaId === activeVersion.value?.pickCode
    }

    function handleTimeupdate(event: PlaybackEvent) {
      if (!matches(event.mediaId))
        return
      currentTime.value = event.seconds
      const playerDuration = xplayerRef.value?.duration
      if (playerDuration && Number.isFinite(playerDuration) && playerDuration > 0)
        duration.value = playerDuration
      history.handleTimeupdate(event.seconds)
      syncPaused()
    }

    function handlePaused(event: PlaybackEvent) {
      if (!matches(event.mediaId))
        return
      paused.value = true
      currentTime.value = event.seconds
      history.handlePause(event.seconds)
    }

    function handleSeeking(event: PlaybackEvent) {
      if (!matches(event.mediaId))
        return
      history.handleSeeking()
    }

    function handleSeeked(event: PlaybackEvent) {
      if (!matches(event.mediaId))
        return
      currentTime.value = event.seconds
      history.handleSeek(event.seconds)
    }

    function handleRestored(event: { mediaId: string, seconds: number }) {
      if (!matches(event.mediaId))
        return
      currentTime.value = event.seconds
      history.handleRestored(event.seconds)
    }

    function handleEnded(event: PlaybackEvent) {
      if (!matches(event.mediaId))
        return
      paused.value = true
      currentTime.value = event.seconds
      if (!duration.value)
        duration.value = event.seconds
      history.handleEnded(event.seconds)
    }

    function handleCanplay(event: PlaybackEvent) {
      if (!matches(event.mediaId))
        return
      loading.value = false
      syncPaused()
      window.setTimeout(syncPaused, 0)
    }

    function handleError(event: PlaybackEvent) {
      if (!matches(event.mediaId) || !sources.initialList.value.length)
        return
      const cause = 'cause' in event ? event.cause : undefined
      loading.value = false
      loadError.value = cause instanceof Error && cause.message ? cause.message : '播放失败，可切换版本或重试'
    }

    async function togglePlay() {
      if (loading.value || loadError.value || !xplayerRef.value)
        return
      await xplayerRef.value.togglePlay()
      await nextTick()
      syncPaused()
      window.setTimeout(syncPaused, 0)
    }

    function selectVersion(version: LibraryVersion) {
      if (version.fileUid === activeVersion.value?.fileUid || !version.pickCode)
        return
      activeUid.value = version.fileUid
    }

    function retry() {
      const version = activeVersion.value
      if (!version)
        return
      loadVersion(version, false)
    }

    function finishSession(refreshRecent = true) {
      if (shutdownDone)
        return
      shutdownDone = true
      history.flush('leave')
      closeLibraryCinema()
      if (refreshRecent)
        void data.refreshRecentNow()
    }

    function exitCinema() {
      finishSession(true)
    }

    function locateActive() {
      const version = activeVersion.value
      if (!version)
        return
      const returnPath = route.fullPath
      const parent = version.parentNativeId || '0'
      if (xplayerRef.value && !xplayerRef.value.isPaused)
        void xplayerRef.value.togglePlay()
      finishSession(true)
      void router.push({
        path: parent === '0' ? '/drive' : `/drive/${parent}`,
        query: {
          locate: version.fid,
          from: 'library',
          return: returnPath,
        },
      })
    }

    function isEditableTarget(target: EventTarget | null) {
      if (!(target instanceof HTMLElement))
        return false
      if (target.isContentEditable)
        return true
      const tag = target.tagName
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
    }

    function hasOpenDialog() {
      for (const element of document.querySelectorAll<HTMLElement>('dialog[open], [role="dialog"][aria-modal="true"]')) {
        if (element.hasAttribute('data-app-library-cinema'))
          continue
        if (element instanceof HTMLDialogElement) {
          if (element.open)
            return true
        }
        else if (element.getClientRects().length > 0) {
          return true
        }
      }
      return false
    }

    let spaceKeyHandled = false

    function handleKeydown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.metaKey || event.ctrlKey || event.altKey)
        return
      if (isEditableTarget(event.target) || hasOpenDialog())
        return
      if (event.key === ' ' || event.code === 'Space') {
        event.preventDefault()
        spaceKeyHandled = true
        void togglePlay()
      }
      else if (event.key === 'Escape') {
        event.preventDefault()
        exitCinema()
      }
    }

    function handleKeyup(event: KeyboardEvent) {
      if (!spaceKeyHandled)
        return
      if (event.key !== ' ' && event.code !== 'Space')
        return
      spaceKeyHandled = false
      event.preventDefault()
      event.stopPropagation()
    }

    onMounted(() => {
      document.addEventListener('keydown', handleKeydown, true)
      document.addEventListener('keyup', handleKeyup, true)
    })

    onBeforeUnmount(() => {
      document.removeEventListener('keydown', handleKeydown, true)
      document.removeEventListener('keyup', handleKeyup, true)
      finishSession(true)
    })

    function playerThemeElement() {
      return document.getElementById('my-app') ?? document.body
    }

    function renderPlayer(version: LibraryVersion) {
      return (
        <XPlayer
          ref={xplayerRef}
          mediaId={version.pickCode ?? ''}
          hostWindow={unsafeWindow}
          themeElement={playerThemeElement}
          decodeSubtitleText={decodeSubtitleText}
          subtitleSourceLabel={subtitleSourceLabel}
          progressBarLayout={preferences.value.progressBarLayout}
          driverOptions={videoDriverOptions}
          controlsDisabled={true}
          showPlaylist={false}
          volume={preferences.value.volume}
          onUpdate:volume={value => preferences.value.volume = value}
          muted={preferences.value.muted}
          onUpdate:muted={value => preferences.value.muted = value}
          playbackRate={preferences.value.playbackRate}
          onUpdate:playbackRate={value => preferences.value.playbackRate = value}
          quality={preferences.value.quality}
          onUpdate:quality={value => preferences.value.quality = value}
          autoLoadThumbnails={false}
          disabledHDR={preferences.value.disabledHDR}
          thumbnailsSamplingInterval={preferences.value.thumbnailsSamplingInterval}
          autoPlay={true}
          autoSwitchOnBuffering={preferences.value.autoSwitchOnBuffering}
          shortcutsPreference={preferences.value.shortcutsPreference}
          longPressPlaybackRate={preferences.value.longPressPlaybackRate}
          seekSeconds={preferences.value.seekSeconds}
          highSpeedSeekSeconds={preferences.value.highSpeedSeekSeconds}
          percentageSeek={preferences.value.percentageSeek}
          subtitleAppearance={preferences.value.subtitleAppearance}
          videoTitle={version.fileName}
          captureAutoSave={false}
          captureIncludeSubtitle={false}
          preferredCore={preferences.value.preferredCore}
          class="lib-cinema__player"
          sources={sources.initialList}
          fallbackSources={sources.fallbackSources.value}
          sourceError={sources.error.value}
          onSourceRetry={retry}
          subtitles={emptySubtitles}
          startTime={startAt.value}
          lastTime={0}
          subtitlesLoading={subtitlesLoading}
          subtitlesReady={subtitlesReady}
          onPaused={handlePaused}
          onTimeupdate={handleTimeupdate}
          onSeeking={handleSeeking}
          onSeeked={handleSeeked}
          onRestored={handleRestored}
          onCanplay={handleCanplay}
          onEnded={handleEnded}
          onError={handleError}
        />
      )
    }

    return () => {
      const currentFilm = film.value
      const version = activeVersion.value
      return (
        <div
          class={['lib-cinema', paused.value && 'is-paused']}
          data-app-library-cinema=""
          data-film={props.filmKey}
          role="dialog"
          aria-modal="true"
          aria-label={currentFilm ? `影厅 · ${currentFilm.title}` : '影厅'}
        >
          <div
            class="lib-cinema__bg"
            style={backdrop.value ? { backgroundImage: `url("${backdrop.value}")` } : undefined}
            aria-hidden="true"
          />
          <div class="lib-cinema__shade" aria-hidden="true" />
          <header class="lib-cinema__top">
            <button type="button" class="lib-cinema__back" data-action="cinema-back" onClick={exitCinema}>
              <Icon name={I.CHEVRON_LEFT} size="sm" aria-hidden="true" />
              返回
            </button>
            <div class="lib-cinema__title">
              <strong>{currentFilm?.title ?? '影厅'}</strong>
              {version && <span>{version.fileName}</span>}
            </div>
            {versions.value.length > 1 && (
              <div class="lib-cinema__versions" role="group" aria-label="切换版本">
                {versions.value.map(item => (
                  <button
                    type="button"
                    key={item.fileUid}
                    class={['lib-cinema__pill', item.fileUid === version?.fileUid && 'is-on']}
                    data-action="cinema-version"
                    data-file-uid={item.fileUid}
                    aria-pressed={item.fileUid === version?.fileUid}
                    disabled={item.presence === 'missing' || !item.pickCode}
                    onClick={() => selectVersion(item)}
                  >
                    {item.formatLabel}
                  </button>
                ))}
              </div>
            )}
            <span class="lib-cinema__top-spacer" />
            <button
              type="button"
              class="lib-cinema__ghost"
              data-action="cinema-locate"
              disabled={!version}
              onClick={locateActive}
            >
              <Icon name={I.LIBRARY_LOCATE} size="sm" aria-hidden="true" />
              定位到网盘
            </button>
            <button type="button" class="lib-cinema__ghost" data-action="cinema-exit" onClick={exitCinema}>
              退出影厅
            </button>
          </header>
          <div class="lib-cinema__stage">
            {currentFilm && version
              ? (
                  <div
                    class={['lib-cinema__screen', paused.value && 'is-paused']}
                    data-cinema-screen=""
                    data-cinema-state={paused.value ? 'paused' : 'playing'}
                  >
                    {renderPlayer(version)}
                    {loading.value && !loadError.value && (
                      <div class="lib-cinema__loading" data-app-cinema-loading="">
                        <span class="lib-cinema__spinner" aria-hidden="true" />
                        <span>正在准备播放…</span>
                      </div>
                    )}
                    {loadError.value && (
                      <div class="lib-cinema__error" role="alert">
                        <p>{loadError.value}</p>
                        <button type="button" class="lib-cinema__ghost" onClick={retry}>重试</button>
                      </div>
                    )}
                    {!loading.value && !loadError.value && (
                      <button
                        type="button"
                        class="lib-cinema__center"
                        data-action="cinema-toggle"
                        aria-label={paused.value ? '播放' : '暂停'}
                        aria-pressed={!paused.value}
                        onClick={() => void togglePlay()}
                      >
                        <Icon name={paused.value ? I.PLAY : I.PAUSE} size="lg" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                )
              : (
                  <div class="lib-cinema__empty">
                    <p>{data.loading ? '正在载入影片…' : '影片尚未载入，无法进入影厅'}</p>
                  </div>
                )}
          </div>
          <footer class="lib-cinema__bottom">
            <span class="lib-cinema__time" data-app-cinema-time="">
              {formatClock(currentTime.value)}
              <i>/</i>
              {formatClock(duration.value)}
            </span>
            <div
              class="lib-cinema__bar"
              role="progressbar"
              aria-label="播放进度"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progressPercent.value)}
            >
              <i style={{ width: `${progressPercent.value}%` }} />
            </div>
            <span class="lib-cinema__hint">Space 播放/暂停 · Esc 退出</span>
          </footer>
        </div>
      )
    }
  },
})

export default defineComponent({
  name: 'LibraryCinema',
  setup() {
    return () => {
      const state = libraryUi.cinema
      if (!state)
        return null
      return (
        <CinemaSession
          key={`${state.filmKey}:${state.versionUid ?? ''}:${state.startTime ?? ''}`}
          filmKey={state.filmKey}
          versionUid={state.versionUid}
          startTime={state.startTime}
        />
      )
    }
  },
})
