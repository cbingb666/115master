import type { SeekResult } from '@115master/player-session'
import type { ActionKey } from '@115master/shared/shortcuts'
import type { PropType, SlotsType, VNodeChild } from 'vue'
import type { PlayerWarning } from './components/Controls/SourceWarning'
import type { HudMessage } from './components/HUD/types'
import type { ProgressCuePresentation, XPlayerEmit, XPlayerProps } from './types'
import { DEFAULT_SUBTITLE_APPEARANCE } from '@115master/player-features'
import { isEditableElement } from '@115master/shared/shortcuts'
import { ActionMenu, Button, PopupHost, useToast } from '@115master/ui'
import { useEventListener } from '@vueuse/core'
import { computed, defineComponent, onBeforeUnmount, shallowRef, Teleport, watch } from 'vue'
import CaptureClipToolbar from './components/Controls/CaptureClipToolbar'
import CaptureResultCard from './components/Controls/CaptureResultCard'
import CaptureShutterFlash from './components/Controls/CaptureShutterFlash'
import CaptureStatusDock from './components/Controls/CaptureStatusDock'
import ControlsBar from './components/Controls/ControlBar'
import ControlsHeader from './components/Controls/ControlHeader'
import ControlsMask from './components/Controls/ControlMask'
import ImmersiveProgressBar from './components/Controls/ImmersiveProgressBar'
import Controls from './components/Controls/index'
import ResumePlayback from './components/Controls/ResumePlayback'
import SeekHint from './components/Controls/SeekHint'
import SourceWarning from './components/Controls/SourceWarning'
import HUD from './components/HUD/HUD'
import Loading from './components/Loading/index'
import PipOverlay from './components/Pip/PipOverlay'
import PipPlaceholder from './components/Pip/PipPlaceholder'
import PlayAnimation from './components/PlayAnimation/index'
import PlaybackInfo from './components/PlaybackInfo/index'
import PlayerErrorFeedback from './components/PlayerErrorFeedback'
import PlayerViewport from './components/PlayerViewport'
import Subtitle from './components/Subtitle/index'
import VideoColorDebugOverlay from './components/VideoColorDebugOverlay'
import { usePlayerProvide } from './hooks/usePlayerProvide'
import './player-backdrop.css'

export type PlayerHudNotice = Omit<HudMessage, 'timestamp'>

export interface PlayerHeaderMenu {
  menuOpen: boolean
  openMenu: (position: { x: number, y: number }) => void
}

export interface XPlayerExposed {
  togglePlay: () => Promise<void>
  interruptSource: () => void
  seekTo: (seconds: number) => Promise<SeekResult>
  wakeControls: () => void
  showHud: (notice: PlayerHudNotice) => void
  getShortcutTip: (action: ActionKey) => string
  readonly duration: number
  readonly resumeState: 'waiting' | 'ready' | 'cancelled'
  readonly isPaused: boolean
  readonly isInterrupted: boolean
  readonly hasOpenOverlay: boolean
}

export default defineComponent({
  name: 'XPlayer',
  props: {
    preferredCore: String as PropType<XPlayerProps['preferredCore']>,
    mediaId: { type: String, required: true },
    hostWindow: Object as PropType<XPlayerProps['hostWindow']>,
    themeElement: Function as PropType<XPlayerProps['themeElement']>,
    decodeSubtitleText: Function as PropType<XPlayerProps['decodeSubtitleText']>,
    subtitlePreviewBindings: Object as PropType<XPlayerProps['subtitlePreviewBindings']>,
    subtitleSourceLabel: Function as PropType<XPlayerProps['subtitleSourceLabel']>,
    progressBarLayout: String as PropType<XPlayerProps['progressBarLayout']>,
    driverOptions: Object as PropType<XPlayerProps['driverOptions']>,
    preparedPlayback: Object as PropType<XPlayerProps['preparedPlayback']>,
    sources: { type: Object as PropType<XPlayerProps['sources']>, required: true },
    fallbackSources: Object as PropType<XPlayerProps['fallbackSources']>,
    sourceError: Error,
    onSourceRetry: Function as PropType<XPlayerProps['onSourceRetry']>,
    sourceErrorAction: Object as PropType<XPlayerProps['sourceErrorAction']>,
    showPlaylist: { type: Boolean, required: true },
    controlsDisabled: Boolean,
    volume: { type: Number, required: true },
    muted: { type: Boolean, required: true },
    playbackRate: { type: Number, required: true },
    subtitles: { type: Object as PropType<XPlayerProps['subtitles']>, required: true },
    subtitlesReady: { type: Object as PropType<XPlayerProps['subtitlesReady']>, required: true },
    subtitlesLoading: { type: Object as PropType<XPlayerProps['subtitlesLoading']>, required: true },
    subtitlesFailedSources: Object as PropType<XPlayerProps['subtitlesFailedSources']>,
    onSubtitleRetry: Function as PropType<XPlayerProps['onSubtitleRetry']>,
    onSubtitlePick: Function as PropType<XPlayerProps['onSubtitlePick']>,
    subtitlePickLabel: String,
    subtitlePickAriaLabel: String,
    subtitleSearchKeyword: String,
    onSubtitleSearch: Function as PropType<XPlayerProps['onSubtitleSearch']>,
    subtitleAppearance: {
      type: Object as PropType<XPlayerProps['subtitleAppearance']>,
      default: () => ({ ...DEFAULT_SUBTITLE_APPEARANCE }),
    },
    startTime: Number,
    lastTime: Number,
    autoLoadThumbnails: { type: Boolean, required: true },
    autoSwitchOnBuffering: { type: Boolean, default: true },
    autoPlay: { type: Boolean, required: true },
    quality: { type: Number, default: 0 },
    disabledHDR: { type: Boolean, required: true },
    thumbnailsSamplingInterval: { type: Number, required: true },
    shortcutsPreference: { type: Object as PropType<XPlayerProps['shortcutsPreference']>, required: true },
    longPressPlaybackRate: { type: Number, required: true, default: 15 },
    seekSeconds: { type: Number, required: true, default: 5 },
    highSpeedSeekSeconds: { type: Number, required: true, default: 30 },
    percentageSeek: { type: Number, required: true, default: 10 },
    hasPrevious: Boolean,
    hasNext: Boolean,
    shortcutsExt: Object as PropType<XPlayerProps['shortcutsExt']>,
    contextMenuGroups: Function as PropType<XPlayerProps['contextMenuGroups']>,
    playlistCount: Number,
    playlistIndex: Number,
    onThumbnailRequest: Function as PropType<XPlayerProps['onThumbnailRequest']>,
    onThumbnailPreview: Function as PropType<XPlayerProps['onThumbnailPreview']>,
    thumbnailDebug: Object as PropType<XPlayerProps['thumbnailDebug']>,
    thumbnailWarning: Object as PropType<XPlayerProps['thumbnailWarning']>,
    onSubtitleChange: Function as PropType<XPlayerProps['onSubtitleChange']>,
    onCanplay: Function as PropType<XPlayerProps['onCanplay']>,
    onPaused: Function as PropType<XPlayerProps['onPaused']>,
    onTimeupdate: Function as PropType<XPlayerProps['onTimeupdate']>,
    onSeeking: Function as PropType<XPlayerProps['onSeeking']>,
    onSeeked: Function as PropType<XPlayerProps['onSeeked']>,
    onEnded: Function as PropType<XPlayerProps['onEnded']>,
    onRestored: Function as PropType<XPlayerProps['onRestored']>,
    onError: Function as PropType<XPlayerProps['onError']>,
    videoTitle: String,
    captureAutoSave: Boolean,
    captureIncludeSubtitle: { type: Boolean, default: undefined },
    captureGifPreset: String as PropType<XPlayerProps['captureGifPreset']>,
    captureAdapter: Object as PropType<XPlayerProps['captureAdapter']>,
  },
  emits: {
    'update:subtitleAppearance': (..._args: XPlayerEmit['update:subtitleAppearance']) => true,
    'update:captureIncludeSubtitle': (..._args: XPlayerEmit['update:captureIncludeSubtitle']) => true,
    'update:captureGifPreset': (..._args: XPlayerEmit['update:captureGifPreset']) => true,
    'update:showPlaylist': (..._args: XPlayerEmit['update:showPlaylist']) => true,
    'update:volume': (..._args: XPlayerEmit['update:volume']) => true,
    'update:muted': (..._args: XPlayerEmit['update:muted']) => true,
    'update:playbackRate': (..._args: XPlayerEmit['update:playbackRate']) => true,
    'update:autoLoadThumbnails': (..._args: XPlayerEmit['update:autoLoadThumbnails']) => true,
    'update:autoPlay': (..._args: XPlayerEmit['update:autoPlay']) => true,
    'update:quality': (..._args: XPlayerEmit['update:quality']) => true,
    'update:disabledHDR': (..._args: XPlayerEmit['update:disabledHDR']) => true,
    'update:thumbnailsSamplingInterval': (..._args: XPlayerEmit['update:thumbnailsSamplingInterval']) => true,
    'update:shortcutsPreference': (..._args: XPlayerEmit['update:shortcutsPreference']) => true,
    'update:longPressPlaybackRate': (..._args: XPlayerEmit['update:longPressPlaybackRate']) => true,
    'update:seekSeconds': (..._args: XPlayerEmit['update:seekSeconds']) => true,
    'update:highSpeedSeekSeconds': (..._args: XPlayerEmit['update:highSpeedSeekSeconds']) => true,
    'update:percentageSeek': (..._args: XPlayerEmit['update:percentageSeek']) => true,
    'playPrevious': (..._args: XPlayerEmit['playPrevious']) => true,
    'playNext': (..._args: XPlayerEmit['playNext']) => true,
    'openPreferences': (..._args: XPlayerEmit['openPreferences']) => true,
  },
  slots: Object as SlotsType<{
    /** 头部返回入口 */
    headerLeading?: () => VNodeChild
    /** 头部左侧插槽 */
    headerLeft: (menu: PlayerHeaderMenu) => VNodeChild
    /** 头部辅助信息 */
    headerDetails?: () => VNodeChild
    /** 头部右侧插槽 */
    headerRight: () => VNodeChild
    /** 进度条上方的扩展操作 */
    controlActions?: () => VNodeChild
    progressCue?: (presentation: ProgressCuePresentation) => VNodeChild
    overlay?: () => VNodeChild
    sideDrawer?: () => VNodeChild
  }>,
  setup(props, { emit, expose, slots }) {
    /** 根元素 */
    const rootRef = shallowRef<HTMLElement | null>(null)
    /** 原生视频元素 */
    const playerElementRef = shallowRef<HTMLDivElement | null>(null)
    const mediaViewportRef = shallowRef<HTMLDivElement | null>(null)
    /** 视频播放器上下文 */
    const ctx = usePlayerProvide(
      {
        rootRef,
        playerElementRef,
      },
      props,
      emit,
    )

    const {
      fullscreen,
      pictureInPicture,
      source,
      transform,
      zoom,
      playerCore,
      controls,
      contextMenu,
    } = ctx

    const toast = useToast()
    watch(() => source.recovery.value?.cause, () => {
      if (source.recovery.value?.reason === 'buffering')
        toast.info('缓冲过久，正在尝试其他播放方式')
    })
    const unregisterToastContext = toast.registerContext(() => {
      const safeTop = ctx.cssVar.safeAreaTop.value || '0px'
      const topStackOffset = (ctx.capture.hasActiveDock.value ? 48 : 0)
        + (ctx.capture.clipModeActive.value ? Math.ceil(ctx.controls.clipToolbarHeight.value || 48) + 8 : 0)
        + (ctx.hud.messages.value.length > 0 ? 48 : 0)
      const topOffset = topStackOffset > 0
        ? `calc(max(12px, ${safeTop}) + ${topStackOffset}px)`
        : `max(12px, ${safeTop})`
      return {
        surface: 'overlay',
        topOffset,
        stopActivationKeys: true,
      }
    })
    onBeforeUnmount(unregisterToastContext)

    watch(() => pictureInPicture.overlayHost.value, (host, _, onCleanup) => {
      if (!host)
        return
      const unregisterMirror = toast.registerPipMirror({
        container: host,
        window: host.ownerDocument.defaultView,
      })
      onCleanup(unregisterMirror)
    }, { immediate: true })

    function handlePopupActive(active: boolean) {
      ctx.popupActive.value = active
      controls.setHasOpenPopup(active)
      controls.setDisabledHideOnMouseLeave(active)
    }

    const warnings = computed(() => {
      const items: PlayerWarning[] = []
      const recovery = source.recovery.value
      if (recovery && recovery.kind !== 'switching') {
        const reason = {
          'video-track-loss': '视频轨道丢失',
          'dropped-frames': '视频严重丢帧',
          'playback-failed': '原播放方式不可用',
          'source-unavailable': '所选画质不可用',
          'buffering': '视频缓冲过久',
          'buffer-full': '播放缓冲区已满',
        }[recovery.reason]
        let result = '仍在使用当前播放方式'
        if (recovery.reason === 'buffer-full')
          result = '已缩短预缓冲并恢复播放'
        else if (recovery.kind === 'recovered')
          result = '已切换到其他播放方式'
        items.push({ kind: 'playback', message: `${reason}，${result}`, cause: recovery.cause })
      }
      const subtitleWarning = ctx.subtitles.warning.value
      if (subtitleWarning)
        items.push({ ...subtitleWarning, kind: 'subtitle' })
      const core = playerCore.value
      const hasFatalError = source.fatalError.value !== undefined
      if (!hasFatalError && source.current.value && recovery?.kind !== 'switching' && core && 'audioWarning' in core && core.audioWarning)
        items.push({ ...core.audioWarning, kind: 'audio' })
      if (!hasFatalError && props.thumbnailWarning)
        items.push({ ...props.thumbnailWarning, kind: 'thumbnail' })
      return items
    })

    function hasOpenOverlay() {
      return props.showPlaylist || ctx.subtitles.panelOpen.value || ctx.videoColor.panelOpen.value
        || contextMenu.visible.value || ctx.popupActive.value || ctx.modal.active.value || !!slots.overlay
    }

    function isZoomBlocked() {
      const core = playerCore.value
      return props.controlsDisabled || hasOpenOverlay() || ctx.playbackInfo.visible.value
        || pictureInPicture.isPip.value || source.isInterrupt.value || source.isSwitching.value
        || source.fatalError.value !== undefined || source.recovery.value?.kind === 'switching' || !source.current.value
        || !transform.geometry.value || !(core?.canplay || core?.manualStart === 'ready')
        || ctx.progressBar.isDragging.value || ctx.progressBar.isSeeking.value
    }

    watch(() => props.mediaId, zoom.reset, { flush: 'sync' })

    useEventListener('keydown', (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape'
        || event.defaultPrevented
        || fullscreen.isFullscreen.value
        || contextMenu.visible.value
        || ctx.popupActive.value
        || ctx.modal.active.value
        || isEditableElement(event.target)
      ) {
        return
      }
      if (ctx.capture.handleEscape())
        event.preventDefault()
    })

    function handleZoomWheel(event: WheelEvent) {
      const mode = event.deltaMode
      if (event.defaultPrevented || event.ctrlKey || !Number.isFinite(event.deltaY) || !event.deltaY
        || event.target !== event.currentTarget || isZoomBlocked()) {
        return
      }

      const bounds = mediaViewportRef.value?.getBoundingClientRect()
      if (!bounds?.width || !bounds.height)
        return

      event.preventDefault()
      let wheelPixels = event.deltaY
      if (mode === 1)
        wheelPixels *= 16
      else if (mode === 2)
        wheelPixels *= bounds.height

      zoom.adjust({
        wheelPixels,
        anchor: {
          x: event.clientX - bounds.left - bounds.width / 2,
          y: event.clientY - bounds.top - bounds.height / 2,
        },
      })
      controls.wake()
    }

    const isZoomApplied = computed(() => zoom.view.value.scale > 1 && !pictureInPicture.isPip.value)
    const zoomStyle = computed(() => {
      if (isZoomApplied.value) {
        const { scale, x, y } = zoom.view.value
        return { transform: `translate(${x}px, ${y}px) scale(${scale})` }
      }
    })

    expose({
      togglePlay: async () => playerCore.value?.togglePlay(),
      interruptSource: source.interruptSource,
      seekTo: async seconds => playerCore.value?.seek(seconds) ?? 'cancelled',
      wakeControls: controls.wake,
      showHud: ctx.hud.show,
      getShortcutTip: ctx.shortcuts.getShortcutsTip,
      get duration() {
        return playerCore.value?.duration ?? 0
      },
      get resumeState() {
        const core = playerCore.value
        if (core?.seekRequested || ctx.progressBar.isDragging.value || pictureInPicture.isPip.value
          || source.isInterrupt.value || source.fatalError.value !== undefined) {
          return 'cancelled'
        }
        if (!core || !(core.canplay || core.manualStart === 'ready') || !Number.isFinite(core.duration) || core.duration <= 0
          || source.isSwitching.value || source.recovery.value?.kind === 'switching') {
          return 'waiting'
        }
        return 'ready'
      },
      get isPaused() {
        return playerCore.value?.paused ?? true
      },
      get isInterrupted() {
        return source.isInterrupt.value
      },
      get hasOpenOverlay() {
        return hasOpenOverlay()
      },
    } satisfies XPlayerExposed)

    function renderControls() {
      const leading = slots.headerLeading
      const details = slots.headerDetails
      const controlActions = slots.controlActions
      const progressCue = slots.progressCue
      const showControls = !props.controlsDisabled
      const lastTime = props.lastTime ?? 0

      return (
        <>
          {showControls && (
            <>
              <ControlsHeader
                v-slots={{
                  ...(leading && { leading: () => leading() }),
                  left: () => slots.headerLeft?.({ menuOpen: contextMenu.visible.value, openMenu: contextMenu.openAt }),
                  ...(details && { details: () => details() }),
                  right: () => (
                    <div class="flex items-center gap-2">
                      <SourceWarning warnings={warnings.value} />
                      {slots.headerRight?.()}
                    </div>
                  ),
                }}
              />
              <ControlsMask canPan={zoom.isZoomed.value && !isZoomBlocked()} onWheel={handleZoomWheel} />
              {pictureInPicture.mode.value !== 'document' && !slots.overlay && !source.isInterrupt.value && source.fatalError.value === undefined && source.recovery.value?.kind !== 'switching' && <PlayAnimation />}
            </>
          )}
          <Subtitle />
          {showControls && (
            <ControlsBar
              hideProgressCue={hasOpenOverlay() || ctx.capture.clipModeActive.value}
              resetZoom={isZoomApplied.value ? zoom.reset : undefined}
              v-slots={{
                ...(controlActions && { actions: () => controlActions() }),
                ...(progressCue && { progressCue }),
              }}
            />
          )}
          {lastTime > 0 && Number.isFinite(lastTime) && (
            <ResumePlayback key={props.mediaId} seconds={lastTime} hidden={!showControls || !!slots.overlay} />
          )}
        </>
      )
    }

    function renderStatus() {
      const error = source.fatalError.value
      if (error !== undefined) {
        let onRetry: XPlayerProps['onSourceRetry']
        if (props.sourceError)
          onRetry = props.onSourceRetry
        else if (source.canRetry.value)
          onRetry = source.retry

        const feedback = (
          <PlayerErrorFeedback
            error={error}
            onRetry={onRetry}
            action={props.sourceErrorAction}
          />
        )
        const host = pictureInPicture.overlayHost.value
        return host ? <Teleport to={host}>{feedback}</Teleport> : feedback
      }

      return <Loading />
    }

    function renderViewport() {
      const overlayHost = pictureInPicture.overlayHost.value
      return (
        <>
          <div ref={mediaViewportRef} class="relative h-full w-full overflow-hidden">
            <div class="h-full w-full" style={zoomStyle.value}>
              <div
                ref={playerElementRef}
                data-app-player-media-host=""
                class="relative flex h-full w-full items-center justify-center"
                style={transform.transformStyle.value}
              />
            </div>
          </div>

          <div data-app-player-scrub-preview-host="" class="pointer-events-none absolute inset-0" />
          <CaptureShutterFlash />
          <Controls v-slots={{ default: renderControls }} />
          {!props.controlsDisabled && <ImmersiveProgressBar />}
          <SeekHint />
          {!props.controlsDisabled && !pictureInPicture.isPip.value && ctx.capture.clipModeActive.value && <CaptureClipToolbar />}
          {!props.controlsDisabled && !pictureInPicture.isPip.value && <CaptureStatusDock />}
          {!props.controlsDisabled && !pictureInPicture.isPip.value && <CaptureResultCard />}
          <HUD />
          <VideoColorDebugOverlay />

          {!overlayHost && slots.overlay?.()}
          {renderStatus()}
          <PlaybackInfo />

          {pictureInPicture.mode.value === 'document' && <PipPlaceholder />}
          {overlayHost && (
            <Teleport to={overlayHost}>
              <PipOverlay />
              {slots.overlay?.()}
            </Teleport>
          )}

          <ActionMenu
            open={contextMenu.visible.value}
            position={contextMenu.position.value}
            groups={contextMenu.groups.value}
            aria-label="播放器操作"
            onUpdate:open={visible => contextMenu.visible.value = visible}
          />

          {source.isInterrupt.value && (
            <div class="ui-z-cover absolute inset-0 flex items-center justify-center bg-black/90">
              <Button variant="solid" onClick={source.resumeSource}>
                恢复播放
              </Button>
            </div>
          )}
        </>
      )
    }

    return () => (
      <div
        ref={rootRef}
        class={['relative bg-black', { 'w-100vw h-100vh': fullscreen.isFullscreen.value }]}
        style={{ cursor: props.controlsDisabled || controls.visible.value ? 'auto' : 'none' }}
      >
        <PopupHost
          class="contents"
          onActiveChange={handlePopupActive}
          v-slots={{
            default: () => (
              <PlayerViewport
                class="h-full"
                v-slots={{
                  default: renderViewport,
                  drawer: () => slots.sideDrawer?.(),
                }}
              />
            ),
          }}
        />
      </div>
    )
  },
})
