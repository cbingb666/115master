import type { MotionPreference } from '@115master/ui'
import type { PlayerPreferences } from './playerPreferences'
import type { ThemeMode } from './theme'
import { pick } from 'lodash'
import { USER_SETTINGS_STORAGE_KEY } from './defaultEntry'
import { appLogger } from './logger'
import { normalizePlayerPreferences } from './playerPreferences'

export const IMAGE_CLICK_ZOOM_VALUES = [2, 3, 5, 7, 10] as const
export type ImageClickZoom = typeof IMAGE_CLICK_ZOOM_VALUES[number]

/** 用户设置接口 */
interface Settings {
  /** 打开 115 网盘默认进入 115Master */
  defaultOpenMaster: boolean
  /** 启动文件列表预览 */
  enableFilelistPreview: boolean
  /** 官方文件浏览预览影片资料 */
  showOfficialMoviePreview: boolean
  /** 官方文件浏览预览演员头像 */
  showOfficialActressAvatar: boolean
  /** 文件浏览预览演员头像 */
  showDriveActressAvatar: boolean
  imageClickZoom: ImageClickZoom
  /** 播放页展示影片信息 */
  showPlayerMovieInfo: boolean
  /** 主题模式：跟随系统 / 浅色 / 深色 */
  theme: ThemeMode
  motion: MotionPreference
  debugMode: boolean
  searchHistoryLimit: number
  searchHistory: string[]
  player: PlayerPreferences
}

/** 默认设置 */
const DEFAULT_SETTINGS: Settings = {
  defaultOpenMaster: false,
  enableFilelistPreview: true,
  showOfficialMoviePreview: false,
  showOfficialActressAvatar: false,
  showDriveActressAvatar: false,
  imageClickZoom: 3,
  showPlayerMovieInfo: false,
  theme: 'system',
  motion: 'system',
  debugMode: false,
  searchHistoryLimit: 10,
  searchHistory: [],
  player: normalizePlayerPreferences(),
}

const STORAGE_KEY = USER_SETTINGS_STORAGE_KEY
const LEGACY_PLAYER_KEY = 'x-player-preferences'
const SYNCED_STORAGE_KEYS = [
  'defaultOpenMaster',
  'enableFilelistPreview',
  'showOfficialMoviePreview',
  'showOfficialActressAvatar',
  'showDriveActressAvatar',
  'imageClickZoom',
  'showPlayerMovieInfo',
] as const

function getSafeStorage(): Storage | undefined {
  if (typeof window === 'undefined')
    return undefined

  try {
    const storage = window.localStorage
    if (
      storage
      && typeof storage.getItem === 'function'
      && typeof storage.setItem === 'function'
      && typeof storage.removeItem === 'function'
    ) {
      return storage
    }
  }
  catch {
    return undefined
  }

  return undefined
}

/** 本地设置由站点共享，只接收已知字段的有效值。 */
function normalizeSettings(value: unknown): Settings {
  const settings: Settings = { ...DEFAULT_SETTINGS, searchHistory: [], player: normalizePlayerPreferences() }
  if (typeof value !== 'object' || value === null)
    return settings

  if ('defaultOpenMaster' in value && typeof value.defaultOpenMaster === 'boolean')
    settings.defaultOpenMaster = value.defaultOpenMaster
  if ('enableFilelistPreview' in value && typeof value.enableFilelistPreview === 'boolean')
    settings.enableFilelistPreview = value.enableFilelistPreview
  if ('showOfficialMoviePreview' in value && typeof value.showOfficialMoviePreview === 'boolean')
    settings.showOfficialMoviePreview = value.showOfficialMoviePreview
  if ('showOfficialActressAvatar' in value && typeof value.showOfficialActressAvatar === 'boolean')
    settings.showOfficialActressAvatar = value.showOfficialActressAvatar
  if ('showDriveActressAvatar' in value && typeof value.showDriveActressAvatar === 'boolean')
    settings.showDriveActressAvatar = value.showDriveActressAvatar
  if ('imageClickZoom' in value)
    settings.imageClickZoom = normalizeImageClickZoom(value.imageClickZoom)
  if ('showPlayerMovieInfo' in value && typeof value.showPlayerMovieInfo === 'boolean')
    settings.showPlayerMovieInfo = value.showPlayerMovieInfo
  if ('theme' in value && (value.theme === 'system' || value.theme === 'light' || value.theme === 'dark'))
    settings.theme = value.theme
  if ('motion' in value && (value.motion === 'system' || value.motion === 'reduce' || value.motion === 'standard'))
    settings.motion = value.motion
  if ('debugMode' in value && typeof value.debugMode === 'boolean')
    settings.debugMode = value.debugMode
  if ('searchHistoryLimit' in value)
    settings.searchHistoryLimit = normalizeHistoryLimit(value.searchHistoryLimit)
  if ('searchHistory' in value)
    settings.searchHistory = normalizeHistory(value.searchHistory, settings.searchHistoryLimit)
  if ('player' in value)
    settings.player = normalizePlayerPreferences(value.player)
  return settings
}

function normalizeImageClickZoom(value: unknown): ImageClickZoom {
  return IMAGE_CLICK_ZOOM_VALUES.find(zoom => zoom === value) ?? DEFAULT_SETTINGS.imageClickZoom
}

function normalizeHistoryLimit(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : DEFAULT_SETTINGS.searchHistoryLimit
}

function normalizeHistory(value: unknown, limit: number): string[] {
  if (!Array.isArray(value))
    return []
  return [...new Set(value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0))].slice(0, limit)
}

/** 监听任务接口 */
interface WatchTask<K extends keyof Settings> {
  key: K
  callback: (oldValue: Settings[K], newValue: Settings[K]) => void
}

/** 任意监听任务 */
type AnyWatchTask = WatchTask<keyof Settings>

/**
 * 用户设置
 */
export class UserSettings {
  value: Settings
  private raw: Settings
  private watchTasks: AnyWatchTask[] = []

  constructor() {
    this.raw = this.load()
    this.value = this.create(this.raw)
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('storage', this.handleStorage)
    }
  }

  /** 释放跨标签页存储监听 */
  destroy() {
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('storage', this.handleStorage)
    }
  }

  /** 监听设置 */
  watch<K extends keyof Settings>(
    key: K,
    callback: (oldValue: Settings[K], newValue: Settings[K]) => void,
  ) {
    const watchTask = {
      key,
      callback,
    }
    this.watchTasks.push(watchTask as unknown as AnyWatchTask)

    /** 返回取消监听的函数 */
    return () => {
      const index = this.watchTasks.indexOf(watchTask as unknown as AnyWatchTask)
      if (index > -1) {
        this.watchTasks.splice(index, 1)
      }
    }
  }

  private readonly handleStorage = (event: StorageEvent) => {
    const storage = getSafeStorage()
    if (!storage)
      return
    if (event.key !== null && event.key !== STORAGE_KEY)
      return
    if (event.storageArea && event.storageArea !== storage)
      return

    let parsed: unknown
    try {
      const latest = storage.getItem(STORAGE_KEY)
      parsed = latest === null ? undefined : JSON.parse(latest)
    }
    catch (error) {
      appLogger.warn('同步跨标签页用户设置失败', error)
      return
    }
    const previous = pick(this.raw, SYNCED_STORAGE_KEYS)
    const next = pick(normalizeSettings(parsed), SYNCED_STORAGE_KEYS)
    Object.assign(this.raw, next)
    for (const key of SYNCED_STORAGE_KEYS) {
      if (previous[key] !== next[key])
        this.notify(key, previous[key], next[key])
    }
  }

  private notify(key: keyof Settings, oldValue: unknown, newValue: unknown) {
    for (const task of [...this.watchTasks]) {
      if (task.key === key) {
        (task.callback as (oldValue: unknown, newValue: unknown) => void)(oldValue, newValue)
      }
    }
  }

  /** 创建用户设置 */
  private create(userSettings: Settings) {
    const proxy = new Proxy(userSettings, {
      get: (target, key) => {
        return Reflect.get(target, key)
      },
      set: (target, key, newValue) => {
        const oldHistory = target.searchHistory
        const oldValue = Reflect.get(target, key)
        if (key === 'searchHistoryLimit') {
          newValue = normalizeHistoryLimit(newValue)
          target.searchHistory = normalizeHistory(target.searchHistory, newValue)
        }
        else if (key === 'searchHistory') {
          newValue = normalizeHistory(newValue, target.searchHistoryLimit)
        }
        else if (key === 'imageClickZoom') {
          newValue = normalizeImageClickZoom(newValue)
        }
        Reflect.set(target, key, newValue)
        this.save(target, key === 'searchHistoryLimit' ? ['searchHistoryLimit', 'searchHistory'] : [key as keyof Settings])
        // 触发相关的watch回调
        if (key === 'searchHistoryLimit')
          this.notify('searchHistory', oldHistory, target.searchHistory)
        if (typeof key === 'string')
          this.notify(key as keyof Settings, oldValue, newValue)

        return true
      },
    })
    return proxy
  }

  private read(storage: Storage): unknown {
    try {
      const raw = storage.getItem(STORAGE_KEY)
      return raw === null ? undefined : JSON.parse(raw)
    }
    catch (error) {
      appLogger.warn('读取用户设置失败', error)
    }
  }

  private load(): Settings {
    const storage = getSafeStorage()
    if (!storage)
      return normalizeSettings(undefined)

    const stored = this.read(storage)
    const settings = normalizeSettings(stored)

    try {
      const legacy = storage.getItem(LEGACY_PLAYER_KEY)
      if (legacy !== null) {
        const hasPlayer = typeof stored === 'object' && stored !== null && 'player' in stored
        if (!hasPlayer)
          settings.player = normalizePlayerPreferences(JSON.parse(legacy))
        // 成功写入统一设置后才能清理旧数据；失败时保留供下次重试。
        if (this.save(settings))
          storage.removeItem(LEGACY_PLAYER_KEY)
      }
    }
    catch (error) {
      appLogger.warn('迁移播放器偏好失败', error)
    }
    return settings
  }

  private save(settings: Settings, keys?: (keyof Settings)[]) {
    const storage = getSafeStorage()
    if (!storage)
      return false

    try {
      let next = settings
      if (keys) {
        const stored = this.read(storage)
        const latest = typeof stored === 'object' && stored !== null
          ? normalizeSettings({ ...settings, ...stored })
          : settings
        // 各页面只写本次变更，保留其他标签页刚保存的偏好分组。
        next = { ...latest, ...pick(settings, keys) }
      }
      storage.setItem(STORAGE_KEY, JSON.stringify(next))
      return true
    }
    catch (error) {
      appLogger.warn('保存用户设置失败', error)
      return false
    }
  }
}

/** 用户设置实例 */
export const userSettings = new UserSettings()
