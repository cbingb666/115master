import type { MotionPreference } from '@115master/ui'
import type { PlayerPreferences } from './playerPreferences'
import type { ThemeMode } from './theme'
import type { JavOrigins } from '@/preferences/jav'
import type { StashDBConfig } from '@/preferences/stashDB'
import { isEqual, pick } from 'lodash'
import { DEFAULT_JAV_ORIGINS, normalizeJavOrigin } from '@/preferences/jav'
import { normalizeStashDBConfig } from '@/preferences/stashDB'
import { USER_SETTINGS_STORAGE_KEY } from './defaultEntry'
import { appLogger } from './logger'
import { normalizePlayerPreferences } from './playerPreferences'

export const IMAGE_CLICK_ZOOM_VALUES = [2, 3, 5, 7, 10] as const
export type ImageClickZoom = typeof IMAGE_CLICK_ZOOM_VALUES[number]
export const MAGNET_PROTOCOL_MODES = ['unset', 'enabled', 'disabled'] as const
export type MagnetProtocolMode = typeof MAGNET_PROTOCOL_MODES[number]

/** 用户设置接口 */
interface Settings {
  /** 打开 115 网盘默认进入 115Master */
  defaultOpenMaster: boolean
  /** 磁力链接协议接管偏好：unset（未配置/老用户懒迁移）| enabled | disabled */
  magnetProtocolMode: MagnetProtocolMode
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
  stashDB: Readonly<StashDBConfig>
  javOrigins: Readonly<JavOrigins>
}

/** 默认设置 */
const DEFAULT_SETTINGS: Settings = {
  defaultOpenMaster: false,
  magnetProtocolMode: 'unset',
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
  stashDB: normalizeStashDBConfig(),
  javOrigins: DEFAULT_JAV_ORIGINS,
}

const STORAGE_KEY = USER_SETTINGS_STORAGE_KEY
const LEGACY_PLAYER_KEY = 'x-player-preferences'
const SYNCED_STORAGE_KEYS = [
  'defaultOpenMaster',
  'magnetProtocolMode',
  'enableFilelistPreview',
  'showOfficialMoviePreview',
  'showOfficialActressAvatar',
  'showDriveActressAvatar',
  'imageClickZoom',
  'showPlayerMovieInfo',
  'stashDB',
  'javOrigins',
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
  const settings: Settings = { ...DEFAULT_SETTINGS, searchHistory: [], player: normalizePlayerPreferences(), stashDB: normalizeStashDBConfig() }
  if (typeof value !== 'object' || value === null)
    return settings

  if ('defaultOpenMaster' in value && typeof value.defaultOpenMaster === 'boolean')
    settings.defaultOpenMaster = value.defaultOpenMaster
  if ('magnetProtocolMode' in value)
    settings.magnetProtocolMode = normalizeMagnetProtocolMode(value.magnetProtocolMode)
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
  if ('stashDB' in value)
    settings.stashDB = normalizeStashDBConfig(value.stashDB)
  if ('javOrigins' in value)
    settings.javOrigins = normalizeJavOrigins(value.javOrigins)
  return settings
}

function mergeStoredSettings(settings: Settings, stored: unknown): Settings {
  const fallback = { ...settings, stashDB: normalizeStashDBConfig(), javOrigins: DEFAULT_JAV_ORIGINS }
  return typeof stored === 'object' && stored !== null
    ? normalizeSettings({ ...fallback, ...stored })
    : fallback
}

function normalizeJavOrigins(value: unknown): Readonly<JavOrigins> {
  if (typeof value !== 'object' || value === null)
    return DEFAULT_JAV_ORIGINS

  return Object.freeze({
    JavDB: normalizeJavOrigin('JavDB' in value ? value.JavDB : undefined) ?? DEFAULT_JAV_ORIGINS.JavDB,
    JavBus: normalizeJavOrigin('JavBus' in value ? value.JavBus : undefined) ?? DEFAULT_JAV_ORIGINS.JavBus,
  })
}

function normalizeImageClickZoom(value: unknown): ImageClickZoom {
  return IMAGE_CLICK_ZOOM_VALUES.find(zoom => zoom === value) ?? DEFAULT_SETTINGS.imageClickZoom
}

function normalizeMagnetProtocolMode(value: unknown): MagnetProtocolMode {
  return MAGNET_PROTOCOL_MODES.find(mode => mode === value) ?? DEFAULT_SETTINGS.magnetProtocolMode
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

type StashDBSaveResult
  = | { status: 'saved' | 'changed', config: StashDBConfig }
    | { status: 'failed' }

/**
 * 用户设置
 */
export class UserSettings {
  value: Omit<Settings, 'stashDB' | 'javOrigins'> & Readonly<Pick<Settings, 'stashDB' | 'javOrigins'>>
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

  readStashDB(): StashDBConfig | undefined {
    const storage = getSafeStorage()
    if (!storage)
      return

    try {
      return normalizeSettings(this.read(storage)).stashDB
    }
    catch {
      appLogger.warn('读取用户设置失败')
    }
  }

  saveStashDB(expected: StashDBConfig, config: StashDBConfig): StashDBSaveResult {
    const storage = getSafeStorage()
    if (!storage)
      return { status: 'failed' }

    let latest: Settings
    try {
      latest = mergeStoredSettings(this.raw, this.read(storage))
    }
    catch {
      appLogger.warn('读取用户设置失败')
      return { status: 'failed' }
    }
    const current = latest.stashDB
    if (current.endpoint !== expected.endpoint || current.apiKey !== expected.apiKey)
      return { status: 'changed', config: current }

    const stashDB = normalizeStashDBConfig(config)
    if (!this.save({ ...latest, stashDB }))
      return { status: 'failed' }

    const previous = this.raw.stashDB
    this.raw.stashDB = stashDB
    this.notify('stashDB', previous, stashDB)
    return { status: 'saved', config: stashDB }
  }

  saveJavOrigin(source: keyof JavOrigins, origin: string): boolean {
    const normalized = normalizeJavOrigin(origin)
    const storage = getSafeStorage()
    if (!normalized || !storage)
      return false

    let latest: Settings
    try {
      latest = mergeStoredSettings(this.raw, this.read(storage))
    }
    catch {
      appLogger.warn('读取用户设置失败')
      return false
    }

    const javOrigins = Object.freeze({ ...latest.javOrigins, [source]: normalized })
    if (!this.save({ ...latest, javOrigins }))
      return false

    const previous = this.raw.javOrigins
    if (!isEqual(previous, javOrigins)) {
      this.raw.javOrigins = javOrigins
      this.notify('javOrigins', previous, javOrigins)
    }
    return true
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
      parsed = this.read(storage)
    }
    catch {
      appLogger.warn('同步跨标签页用户设置失败')
      return
    }
    const previous = pick(this.raw, SYNCED_STORAGE_KEYS)
    const next = pick(normalizeSettings(parsed), SYNCED_STORAGE_KEYS)
    Object.assign(this.raw, next)
    for (const key of SYNCED_STORAGE_KEYS) {
      if (!isEqual(previous[key], next[key]))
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
        if (key === 'javOrigins')
          return false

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
        else if (key === 'magnetProtocolMode') {
          newValue = normalizeMagnetProtocolMode(newValue)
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

  private read(storage: Storage, recoverInvalid = false): unknown {
    const raw = storage.getItem(STORAGE_KEY)
    try {
      return raw === null ? undefined : JSON.parse(raw)
    }
    catch (error) {
      if (!recoverInvalid)
        throw error
      appLogger.warn('读取用户设置失败')
    }
  }

  private load(): Settings {
    const storage = getSafeStorage()
    if (!storage)
      return normalizeSettings(undefined)

    let stored: unknown
    try {
      stored = this.read(storage, true)
    }
    catch {
      appLogger.warn('读取用户设置失败')
      return normalizeSettings(undefined)
    }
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
    catch {
      appLogger.warn('迁移播放器偏好失败')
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
        const latest = mergeStoredSettings(settings, this.read(storage, true))
        // 各页面只写本次变更，保留其他标签页刚保存的偏好分组。
        next = { ...latest, ...pick(settings, keys) }
      }
      storage.setItem(STORAGE_KEY, JSON.stringify(next))
      return true
    }
    catch {
      appLogger.warn('保存用户设置失败')
      return false
    }
  }
}

/** 用户设置实例 */
export const userSettings = new UserSettings()
