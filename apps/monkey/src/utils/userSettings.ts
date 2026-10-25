import type { ThemeMode } from './theme'
import { appLogger } from './logger'

/** 用户设置接口 */
interface Settings {
  /** 启动文件列表预览 */
  enableFilelistPreview: boolean
  /** 主题模式：跟随系统 / 浅色 / 深色 */
  theme: ThemeMode
  searchHistoryLimit: number
  searchHistory: string[]
}

/** 默认设置 */
const DEFAULT_SETTINGS: Settings = {
  enableFilelistPreview: true,
  theme: 'system',
  searchHistoryLimit: 10,
  searchHistory: [],
}

const STORAGE_KEY = '115Master_user_settings'

/** 本地设置由站点共享，只接收已知字段的有效值。 */
function normalizeSettings(value: unknown): Settings {
  const settings: Settings = { ...DEFAULT_SETTINGS, searchHistory: [] }
  if (typeof value !== 'object' || value === null)
    return settings

  if ('enableFilelistPreview' in value && typeof value.enableFilelistPreview === 'boolean')
    settings.enableFilelistPreview = value.enableFilelistPreview
  if ('theme' in value && (value.theme === 'system' || value.theme === 'light' || value.theme === 'dark'))
    settings.theme = value.theme
  if ('searchHistoryLimit' in value)
    settings.searchHistoryLimit = normalizeHistoryLimit(value.searchHistoryLimit)
  if ('searchHistory' in value)
    settings.searchHistory = normalizeHistory(value.searchHistory, settings.searchHistoryLimit)
  return settings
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
  private watchTasks: AnyWatchTask[] = []
  constructor() {
    this.value = this.create()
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

  /** 创建用户设置 */
  private create() {
    const userSettings = this.load()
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
        Reflect.set(target, key, newValue)
        this.save(target)
        // 触发相关的watch回调
        this.watchTasks.forEach((task) => {
          if (key === 'searchHistoryLimit' && task.key === 'searchHistory')
            (task.callback as (oldValue: unknown, newValue: unknown) => void)(oldHistory, target.searchHistory)
          if (task.key === key) {
            (task.callback as (oldValue: unknown, newValue: unknown) => void)(oldValue, newValue)
          }
        })

        return true
      },
    })
    return proxy
  }

  private load(): Settings {
    try {
      const stored = localStorage.getItem(STORAGE_KEY)
      return normalizeSettings(stored === null ? undefined : JSON.parse(stored))
    }
    catch (error) {
      appLogger.warn('读取用户设置失败', error)
      return normalizeSettings(undefined)
    }
  }

  private save(settings: Settings) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
    }
    catch (error) {
      appLogger.warn('保存用户设置失败', error)
    }
  }
}

/** 用户设置实例 */
export const userSettings = new UserSettings()
