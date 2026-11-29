import type { ModalMonitor } from '@115master/ui'
import type { EmitFn, InjectionKey, Ref, ShallowRef, ToRefs } from 'vue'
import type { usePlayerCoreDecorator } from './playerCore/usePlayerCore'
import type { Events } from '@/components/XPlayer/events'
import type { XPlayerEmit, XPlayerProps } from '@/components/XPlayer/types'
import type { Logger } from '@/utils/logger'
import { useModalMonitor } from '@115master/ui'
import { useVModels } from '@vueuse/core'
import {

  inject,
  onScopeDispose,
  provide,
  ref,
  watch,
} from 'vue'
import { useShortcuts } from '@/components/XPlayer/components/Shortcuts/shortcuts.hooks'
import { EventMitt } from '@/components/XPlayer/events'
import { xPlayerLogger } from '@/components/XPlayer/utils/logger'
import { useVideoColor } from '../videoColor'
import {
  useSwitchPlayerCore,
} from './playerCore/usePlayerCore'
import { useContextMenu } from './useContextMenu'
import { useControls } from './useControls'
import { useCssVar } from './useCssVar'
import { useFullscreen } from './useFullscreen'
import { useHud } from './useHud'
import { usePictureInPicture } from './usePictureInPicture'
import { usePlaybackInfo } from './usePlaybackInfo'
import { usePlaybackRate } from './usePlaybackRate'
import { usePlayerAudio } from './usePlayerAudio'
import { usePlaySettings } from './usePlaySettings'
import { useProgressBar } from './useProgressBar'
import { useSeekFeedback } from './useSeekFeedback'
import { useSources } from './useSources'
import { useSubtitles } from './useSubtitles'
import { useSubtitleSearch } from './useSubtitleSearch'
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
  /** 驱动 */
  driver: ReturnType<typeof useSwitchPlayerCore>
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
  source: ReturnType<typeof useSources>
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
  playerCore: Ref<ReturnType<typeof usePlayerCoreDecorator> | undefined>
  /** 播放设置 */
  playSettings: ReturnType<typeof usePlaySettings>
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
  const context: PlayerContext = {
    refs: {
      rootRef: refs.rootRef,
      playerElementRef: refs.playerElementRef,
    },
    rootEmit,
    rootProps,
    rootPropsVm: useVModels(rootProps, rootEmit),
    playerCore: ref(),
    popupActive: ref(false),
    modal: useModalMonitor(),
    eventMitt: new EventMitt<Events>(),
  } as PlayerContext

  /**
   * 日志
   */
  context.logger = xPlayerLogger
  context.audio = usePlayerAudio(context)

  /**
   * 播放器驱动核心
   */
  context.driver = useSwitchPlayerCore(context)

  /** 倍速 */
  const playbackRate = usePlaybackRate(context)
  context.playbackRate = playbackRate

  /** 全屏 */
  const fullscreen = useFullscreen(context)
  context.fullscreen = fullscreen

  /** 进度条 */
  const progressBar = useProgressBar(context)
  context.progressBar = progressBar

  /** 字幕 */
  const subtitles = useSubtitles(context)
  context.subtitles = subtitles
  const subtitleSearch = useSubtitleSearch(() => rootProps.onSubtitleSearch, rootProps.subtitleSearchKeyword ?? '')
  context.subtitleSearch = subtitleSearch
  watch(() => rootProps.subtitleSearchKey ?? rootProps.sources.value, () => subtitleSearch.reset(rootProps.subtitleSearchKeyword ?? ''), { flush: 'sync' })
  // 片名可能晚于播放器就绪；仅补齐尚未被用户编辑的默认关键词。
  watch(() => rootProps.subtitleSearchKeyword, (keyword, previous) => {
    if (!subtitleSearch.searchedKeyword.value && subtitleSearch.keyword.value === (previous ?? ''))
      subtitleSearch.keyword.value = keyword ?? ''
  })

  const source = useSources(context)
  context.source = source

  context.videoColor = useVideoColor(context)

  /** 控制栏 */
  const controls = useControls(context)
  context.controls = controls

  /** 画中画 */
  const pictureInPicture = usePictureInPicture(context)
  context.pictureInPicture = pictureInPicture

  /** 画面转换 */
  const transform = useTransform(context)
  context.transform = transform
  context.zoom = useVideoZoom(transform.geometry)
  context.shortcuts = useShortcuts(context)

  /** 预览图设置 */
  const thumbnailSettings = useThumbnailSettings(context)
  context.thumbnailSettings = thumbnailSettings

  /** HUD显示 */
  const hud = useHud(context)
  context.hud = hud
  context.seekFeedback = useSeekFeedback()

  /** 变量 */
  const cssVar = useCssVar(context)
  context.cssVar = cssVar

  /** 播放信息面板 */
  const playbackInfo = usePlaybackInfo()
  context.playbackInfo = playbackInfo

  /** 右键菜单 */
  const contextMenu = useContextMenu(context)
  context.contextMenu = contextMenu

  /** 播放设置 */
  const playSettings = usePlaySettings(context)
  context.playSettings = playSettings

  // 组件卸载时销毁播放器核心，释放 worker / 解码线程 / WebGL / 音频等资源
  onScopeDispose(() => {
    void pictureInPicture.close()
    context.playerCore.value?.destroy().catch(() => {
      context.logger.error('销毁播放器失败')
    })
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
