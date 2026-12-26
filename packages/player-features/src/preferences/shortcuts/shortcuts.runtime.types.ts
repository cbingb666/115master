import type { PlaybackCore, VideoSource } from '@115master/player-session'
import type { ActionKey, ActionMatch, ShortcutsCatalog } from '@115master/shared/shortcuts'
import type { RequireAtLeastOne } from 'type-fest'
import type { Ref } from 'vue'
import type { ColorGradingKey } from '../../videoColor/engine/params.js'

type Readable<T> = Readonly<Ref<T>>

export interface ShortcutControls {
  playerCore: Readable<Pick<PlaybackCore, 'togglePlay' | 'skip' | 'duration' | 'adjustVolume'> | undefined>
  rootPropsVm: {
    seekSeconds: Readable<number>
    highSpeedSeekSeconds: Readable<number>
    percentageSeek: Readable<number>
  }
  playbackRate: {
    fastForward: Readable<boolean>
    longPressRate: Readable<number>
    startLongPressFastForward: () => void
    stopLongPressFastForward: () => void
    up: () => void
    down: () => void
    downWithLowerLimit: () => void
    reset: () => void
  }
  seekFeedback: {
    hold: (rate: number) => void
    release: () => void
    show: (seconds: number) => void
  }
  hud: {
    show: (notice: { key: string, title: string, value?: number | string }) => void
    showProgressJump: (index: number) => void
    showPlaybackRate: () => void
    showVolume: () => void
  }
  audio: { toggleMute: (showHud: boolean) => Promise<void> }
  fullscreen: { toggleFullscreen: () => void, toggleShowSider: () => void }
  rootEmit: { (event: 'playPrevious'): void, (event: 'playNext'): void, (event: 'openPreferences', tab: 'shortcuts'): void }
  source: { current: Readable<VideoSource | null>, cycleQualityDown: () => Promise<void> }
  subtitles: {
    loading: Readable<boolean>
    ready: Readable<boolean>
    toggleEnabled: () => unknown
    next: () => unknown
    prev: () => unknown
  }
  pictureInPicture: { canToggle: Readable<boolean>, toggle: () => Promise<void> }
  transform: {
    left: () => void
    right: () => void
    normal: () => void
    toggleFlipX: () => void
    toggleFlipY: () => void
  }
  videoColor: {
    nudgeGrading: (key: ColorGradingKey, delta: number) => number
    reset: () => void
    toggleDisabledHDR: () => boolean
  }
  playbackInfo: { visible: Ref<boolean> }
  capture?: {
    clipModeActive: Readable<boolean>
    screenshot: () => Promise<void> | void
    toggleQuickGif: () => Promise<void> | void
    toggleClipMode: () => void
    setClipStartAtCurrent: () => void
    setClipEndAtCurrent: () => void
    toggleClipLoop: () => void
  }
}

type ShortcutCallback = (ctx: ShortcutControls, event: KeyboardEvent, match: ActionMatch<ShortcutHandler>) => void

export type ShortcutHandler = RequireAtLeastOne<{
  keydown?: ShortcutCallback
  keyup?: ShortcutCallback
  when?: (ctx: ShortcutControls) => boolean
  allowRepeat?: boolean
  /** 允许在显式接入 XPlayer 快捷键的模态表面内执行。 */
  allowInModal?: boolean
}, 'keydown' | 'keyup'>

export type ShortcutHandlers = Record<ActionKey, ShortcutHandler>

export interface ShortcutsExt<Catalog extends ShortcutsCatalog = ShortcutsCatalog> {
  catalog: Catalog
  handlers: Record<keyof Catalog['actionMap'], RequireAtLeastOne<{
    keydown?: (event: KeyboardEvent) => void
    keyup?: (event: KeyboardEvent) => void
    allowRepeat?: boolean
    allowInModal?: boolean
  }, 'keydown' | 'keyup'>>
}
