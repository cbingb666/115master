import type { ShortcutsPreference } from '@/components/XPlayer/components/Shortcuts/shortcuts.types'
import type { SubtitleAppearance } from '@/components/XPlayer/types'
import { createGlobalState, useStorage } from '@vueuse/core'
import { merge } from 'lodash'

/** 用户播放器偏好。 */
export interface PlayerPreferences {
  volume: number
  muted: boolean
  playbackRate: number
  showPlaylist: boolean
  autoLoadThumbnails: boolean
  disabledHDR: boolean
  thumbnailsSamplingInterval: number
  autoPlay: boolean
  quality: number
  shortcutsPreference: ShortcutsPreference
  longPressPlaybackRate: number
  seekSeconds: number
  highSpeedSeekSeconds: number
  percentageSeek: number
  subtitleAppearance: SubtitleAppearance
}

const DEFAULT_PREFERENCES: PlayerPreferences = {
  volume: 100,
  muted: true,
  playbackRate: 1,
  showPlaylist: false,
  autoLoadThumbnails: true,
  disabledHDR: false,
  thumbnailsSamplingInterval: 60,
  autoPlay: true,
  shortcutsPreference: {
    actionKeyBindings: {},
  },
  quality: 0,
  longPressPlaybackRate: 3,
  seekSeconds: 5,
  highSpeedSeekSeconds: 30,
  percentageSeek: 10,
  subtitleAppearance: { size: 100, position: 24, style: 'background' },
}

const useState = createGlobalState(() => useStorage<PlayerPreferences>(
  'x-player-preferences',
  DEFAULT_PREFERENCES,
  undefined,
  {
    listenToStorageChanges: false,
    mergeDefaults: (storage, defaults) => merge({}, defaults, storage),
  },
))

/** 同一应用实例内共享的播放器偏好。 */
export function usePlayerPreferences() {
  return useState()
}
