import type { ShortcutsPreference } from '@/components/XPlayer/components/Shortcuts/shortcuts.types'
import type { PreferredPlayerCore } from '@/components/XPlayer/hooks/playerCore/types'
import type { ThumbnailQuality } from '@/components/XPlayer/thumbnailQuality'
import type { SubtitleAppearance } from '@/components/XPlayer/types'
import { isPlainObject, merge, pick } from 'lodash'
import { PlayerCoreType } from '@/components/XPlayer/hooks/playerCore/types'
import { DEFAULT_SUBTITLE_APPEARANCE, subtitleOutlineStyle } from '@/components/XPlayer/subtitleAppearance'
import { normalizeThumbnailQuality } from '@/components/XPlayer/thumbnailQuality'

/** 用户播放器偏好。 */
export interface PlayerPreferences {
  preferredCore: PreferredPlayerCore
  progressBarLayout: 'compact' | 'separate'
  volume: number
  muted: boolean
  playbackRate: number
  showPlaylist: boolean
  showSearch: boolean
  showFileActions: boolean
  showMagnetDownload: boolean
  showUploadTasks: boolean
  autoLoadThumbnails: boolean
  thumbnailQuality: ThumbnailQuality
  disabledHDR: boolean
  thumbnailsSamplingInterval: number
  autoPlay: boolean
  autoPlayNext: boolean
  autoPlayNextCountdownSeconds: number
  quality: number
  shortcutsPreference: ShortcutsPreference
  longPressPlaybackRate: number
  seekSeconds: number
  highSpeedSeekSeconds: number
  percentageSeek: number
  subtitleAppearance: SubtitleAppearance
}

export const AUTO_PLAY_NEXT_COUNTDOWN = {
  defaultSeconds: 5,
  minSeconds: 1,
  maxSeconds: 60,
} as const

const DEFAULT_PREFERENCES: PlayerPreferences = {
  preferredCore: 'auto',
  progressBarLayout: 'separate',
  volume: 100,
  muted: true,
  playbackRate: 1,
  showPlaylist: false,
  showSearch: true,
  showFileActions: true,
  showMagnetDownload: true,
  showUploadTasks: true,
  autoLoadThumbnails: true,
  thumbnailQuality: 'auto',
  disabledHDR: false,
  thumbnailsSamplingInterval: 60,
  autoPlay: true,
  autoPlayNext: true,
  autoPlayNextCountdownSeconds: AUTO_PLAY_NEXT_COUNTDOWN.defaultSeconds,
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

/** 合并播放器默认值，并保留旧版字幕及快捷键偏好。 */
export function normalizePlayerPreferences(value?: unknown): PlayerPreferences {
  const storage = isPlainObject(value) ? value as Partial<PlayerPreferences> : {}
  const preferences = merge({}, DEFAULT_PREFERENCES, pick(storage, Object.keys(DEFAULT_PREFERENCES)))
  preferences.progressBarLayout = storage.progressBarLayout === 'compact' ? 'compact' : 'separate'
  preferences.thumbnailQuality = normalizeThumbnailQuality(storage.thumbnailQuality)
  const preferredCore = storage.preferredCore
  preferences.preferredCore = preferredCore === PlayerCoreType.Native
    || preferredCore === PlayerCoreType.Mp4 || preferredCore === PlayerCoreType.AvPlayer
    ? preferredCore
    : 'auto'
  const countdown = storage.autoPlayNextCountdownSeconds
  const { minSeconds, maxSeconds, defaultSeconds } = AUTO_PLAY_NEXT_COUNTDOWN
  preferences.autoPlayNextCountdownSeconds = typeof countdown === 'number'
    && Number.isInteger(countdown) && countdown >= minSeconds && countdown <= maxSeconds
    ? countdown
    : defaultSeconds
  const savedBindings = storage.shortcutsPreference?.actionKeyBindings
  preferences.shortcutsPreference = {
    actionKeyBindings: isPlainObject(savedBindings)
      ? merge({}, savedBindings)
      : {},
  }
  const bindings = preferences.shortcutsPreference.actionKeyBindings
  // 兼容播放信息更名前保存的自定义快捷键，包括主动清空的绑定。
  if (bindings.statistics !== undefined) {
    bindings.playbackInfo ??= bindings.statistics
    delete bindings.statistics
  }
  const saved = isPlainObject(storage.subtitleAppearance) ? storage.subtitleAppearance : undefined
  preferences.subtitleAppearance = merge({}, DEFAULT_SUBTITLE_APPEARANCE, saved)
  if (saved && !saved.outlineStyle) {
    preferences.subtitleAppearance.style = saved.style ?? 'background'
    preferences.subtitleAppearance.outlineStyle = saved.style === 'outline' ? 'soft' : 'classic'
  }
  if (saved) {
    const style = preferences.subtitleAppearance.style
    preferences.subtitleAppearance.backgroundEnabled = typeof saved.backgroundEnabled === 'boolean' ? saved.backgroundEnabled : style === 'background'
    preferences.subtitleAppearance.outlineEnabled = typeof saved.outlineEnabled === 'boolean' ? saved.outlineEnabled : style === 'outline'
  }
  preferences.subtitleAppearance.outlineStyle = subtitleOutlineStyle(preferences.subtitleAppearance)
  preferences.subtitleAppearance.unifiedStyle = typeof saved?.unifiedStyle === 'boolean' ? saved.unifiedStyle : DEFAULT_SUBTITLE_APPEARANCE.unifiedStyle
  return preferences
}
