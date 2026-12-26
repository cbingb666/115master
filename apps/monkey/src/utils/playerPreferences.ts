import type { GifQualityPreset, SubtitleAppearance } from '@115master/player-features'
import type { PreferredPlayerCore } from '@115master/player-session'
import type { ShortcutsPreference } from '@115master/shared/shortcuts'
import type { ThumbnailQuality } from '@/preferences/thumbnailQuality'
import { DEFAULT_CAPTURE_PREFERENCES, DEFAULT_SUBTITLE_APPEARANCE, normalizeGifQualityPreset, normalizePlayerShortcutsPreference, subtitleOutlineStyle } from '@115master/player-features'
import { PlayerCoreType } from '@115master/player-session'
import { isPlainObject, merge, pick } from 'lodash'
import { normalizeThumbnailQuality } from '@/preferences/thumbnailQuality'

/** 用户播放器偏好。 */
export interface PlayerPreferences {
  preferredCore: PreferredPlayerCore
  progressBarLayout: 'compact' | 'separate'
  volume: number
  muted: boolean
  playbackRate: number
  showPlaylist: boolean
  showSearch: boolean
  showMagnetDownload: boolean
  showUploadTasks: boolean
  autoLoadThumbnails: boolean
  thumbnailQuality: ThumbnailQuality
  disabledHDR: boolean
  thumbnailsSamplingInterval: number
  autoSwitchOnBuffering: boolean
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
  captureAutoSave: boolean
  captureIncludeSubtitle: boolean
  captureGifPreset: GifQualityPreset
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
  showMagnetDownload: true,
  showUploadTasks: true,
  autoLoadThumbnails: true,
  thumbnailQuality: 'auto',
  disabledHDR: false,
  thumbnailsSamplingInterval: 60,
  autoSwitchOnBuffering: true,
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
  captureAutoSave: DEFAULT_CAPTURE_PREFERENCES.autoSaveScreenshot,
  captureIncludeSubtitle: DEFAULT_CAPTURE_PREFERENCES.includeSubtitle,
  captureGifPreset: DEFAULT_CAPTURE_PREFERENCES.gifPreset,
}

/** 合并播放器默认值，并保留旧版字幕及快捷键偏好。 */
export function normalizePlayerPreferences(value?: unknown): PlayerPreferences {
  const storage = isPlainObject(value) ? value as Partial<PlayerPreferences> : {}
  const preferences = merge({}, DEFAULT_PREFERENCES, pick(storage, Object.keys(DEFAULT_PREFERENCES)))
  preferences.autoSwitchOnBuffering = storage.autoSwitchOnBuffering !== false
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
  preferences.shortcutsPreference = normalizePlayerShortcutsPreference(storage.shortcutsPreference)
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
  preferences.captureAutoSave = typeof storage.captureAutoSave === 'boolean' ? storage.captureAutoSave : DEFAULT_CAPTURE_PREFERENCES.autoSaveScreenshot
  preferences.captureIncludeSubtitle = typeof storage.captureIncludeSubtitle === 'boolean' ? storage.captureIncludeSubtitle : DEFAULT_CAPTURE_PREFERENCES.includeSubtitle
  preferences.captureGifPreset = normalizeGifQualityPreset(storage.captureGifPreset)
  return preferences
}
