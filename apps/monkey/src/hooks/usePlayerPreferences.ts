import type { ShortcutsPreference } from '@/components/XPlayer/components/Shortcuts/shortcuts.types'
import type { SubtitleAppearance } from '@/components/XPlayer/types'
import { createGlobalState, useStorage } from '@vueuse/core'
import { merge } from 'lodash'
import { DEFAULT_SUBTITLE_APPEARANCE, subtitleOutlineStyle } from '@/components/XPlayer/subtitleAppearance'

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
  subtitleAppearance: { ...DEFAULT_SUBTITLE_APPEARANCE },
}

const useState = createGlobalState(() => useStorage<PlayerPreferences>(
  'x-player-preferences',
  DEFAULT_PREFERENCES,
  undefined,
  {
    listenToStorageChanges: false,
    mergeDefaults: (storage, defaults) => {
      const preferences = merge({}, defaults, storage)
      const bindings = preferences.shortcutsPreference.actionKeyBindings
      // 兼容播放信息更名前保存的自定义快捷键，包括主动清空的绑定。
      if (bindings.statistics !== undefined) {
        bindings.playbackInfo ??= bindings.statistics
        delete bindings.statistics
      }
      const saved = storage.subtitleAppearance
      if (saved && !saved.outlineStyle) {
        preferences.subtitleAppearance.style = saved.style ?? 'background'
        preferences.subtitleAppearance.outlineStyle = saved.style === 'outline' ? 'soft' : 'classic'
      }
      preferences.subtitleAppearance.outlineStyle = subtitleOutlineStyle(preferences.subtitleAppearance)
      return preferences
    },
  },
))

/** 同一应用实例内共享的播放器偏好。 */
export function usePlayerPreferences() {
  return useState()
}
