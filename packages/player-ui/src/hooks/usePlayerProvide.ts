import type { PlayerDriver } from '@115master/player-drivers'
import type { CaptureContext, GifQualityPreset } from '@115master/player-features'
import type { Logger } from '@115master/shared'
import type { ModalMonitor } from '@115master/ui'
import type { EmitFn, InjectionKey, Ref, ShallowRef, ToRefs } from 'vue'
import type { Events } from '../events'
import type { XPlayerEmit, XPlayerProps } from '../types'
import { createPlayerDriver, supportsHls, supportsMp4, supportsNativeHls } from '@115master/player-drivers'
import { DEFAULT_CAPTURE_PREFERENCES, normalizeGifQualityPreset, useCapture, usePictureInPicture, useProgressBar, useSubtitles, useSubtitleSearch, useVideoColor } from '@115master/player-features'
import { usePlaybackSession, xPlayerLogger } from '@115master/player-session'
import { useModalMonitor } from '@115master/ui'
import { useVModels } from '@vueuse/core'
import { computed, inject, onScopeDispose, provide, ref, shallowRef, watch } from 'vue'
import { useShortcuts } from '../components/Shortcuts/shortcuts.hooks'
import { EventMitt, EVENTS } from '../events'
import { useContextMenu } from './useContextMenu'
import { useControls } from './useControls'
import { useCssVar } from './useCssVar'
import { useDelayedLoading } from './useDelayedLoading'
import { useFullscreen } from './useFullscreen'
import { useHud } from './useHud'
import { usePlaybackInfo } from './usePlaybackInfo'
import { usePlaybackRate } from './usePlaybackRate'
import { usePlayerAudio } from './usePlayerAudio'
import { usePlaySettings } from './usePlaySettings'
import { useSeekFeedback } from './useSeekFeedback'
import { useSubtitleCueReader } from './useSubtitleCueReader'
import { useThumbnailSettings } from './useThumbnailSettings'
import { useTransform } from './useTransform'
import { useVideoZoom } from './useVideoZoom'

/**
 * 播放器引用
 */
export interface PlayerRefs {
  /** 播放器元素引用 */
  playerElementRef: ShallowRef<HTMLDivElement | null>
  /** 根引用 */
  rootRef: ShallowRef<HTMLElement | null>
}

/**
 * 播放器上下文
 */
export interface PlayerContext {
  /** 根引用 */
  refs: PlayerRefs
  /** 根事件 */
  rootEmit: EmitFn<XPlayerEmit>
  /** 根属性 */
  rootProps: XPlayerProps
  /** 根属性 */
  rootPropsVm: ToRefs<XPlayerProps>
  /** 全屏 */
  fullscreen: ReturnType<typeof useFullscreen>
  /** 画中画 */
  pictureInPicture: ReturnType<typeof usePictureInPicture>
  audio: ReturnType<typeof usePlayerAudio>
  /** 倍速 */
  playbackRate: ReturnType<typeof usePlaybackRate>
  /** 进度条 */
  progressBar: ReturnType<typeof useProgressBar>
  /** 控制栏 */
  controls: ReturnType<typeof useControls>
  /** 字幕 */
  subtitles: ReturnType<typeof useSubtitles>
  /** 当前视频的在线字幕搜索现场 */
  subtitleSearch: ReturnType<typeof useSubtitleSearch>
  /** 视频源 */
  source: ReturnType<typeof usePlaybackSession<PlayerDriver>>
  /** 热键 */
  shortcuts: ReturnType<typeof useShortcuts>
  /** 画面转换 */
  transform: ReturnType<typeof useTransform>
  zoom: ReturnType<typeof useVideoZoom>
  /** 预览图设置 */
  thumbnailSettings: ReturnType<typeof useThumbnailSettings>
  /** HUD显示 */
  hud: ReturnType<typeof useHud>
  /** 快进 / 快退画面反馈 */
  seekFeedback: ReturnType<typeof useSeekFeedback>
  /** 分场景延迟缓冲展示状态 */
  loading: ReturnType<typeof useDelayedLoading>
  /** 变量 */
  cssVar: ReturnType<typeof useCssVar>
  videoColor: ReturnType<typeof useVideoColor>
  /** 播放信息面板 */
  playbackInfo: ReturnType<typeof usePlaybackInfo>
  /** 当前播放器作用域是否存在交互 Popup */
  popupActive: Ref<boolean>
  /** 当前应用 Modal Stack */
  modal: ModalMonitor
  /** 右键菜单 */
  contextMenu: ReturnType<typeof useContextMenu>
  /** 播放器核心 */
  playerCore: PlayerContext['source']['playerCore']
  /** 播放设置 */
  playSettings: ReturnType<typeof usePlaySettings>
  /** 截图、GIF 录制与 A-B 片段截取 */
  capture: CaptureContext
  /** 事件 */
  eventMitt: EventMitt<Events>
  /** 日志 */
  logger: InstanceType<typeof Logger>
}

/**
 * 播放器上下文符号
 */
export const PlayerSymbol: InjectionKey<PlayerContext> = Symbol('XPlayer')

/**
 * 播放器 Provide
 */
export function usePlayerProvide(
  // 根引用
  refs: PlayerRefs,
  // 根属性
  rootProps: XPlayerProps,
  // 根事件
  rootEmit: EmitFn<XPlayerEmit>,
) {
  const rootPropsVm = useVModels(rootProps, rootEmit)
  const playbackInfo = usePlaybackInfo()
  const source = usePlaybackSession({
    mediaId: () => rootProps.mediaId,
    sources: () => rootProps.sources.value,
    fallbackSources: () => rootProps.fallbackSources,
    sourceError: () => rootProps.sourceError,
    startTime: () => rootProps.startTime ?? 0,
    preferredCore: () => rootProps.preferredCore,
    playerElement: refs.playerElementRef,
    preparedPlayback: () => rootProps.preparedPlayback,
    isDiagnosticsVisible: () => playbackInfo.visible.value,
    preferences: {
      volume: rootPropsVm.volume,
      muted: rootPropsVm.muted,
      playbackRate: rootPropsVm.playbackRate,
      autoPlay: rootPropsVm.autoPlay,
      autoSwitchOnBuffering: computed(() => rootProps.autoSwitchOnBuffering !== false),
      quality: computed({
        get: () => rootProps.quality,
        set: (quality) => {
          if (quality !== undefined)
            rootEmit('update:quality', quality)
        },
      }),
    },
    support: { supportsHls, supportsMp4, supportsNativeHls },
    createDriver: (type, environment, { reducedMp4Buffer }) => createPlayerDriver(
      type,
      { ...environment, ...rootProps.driverOptions },
      { reducedMp4Buffer },
    ),
    onEvent(event) {
      switch (event.kind) {
        case EVENTS.CANPLAY:
          rootProps.onCanplay?.(event)
          break
        case EVENTS.PAUSED:
          rootProps.onPaused?.(event)
          break
        case EVENTS.TIMEUPDATE:
          rootProps.onTimeupdate?.(event)
          break
        case EVENTS.SEEKING:
          rootProps.onSeeking?.(event)
          break
        case EVENTS.SEEKED:
          rootProps.onSeeked?.(event)
          break
        case EVENTS.ENDED:
          rootProps.onEnded?.(event)
          break
        case EVENTS.ERROR:
          rootProps.onError?.(event)
          break
      }
    },
  })
  const eventMitt = new EventMitt<Events>()
  source.events.emitter.on('*', (event, data) => eventMitt.emit(event, data))

  const base = {
    refs,
    rootEmit,
    rootProps,
    rootPropsVm,
    playerCore: source.playerCore,
    source,
    playbackInfo,
    popupActive: ref(false),
    modal: useModalMonitor(),
    eventMitt,
    logger: xPlayerLogger,
    seekFeedback: useSeekFeedback(
      () => rootProps.mediaId,
      () => source.playerCore.value?.playbackRate ?? rootPropsVm.playbackRate.value,
    ),
  }

  const videoColor = useVideoColor({
    playerCore: source.playerCore,
    eventMitt: source.events,
    playerElementRef: refs.playerElementRef,
    disabledHDR: rootPropsVm.disabledHDR,
    getCurrentSource: () => source.current.value,
    logger: base.logger,
  })

  const transform = useTransform(base)
  const cssVar = useCssVar(base)
  const panelOpen = ref(false)
  const clipModeActiveRef = shallowRef(false)
  const controls = useControls({ ...base, videoColor, cssVar, subtitles: { panelOpen }, clipModeActive: clipModeActiveRef })

  const progressBar = useProgressBar({
    playerCore: source.playerCore,
    sources: source.list,
    getThumbnailPreview: () => rootProps.onThumbnailPreview,
    setDragging: controls.setDragging,
    setDisabledHideOnMouseLeave: controls.setDisabledHideOnMouseLeave,
    holdSeekPresentation: videoColor.holdSeekPresentation,
  })
  const subtitles = useSubtitles({
    panelOpen,
    playerCore: source.playerCore,
    sources: source.list,
    getCurrentSource: () => source.current.value,
    subtitles: computed(() => rootProps.subtitles.value),
    subtitlesLoading: computed(() => rootProps.subtitlesLoading.value),
    subtitlesReady: computed(() => rootProps.subtitlesReady.value),
    getSubtitleChange: () => rootProps.onSubtitleChange,
    wakeControls: controls.wake,
    logger: base.logger,
    decodeSubtitleText: rootProps.decodeSubtitleText,
  })
  eventMitt.on(EVENTS.OPEN_SUBTITLE_SETTINGS, subtitles.openPanel)
  const subtitleSearch = useSubtitleSearch(() => rootProps.onSubtitleSearch, rootProps.subtitleSearchKeyword ?? '')
  watch(() => rootProps.mediaId, () => subtitleSearch.reset(rootProps.subtitleSearchKeyword ?? ''), { flush: 'sync' })
  // 片名可能晚于播放器就绪。用户编辑或搜索后保留其关键词。
  watch(() => rootProps.subtitleSearchKeyword, (keyword, previous) => {
    if (!subtitleSearch.searchedKeyword.value && subtitleSearch.keyword.value === (previous ?? ''))
      subtitleSearch.keyword.value = keyword ?? ''
  })

  const pictureInPicture = usePictureInPicture({
    playerCore: source.playerCore,
    eventMitt: source.events,
    playerElementRef: refs.playerElementRef,
    getRotation: () => transform.rotate.value,
    hostWindow: rootProps.hostWindow,
    themeElement: rootProps.themeElement,
    logger: base.logger,
  })
  const loading = useDelayedLoading({ ...base, pictureInPicture, progressBar })
  const hud = useHud({ ...base, transform })
  const subtitleCueReader = useSubtitleCueReader({
    current: subtitles.current,
    delay: subtitles.delay,
    readText: subtitles.readText,
    decodeSubtitleText: rootProps.decodeSubtitleText,
    subtitleAppearance: () => rootProps.subtitleAppearance,
  })
  const localIncludeSubtitle = shallowRef(rootProps.captureIncludeSubtitle ?? DEFAULT_CAPTURE_PREFERENCES.includeSubtitle)
  const localGifPreset = shallowRef<GifQualityPreset>(normalizeGifQualityPreset(rootProps.captureGifPreset))
  watch(() => rootProps.captureIncludeSubtitle, (value) => {
    if (typeof value === 'boolean')
      localIncludeSubtitle.value = value
  })
  watch(() => rootProps.captureGifPreset, (value) => {
    if (value !== undefined)
      localGifPreset.value = normalizeGifQualityPreset(value)
  })
  const includeSubtitle = computed<boolean>({
    get: () => localIncludeSubtitle.value,
    set: (value) => {
      localIncludeSubtitle.value = value
      rootEmit('update:captureIncludeSubtitle', value)
    },
  })
  const gifPreset = computed<GifQualityPreset>({
    get: () => localGifPreset.value,
    set: (value) => {
      const normalized = normalizeGifQualityPreset(value)
      localGifPreset.value = normalized
      rootEmit('update:captureGifPreset', normalized)
    },
  })
  const capture = useCapture({
    mediaId: () => rootProps.mediaId,
    videoTitle: () => rootProps.videoTitle,
    playerCore: source.playerCore,
    sources: source.list,
    currentSource: source.current,
    fatalError: source.fatalError,
    isInterrupted: source.isInterrupt,
    isPip: pictureInPicture.isPip,
    transform,
    videoColor,
    hasActiveSubtitle: computed(() => Boolean(subtitles.current.value)),
    subtitleAppearance: () => rootProps.subtitleAppearance,
    getSubtitleAtTime: subtitleCueReader.getSubtitleAtTime,
    autoSaveScreenshot: computed(() => Boolean(rootProps.captureAutoSave)),
    includeSubtitle,
    gifPreset,
    hud,
    wakeControls: controls.wake,
    adapter: () => rootProps.captureAdapter,
  })
  watch(capture.clipModeActive, (active) => {
    clipModeActiveRef.value = active
  }, { immediate: true, flush: 'sync' })

  const features = {
    ...base,
    loading,
    videoColor,
    transform,
    controls,
    cssVar,
    hud,
    progressBar,
    subtitles,
    subtitleSearch,
    pictureInPicture,
    capture,
    zoom: useVideoZoom(transform.geometry),
    audio: usePlayerAudio({ ...base, hud }),
    playbackRate: usePlaybackRate(base),
    fullscreen: useFullscreen({ ...base, controls, pictureInPicture }),
    thumbnailSettings: useThumbnailSettings(base),
    playSettings: usePlaySettings(base),
  }
  const shortcuts = useShortcuts(features)
  const context: PlayerContext = {
    ...features,
    shortcuts,
    contextMenu: useContextMenu({ ...base, shortcuts }),
  }

  onScopeDispose(() => {
    eventMitt.emitter.all.clear()
  })

  provide(PlayerSymbol, context)
  return context
}

/**
 * 使用播放器上下文
 */
export function usePlayerContext() {
  const context = inject(PlayerSymbol)
  if (!context) {
    throw new Error(
      'usePlayerContext must be used within a VideoPlayer component',
    )
  }
  return context
}
