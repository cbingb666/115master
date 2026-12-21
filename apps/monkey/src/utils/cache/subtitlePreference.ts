import type { Subtitle } from '@115master/player-features'
import { appLogger } from '@/utils/logger'
import { PREFERENCES_DB_NAME, SUBTITLE_PREFERENCE_STORE } from './const'

/** 字幕偏好 Type */
export type SubtitlePreference = Subtitle

const STORE_PREFIX = 'subtitle_preference'
const PREFERENCES_DB_VERSION = 1

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'))
  })
}

function waitTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'))
    tx.onabort = () => reject(tx.error ?? new DOMException('Transaction aborted', 'AbortError'))
  })
}

export interface SubtitlePreferenceManagerOptions {
  dbName?: string
  indexedDB?: IDBFactory
  /** 首次读写前等待旧库字幕偏好迁移完成 */
  waitForMigration?: () => Promise<unknown>
}

/**
 * 独立于缓存层的用户字幕偏好持久化存储。
 * 使用独立原生 IndexedDB `115master_preferences`，不随「清除缓存」被误删。
 */
export class SubtitlePreferenceManager {
  protected logger = appLogger.sub('SubtitlePreferenceManager')
  private readonly dbName: string
  private readonly customIdb?: IDBFactory
  private waitForMigration?: () => Promise<unknown>
  private dbPromise?: Promise<IDBDatabase>
  private activeDb?: IDBDatabase

  constructor(options: SubtitlePreferenceManagerOptions = {}) {
    this.dbName = options.dbName ?? PREFERENCES_DB_NAME
    this.customIdb = options.indexedDB
    this.waitForMigration = options.waitForMigration
  }

  /** 绑定启动期旧库迁移等待函数 */
  setMigrationGuard(waitForMigration: () => Promise<unknown>) {
    this.waitForMigration = waitForMigration
  }

  /** 保存字幕偏好 */
  async savePreference(pickcode: string, subtitle: Subtitle | null): Promise<void> {
    try {
      await this.waitForMigration?.().catch(() => {})
      const db = await this.openDB()
      const key = this.getStoreKey(pickcode)
      const tx = db.transaction(SUBTITLE_PREFERENCE_STORE, 'readwrite')
      const done = waitTransaction(tx)
      const store = tx.objectStore(SUBTITLE_PREFERENCE_STORE)
      if (subtitle)
        store.put(subtitle, key)
      else
        store.delete(key)
      await done
    }
    catch (error) {
      this.logger.error('保存字幕偏好失败', error)
    }
  }

  /** 获取字幕偏好 */
  async getPreference(pickcode: string): Promise<SubtitlePreference | null> {
    try {
      await this.waitForMigration?.().catch(() => {})
      const db = await this.openDB()
      const key = this.getStoreKey(pickcode)
      const tx = db.transaction(SUBTITLE_PREFERENCE_STORE, 'readonly')
      const store = tx.objectStore(SUBTITLE_PREFERENCE_STORE)
      const result = await requestToPromise<SubtitlePreference | undefined>(store.get(key))
      return result ?? null
    }
    catch {
      return null
    }
  }

  /**
   * 从旧缓存库导入字幕偏好条目（仅在目标键不存在时写入，保证幂等且不覆盖新偏好）。
   * 内部直接写入新库，不触发 migration guard 避免循环等待。
   */
  async importLegacyEntries(entries: ReadonlyArray<readonly [string, SubtitlePreference]>): Promise<number> {
    if (!entries.length)
      return 0
    const db = await this.openDB()
    const tx = db.transaction(SUBTITLE_PREFERENCE_STORE, 'readwrite')
    const done = waitTransaction(tx)
    const store = tx.objectStore(SUBTITLE_PREFERENCE_STORE)
    let imported = 0
    for (const [key, value] of entries) {
      const getReq = store.get(key)
      getReq.onsuccess = () => {
        if (getReq.result === undefined) {
          store.put(value, key)
          imported++
        }
      }
    }
    await done
    return imported
  }

  close() {
    this.activeDb?.close()
    this.activeDb = undefined
    this.dbPromise = undefined
  }

  private openDB(): Promise<IDBDatabase> {
    if (this.dbPromise)
      return this.dbPromise
    const idb = this.customIdb ?? globalThis.indexedDB
    if (!idb)
      return Promise.reject(new Error('IndexedDB is unavailable'))

    const pending = new Promise<IDBDatabase>((resolve, reject) => {
      const request = idb.open(this.dbName, PREFERENCES_DB_VERSION)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(SUBTITLE_PREFERENCE_STORE))
          db.createObjectStore(SUBTITLE_PREFERENCE_STORE)
      }
      request.onsuccess = () => {
        const db = request.result
        this.activeDb = db
        db.onversionchange = () => {
          db.close()
          if (this.activeDb === db)
            this.activeDb = undefined
          if (this.dbPromise === pending)
            this.dbPromise = undefined
        }
        resolve(db)
      }
      request.onerror = () => {
        if (this.dbPromise === pending)
          this.dbPromise = undefined
        reject(request.error ?? new Error(`Failed to open preferences DB "${this.dbName}"`))
      }
    })
    this.dbPromise = pending
    return pending
  }

  private getStoreKey(videoName: string): string {
    const cleanName = videoName.replace(/\.[^/.]+$/, '').trim()
    return `${STORE_PREFIX}${cleanName}`
  }
}

/** 字幕偏好单例 */
export const subtitlePreference = new SubtitlePreferenceManager()
