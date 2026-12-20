import type { ILogger } from '../logger/types.ts'
import localforage from 'localforage'
// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLEANUP_BATCH_SIZE, DEFAULT_STORE_NAME, META_STORE_NAME } from './const.ts'
import { CacheCore, MetaStore, QuotaManager } from './index.ts'

function createMockStorage() {
  return {
    getItem: vi.fn(),
    setItem: vi.fn(),
    removeItem: vi.fn(),
    clear: vi.fn(),
    iterate: vi.fn(),
    keys: vi.fn(),
  }
}

let mockStorage = createMockStorage()
let createStorageInstance = (_options?: LocalForageOptions) => mockStorage

vi.mock('localforage', () => ({
  default: {
    createInstance: vi.fn((options?: LocalForageOptions) => createStorageInstance(options)),
    INDEXEDDB: 'IndexedDB',
  },
}))

function setupIsolatedStorages() {
  const dataStorage = createMockStorage()
  const metaStorage = createMockStorage()
  createStorageInstance = options => options?.storeName === META_STORE_NAME ? metaStorage : dataStorage
  return { dataStorage, metaStorage }
}

const silentLogger: ILogger = {
  trace: vi.fn(),
  debug: vi.fn(),
  info: vi.fn(),
  log: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  sub: vi.fn(() => silentLogger),
}

function createCache<T>(options: ConstructorParameters<typeof CacheCore<T>>[0] = {}) {
  return new CacheCore<T>({ ...options, logger: silentLogger })
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

beforeEach(() => {
  mockStorage = createMockStorage()
  createStorageInstance = () => mockStorage
  vi.clearAllMocks()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('cacheCore', () => {
  it('creates storage with default options', () => {
    const cache = new CacheCore()
    expect(cache.getQuotaManager()).toBeInstanceOf(QuotaManager)
    expect(new MetaStore()).toBeInstanceOf(MetaStore)
    expect(new QuotaManager(vi.fn(), 'test', 'store')).toBeInstanceOf(QuotaManager)
    expect(localforage.createInstance).toHaveBeenCalledWith(
      expect.objectContaining({
        name: DEFAULT_STORE_NAME,
        storeName: 'cache',
        version: 1,
        driver: 'IndexedDB',
      }),
    )
  })

  it('allows custom name and storeName', () => {
    createCache({ name: 'my_cache', storeName: 'my_store' })
    expect(localforage.createInstance).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'my_cache',
        storeName: 'my_store',
      }),
    )
  })

  it('returns cached value from get', async () => {
    const cache = createCache<string>()
    const value = { value: 'hello', createdAt: 1, updatedAt: 2 }
    mockStorage.getItem.mockResolvedValue(value)

    const result = await cache.get('key')
    expect(result).toEqual(value)
    expect(mockStorage.getItem).toHaveBeenCalledWith('key')
  })

  it('returns null when cache misses', async () => {
    const cache = createCache<string>()
    mockStorage.getItem.mockResolvedValue(null)

    const result = await cache.get('key')
    expect(result).toBeNull()
  })

  it('removes stale versioned entries', async () => {
    const cache = createCache<string>({ version: 2 })
    mockStorage.getItem.mockResolvedValue({ value: 'old', version: 1, createdAt: 1, updatedAt: 1 })

    const result = await cache.get('key')
    expect(result).toBeNull()
    expect(mockStorage.removeItem).toHaveBeenCalledWith('key')
  })

  it('finishes stale removal before allowing a refresh and skips access records', async () => {
    const cache = createCache({ version: 2 })
    mockStorage.getItem.mockResolvedValueOnce({ version: 1 })
    const removal = deferred<void>()
    const started = deferred<void>()
    mockStorage.removeItem.mockImplementationOnce(() => {
      started.resolve()
      return removal.promise
    })
    const read = cache.get('key')
    await started.promise
    expect(mockStorage.setItem).not.toHaveBeenCalled()
    removal.resolve()
    await read
    expect(mockStorage.removeItem).toHaveBeenCalledTimes(2)
  })

  it('limits quota recovery to one forced cleanup and one retry', async () => {
    const cache = createCache()
    const cleanup = vi.spyOn(cache.getQuotaManager(), 'cleanup').mockResolvedValue(['old'])
    const error = new DOMException('quota', 'QuotaExceededError')
    mockStorage.setItem.mockRejectedValueOnce(error).mockRejectedValueOnce(error)
    await cache.set('key', 'value')
    expect(cleanup).toHaveBeenCalledExactlyOnceWith(undefined, true)
    expect(mockStorage.setItem).toHaveBeenCalledTimes(2)
  })

  it('sets value with metadata', async () => {
    const cache = createCache<string>()
    mockStorage.getItem.mockResolvedValue(null)

    await cache.set('key', 'value')

    expect(mockStorage.setItem).toHaveBeenCalledWith(
      'key',
      expect.objectContaining({
        value: 'value',
        createdAt: expect.any(Number),
        updatedAt: expect.any(Number),
      }),
    )
  })

  it('removes value and metadata', async () => {
    const { dataStorage, metaStorage } = setupIsolatedStorages()
    const cache = createCache<string>()
    const recordRemoval = vi.spyOn(cache.getQuotaManager(), 'recordRemoval')

    await cache.remove('key')

    expect(dataStorage.removeItem).toHaveBeenCalledExactlyOnceWith('key')
    expect(recordRemoval).toHaveBeenCalledExactlyOnceWith('key')
    expect(metaStorage.removeItem).toHaveBeenCalledExactlyOnceWith('cache:key')
  })

  it('clears storage and metadata', async () => {
    const { dataStorage, metaStorage } = setupIsolatedStorages()
    const cache = createCache<string>()
    const clearAllMeta = vi.spyOn(cache.getQuotaManager(), 'clearAllMeta')
    metaStorage.iterate.mockImplementation((callback: (value: unknown) => void) => {
      callback({ storeName: 'cache', key: 'a', fullKey: 'cache:a' })
      callback({ storeName: 'other', key: 'b', fullKey: 'other:b' })
    })

    await cache.clear()

    expect(dataStorage.clear).toHaveBeenCalledOnce()
    expect(clearAllMeta).toHaveBeenCalledOnce()
    expect(metaStorage.removeItem).toHaveBeenCalledExactlyOnceWith('cache:a')
  })

  it('does not touch metadata when quota management is disabled', async () => {
    const { dataStorage, metaStorage } = setupIsolatedStorages()
    const cache = createCache<string>({ enableQuotaManagement: false })
    const clearAllMeta = vi.spyOn(cache.getQuotaManager(), 'clearAllMeta')
    const recordRemoval = vi.spyOn(cache.getQuotaManager(), 'recordRemoval')
    metaStorage.iterate.mockImplementation((callback: (value: unknown) => void) => {
      callback({ storeName: 'cache', key: 'a', fullKey: 'cache:a' })
    })

    await cache.remove('key')
    await cache.clear()

    expect(dataStorage.removeItem).toHaveBeenCalledExactlyOnceWith('key')
    expect(dataStorage.clear).toHaveBeenCalledOnce()
    expect(recordRemoval).not.toHaveBeenCalled()
    expect(clearAllMeta).not.toHaveBeenCalled()
    expect(metaStorage.removeItem).not.toHaveBeenCalled()
    expect(metaStorage.iterate).not.toHaveBeenCalled()
  })

  it('returns cache age', async () => {
    const cache = createCache<string>()
    const createdAt = Date.now() - 1000
    mockStorage.getItem.mockResolvedValue({ value: 'hello', createdAt, updatedAt: createdAt, version: 1 })

    const age = await cache.getAge('key')
    expect(age).toBeGreaterThanOrEqual(1000)
  })

  it('returns quota manager instance', () => {
    const cache = createCache<string>()
    expect(cache.getQuotaManager()).toBeInstanceOf(QuotaManager)
  })

  it('returns undefined age for missing key', async () => {
    const cache = createCache<string>()
    mockStorage.getItem.mockResolvedValue(null)

    const age = await cache.getAge('key')
    expect(age).toBeUndefined()
  })

  it('returns cache freshness', async () => {
    const cache = createCache<string>()
    const updatedAt = Date.now() - 2000
    mockStorage.getItem.mockResolvedValue({ value: 'hello', createdAt: updatedAt, updatedAt, version: 1 })

    const freshness = await cache.getFreshness('key')
    expect(freshness).toBeGreaterThanOrEqual(2000)
  })

  it('returns undefined freshness for missing key', async () => {
    const cache = createCache<string>()
    mockStorage.getItem.mockResolvedValue(null)

    const freshness = await cache.getFreshness('key')
    expect(freshness).toBeUndefined()
  })

  it('does not record access when quota management is disabled', async () => {
    const cache = createCache<string>({ enableQuotaManagement: false })
    const recordAccess = vi.spyOn(QuotaManager.prototype, 'recordAccess')
    mockStorage.getItem.mockResolvedValue({ value: 'hello', version: 1, createdAt: 1, updatedAt: 2 })

    await cache.get('key')
    expect(recordAccess).not.toHaveBeenCalled()
  })

  it('does not estimate size or auto cleanup when quota management is disabled', async () => {
    const cache = createCache<string>({ enableQuotaManagement: false })
    const recordAccess = vi.spyOn(QuotaManager.prototype, 'recordAccess')
    const autoCleanup = vi.spyOn(QuotaManager.prototype, 'autoCleanup')
    mockStorage.getItem.mockResolvedValue(null)

    await cache.set('key', 'value')
    const stored = mockStorage.setItem.mock.calls[0][1]
    expect(stored.size).toBeUndefined()
    expect(recordAccess).not.toHaveBeenCalled()
    expect(autoCleanup).not.toHaveBeenCalled()
  })

  it('retries set after quota error when cleanup succeeds', async () => {
    const cache = createCache<string>()
    mockStorage.getItem.mockResolvedValue(null)
    mockStorage.setItem
      .mockRejectedValueOnce(Object.assign(new DOMException('Quota exceeded', 'QuotaExceededError'), { name: 'QuotaExceededError' }))
      .mockResolvedValueOnce(undefined)

    const cleanup = vi.spyOn(QuotaManager.prototype, 'cleanup').mockResolvedValueOnce(['old-key'])

    await cache.set('key', 'value')
    expect(cleanup).toHaveBeenCalled()
    expect(mockStorage.setItem).toHaveBeenCalledTimes(3)
  })

  it('does not retry set after quota error when cleanup is empty', async () => {
    const cache = createCache<string>()
    mockStorage.getItem.mockResolvedValue(null)
    mockStorage.setItem.mockRejectedValueOnce(Object.assign(new DOMException('Quota exceeded', 'QuotaExceededError'), { name: 'QuotaExceededError' }))

    const cleanup = vi.spyOn(QuotaManager.prototype, 'cleanup').mockResolvedValueOnce([])

    await cache.set('key', 'value')
    expect(cleanup).toHaveBeenCalled()
    expect(mockStorage.setItem).toHaveBeenCalledTimes(1)
  })

  it('logs non-quota errors on set', async () => {
    const errorLogger = vi.fn()
    const logger: ILogger = { ...silentLogger, error: errorLogger }
    const cache = new CacheCore<string>({ logger })
    const cleanup = vi.spyOn(cache.getQuotaManager(), 'cleanup').mockResolvedValue(['old-key'])
    mockStorage.getItem.mockResolvedValue(null)
    mockStorage.setItem.mockRejectedValueOnce(new Error('storage failure'))

    await cache.set('key', 'value')
    expect(errorLogger).toHaveBeenCalledExactlyOnceWith('缓存失败')
    expect(cleanup).not.toHaveBeenCalled()
    expect(mockStorage.setItem).toHaveBeenCalledOnce()
  })

  describe('getStats', () => {
    it('returns zero totals for an empty store', async () => {
      const cache = createCache({ enableQuotaManagement: false })
      mockStorage.keys.mockResolvedValueOnce([])

      expect(await cache.getStats()).toEqual({ itemCount: 0, estimatedSize: 0 })
    })

    it('counts actual entries and reestimates nested binary values without metadata', async () => {
      const cache = createCache({ enableQuotaManagement: false })
      const value = {
        files: [new Blob(['hello']), { buffer: new ArrayBuffer(7) }],
        view: new Uint16Array(4),
        data: new DataView(new ArrayBuffer(12), 2, 3),
      }
      mockStorage.keys.mockResolvedValueOnce(['first', 'second'])
      mockStorage.getItem
        .mockResolvedValueOnce({ value, size: 1, createdAt: 1, updatedAt: 1 })
        .mockResolvedValueOnce({ value: new Blob(['abc']), createdAt: 1, updatedAt: 1 })

      const stats = await cache.getStats()
      expect(stats.itemCount).toBe(2)
      expect(stats.estimatedSize).toBe(45)
      expect(mockStorage.getItem).toHaveBeenNthCalledWith(1, 'first')
      expect(mockStorage.getItem).toHaveBeenNthCalledWith(2, 'second')
      expect(mockStorage.setItem).not.toHaveBeenCalled()
    })

    it('handles circular references while retaining nested binary sizes', async () => {
      const cache = createCache()
      const value: { blob: Blob, self?: unknown } = { blob: new Blob(['hello']) }
      value.self = value
      mockStorage.keys.mockResolvedValueOnce(['circular'])
      mockStorage.getItem.mockResolvedValueOnce({ value, createdAt: 1, updatedAt: 1 })

      expect((await cache.getStats()).estimatedSize).toBeGreaterThanOrEqual(5)
    })

    it('skips entries removed after listing keys', async () => {
      const cache = createCache()
      mockStorage.keys.mockResolvedValueOnce(['removed', 'kept'])
      mockStorage.getItem
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ value: 'value', createdAt: 1, updatedAt: 1 })

      expect(await cache.getStats()).toEqual({ itemCount: 1, estimatedSize: 7 })
    })

    it('yields while estimating a large single entry', async () => {
      const cache = createCache()
      const value = Array.from({ length: 3000 }, (_, index) => ({
        folder: `folder-${index}`,
        filename: `actor-${index}.jpg`,
        timestamp: index,
      }))
      mockStorage.keys.mockResolvedValueOnce(['large'])
      mockStorage.getItem.mockResolvedValueOnce({ value, createdAt: 1, updatedAt: 1 })
      let timerRan = false
      setTimeout(() => timerRan = true, 0)

      const stats = await cache.getStats()

      expect(timerRan).toBe(true)
      expect(stats.itemCount).toBe(1)
      expect(stats.estimatedSize).toBeGreaterThan(0)
    })

    it('yields while estimating a large string entry', async () => {
      const cache = createCache<string>()
      const value = 'subtitle content\n'.repeat(20_000)
      mockStorage.keys.mockResolvedValueOnce(['large-string'])
      mockStorage.getItem.mockResolvedValueOnce({ value, createdAt: 1, updatedAt: 1 })
      let timerRan = false
      setTimeout(() => timerRan = true, 0)

      const stats = await cache.getStats()

      expect(timerRan).toBe(true)
      expect(stats.estimatedSize).toBe(new Blob([JSON.stringify(value)]).size)
    })

    it('reads cache entries in bounded concurrent batches', async () => {
      const cache = createCache<string>()
      const keys = Array.from({ length: 17 }, (_, index) => `key-${index}`)
      const pending = keys.slice(0, 16).map(() => deferred<{ value: string, createdAt: number, updatedAt: number }>())
      mockStorage.keys.mockResolvedValueOnce(keys)
      pending.forEach(({ promise }) => mockStorage.getItem.mockReturnValueOnce(promise))
      mockStorage.getItem.mockResolvedValueOnce({ value: 'last', createdAt: 1, updatedAt: 1 })

      const statsPromise = cache.getStats()
      await Promise.resolve()

      expect(mockStorage.getItem).toHaveBeenCalledTimes(16)
      pending.forEach(({ resolve }, index) => resolve({ value: `value-${index}`, createdAt: 1, updatedAt: 1 }))
      await expect(statsPromise).resolves.toEqual({ itemCount: 17, estimatedSize: 156 })
      expect(mockStorage.getItem).toHaveBeenCalledTimes(17)
    })

    it('stops reading later batches after cancellation', async () => {
      const cache = createCache<string>()
      const controller = new AbortController()
      const reason = new Error('view closed')
      const keys = Array.from({ length: 17 }, (_, index) => `key-${index}`)
      const pending = keys.slice(0, 16).map(() => deferred<{ value: string, createdAt: number, updatedAt: number }>())
      mockStorage.keys.mockResolvedValueOnce(keys)
      pending.forEach(({ promise }) => mockStorage.getItem.mockReturnValueOnce(promise))

      const statsPromise = cache.getStats(controller.signal)
      await Promise.resolve()
      expect(mockStorage.getItem).toHaveBeenCalledTimes(16)

      controller.abort(reason)
      pending.forEach(({ resolve }) => resolve({ value: 'value', createdAt: 1, updatedAt: 1 }))
      await expect(statsPromise).rejects.toBe(reason)
      expect(mockStorage.getItem).toHaveBeenCalledTimes(16)
    })

    it('propagates storage failures', async () => {
      const cache = createCache()
      const error = new Error('storage unavailable')
      mockStorage.keys.mockRejectedValueOnce(error)

      await expect(cache.getStats()).rejects.toBe(error)
    })
  })

  describe('estimateSize', () => {
    it('estimates Blob size', async () => {
      const cache = createCache<Blob>()
      const blob = new Blob(['hello'], { type: 'text/plain' })
      mockStorage.getItem.mockResolvedValue(null)

      await cache.set('key', blob)
      const stored = mockStorage.setItem.mock.calls[0][1]
      expect(stored.size).toBe(blob.size)
    })

    it('estimates Blob array size', async () => {
      const cache = createCache<Blob[]>()
      const blobs = [
        new Blob(['a'], { type: 'text/plain' }),
        new Blob(['bc'], { type: 'text/plain' }),
      ]
      mockStorage.getItem.mockResolvedValue(null)

      await cache.set('key', blobs)
      const stored = mockStorage.setItem.mock.calls[0][1]
      expect(stored.size).toBe(3)
    })

    it('includes non-Blob items in mixed arrays', async () => {
      const cache = createCache<Array<Blob | string>>()
      const blobs = [new Blob(['a'], { type: 'text/plain' }), 'not-a-blob']
      mockStorage.getItem.mockResolvedValue(null)

      await cache.set('key', blobs)
      const stored = mockStorage.setItem.mock.calls[0][1]
      expect(stored.size).toBeGreaterThan(1)
    })

    it('includes nested binary values in stored quota estimates', async () => {
      const cache = createCache()
      mockStorage.getItem.mockResolvedValue(null)

      await cache.set('key', {
        files: [new Blob(['hello']), { buffer: new ArrayBuffer(7) }],
        view: new Uint16Array(4),
        data: new DataView(new ArrayBuffer(12), 2, 3),
      })

      const stored = mockStorage.setItem.mock.calls[0][1]
      expect(stored.size).toBe(42)
    })

    it('estimates plain object size', async () => {
      const cache = createCache<{ a: number }>()
      mockStorage.getItem.mockResolvedValue(null)

      await cache.set('key', { a: 1 })
      const stored = mockStorage.setItem.mock.calls[0][1]
      expect(stored.size).toBeGreaterThan(0)
    })

    it('skips size when value is not serializable', async () => {
      const cache = createCache<unknown>()
      mockStorage.getItem.mockResolvedValue(null)
      const value = {
        toJSON: () => {
          throw new Error('fail')
        },
      }

      await cache.set('key', value)
      const stored = mockStorage.setItem.mock.calls[0][1]
      expect(stored.size).toBeUndefined()
    })

    it('does not log a cache key or serialization error details', async () => {
      const cache = createCache<unknown>()
      mockStorage.getItem.mockResolvedValue(null)
      await cache.set('private-key', {
        toJSON: () => {
          throw new Error('private-value')
        },
      })
      expect(silentLogger.warn).toHaveBeenCalledWith('无法估算缓存项的大小')
      const logs = JSON.stringify(vi.mocked(silentLogger.warn).mock.calls)
      expect(logs).not.toContain('private-key')
      expect(logs).not.toContain('private-value')
    })
  })
})

describe('metaStore', () => {
  it('creates meta storage with defaults', () => {
    void new MetaStore(undefined, undefined, silentLogger)
    expect(localforage.createInstance).toHaveBeenCalledWith(
      expect.objectContaining({
        name: DEFAULT_STORE_NAME,
        storeName: META_STORE_NAME,
      }),
    )
  })

  it('generates full key with storeName prefix', async () => {
    const metaStore = new MetaStore('name', 'store', silentLogger)
    mockStorage.getItem.mockResolvedValue(null)

    await metaStore.getMeta('key')
    expect(mockStorage.getItem).toHaveBeenCalledWith('store:key')
  })

  it('filters meta by storeName', async () => {
    const metaStore = new MetaStore('name', 'store', silentLogger)
    mockStorage.iterate.mockImplementation((callback: (value: unknown) => void) => {
      callback({ storeName: 'other', key: 'a' })
      callback({ storeName: 'store', key: 'b' })
    })

    const result = await metaStore.getAllMeta()
    expect(result).toHaveLength(1)
    expect(result[0].key).toBe('b')
  })

  it('sorts meta by lastAccessed descending', async () => {
    const metaStore = new MetaStore('name', 'store', silentLogger)
    mockStorage.iterate.mockImplementation((callback: (value: unknown) => void) => {
      callback({ storeName: 'store', key: 'a', lastAccessed: 10 })
      callback({ storeName: 'store', key: 'b', lastAccessed: 30 })
    })

    const result = await metaStore.getSortedByLastAccessed(false)
    expect(result.map(item => item.key)).toEqual(['b', 'a'])
  })

  it('preserves existing size in updateMeta when size is omitted', async () => {
    const metaStore = new MetaStore('name', 'store', silentLogger)
    mockStorage.getItem.mockResolvedValue({
      key: 'key',
      fullKey: 'store:key',
      storeName: 'store',
      lastAccessed: 1,
      createdAt: 1,
      updatedAt: 1,
      size: 42,
    })

    await metaStore.updateMeta('key')
    const stored = mockStorage.setItem.mock.calls[0][1]
    expect(stored.size).toBe(42)
  })

  it('logs error when updateMeta fails', async () => {
    const errorLogger = vi.fn()
    const logger: ILogger = { ...silentLogger, error: errorLogger, sub: () => ({ ...silentLogger, error: errorLogger }) }
    const metaStore = new MetaStore('name', 'store', logger)
    mockStorage.getItem.mockRejectedValue(new Error('read error'))

    await metaStore.updateMeta('key')
    expect(errorLogger).toHaveBeenCalled()
  })

  it('returns createdAt and updatedAt for a key', async () => {
    const metaStore = new MetaStore('name', 'store', silentLogger)
    mockStorage.getItem.mockResolvedValue({
      key: 'key',
      fullKey: 'store:key',
      storeName: 'store',
      lastAccessed: 3,
      createdAt: 1,
      updatedAt: 2,
    })

    expect(await metaStore.getCreatedAt('key')).toBe(1)
    expect(await metaStore.getUpdatedAt('key')).toBe(2)
  })

  it('returns undefined createdAt and updatedAt for missing key', async () => {
    const metaStore = new MetaStore('name', 'store', silentLogger)
    mockStorage.getItem.mockResolvedValue(null)

    expect(await metaStore.getCreatedAt('key')).toBeUndefined()
    expect(await metaStore.getUpdatedAt('key')).toBeUndefined()
  })

  it('sorts meta by createdAt', async () => {
    const metaStore = new MetaStore('name', 'store', silentLogger)
    mockStorage.iterate.mockImplementation((callback: (value: unknown) => void) => {
      callback({ storeName: 'store', key: 'b', createdAt: 20 })
      callback({ storeName: 'store', key: 'a', createdAt: 10 })
    })

    const result = await metaStore.getSortedByCreatedAt()
    expect(result.map(item => item.key)).toEqual(['a', 'b'])
  })

  it('sorts meta by updatedAt descending', async () => {
    const metaStore = new MetaStore('name', 'store', silentLogger)
    mockStorage.iterate.mockImplementation((callback: (value: unknown) => void) => {
      callback({ storeName: 'store', key: 'b', updatedAt: 20 })
      callback({ storeName: 'store', key: 'a', updatedAt: 30 })
    })

    const result = await metaStore.getSortedByUpdatedAt(false)
    expect(result.map(item => item.key)).toEqual(['a', 'b'])
  })
})

describe('quotaManager', () => {
  function createQuotaManager(removeItem = vi.fn()) {
    return new QuotaManager(removeItem, 'name', 'store', silentLogger)
  }

  function stubStorageEstimate(estimate: { usage?: number, quota?: number }) {
    vi.stubGlobal('navigator', {
      storage: {
        estimate: vi.fn().mockResolvedValue(estimate),
      },
    })
  }

  it('returns true when usage exceeds threshold', async () => {
    const quota = createQuotaManager()
    stubStorageEstimate({ usage: 900, quota: 1000 })

    expect(await quota.shouldCleanup()).toBe(true)
  })

  it('returns false when usage is below threshold', async () => {
    const quota = createQuotaManager()
    stubStorageEstimate({ usage: 100, quota: 1000 })

    expect(await quota.shouldCleanup()).toBe(false)
  })

  it('returns default usage when storage estimate values are undefined', async () => {
    const quota = createQuotaManager()
    stubStorageEstimate({ usage: undefined, quota: undefined })

    const result = await quota.getStorageUsage()
    expect(result).toEqual({ usage: 0, quota: 0, usageRatio: 0 })
  })

  it('returns empty array when no oldest items to cleanup', async () => {
    const quota = createQuotaManager()
    stubStorageEstimate({ usage: 900, quota: 1000 })

    mockStorage.iterate.mockImplementation(() => {})

    const cleaned = await quota.cleanup()
    expect(cleaned).toEqual([])
  })

  it('cleans oldest items when over threshold', async () => {
    const removeItem = vi.fn()
    const quota = createQuotaManager(removeItem)
    stubStorageEstimate({ usage: 900, quota: 1000 })

    mockStorage.iterate.mockImplementation((callback: (value: unknown) => void) => {
      for (let i = 0; i < CLEANUP_BATCH_SIZE + 5; i++) {
        callback({
          storeName: 'store',
          key: `key${i}`,
          lastAccessed: i,
        })
      }
    })

    const cleaned = await quota.cleanup()
    expect(cleaned).toHaveLength(CLEANUP_BATCH_SIZE)
    expect(removeItem).toHaveBeenCalledTimes(CLEANUP_BATCH_SIZE)
  })

  it('skips items that fail during cleanup', async () => {
    const removeItem = vi.fn().mockRejectedValueOnce(new Error('remove failed'))
    const quota = createQuotaManager(removeItem)
    stubStorageEstimate({ usage: 900, quota: 1000 })

    mockStorage.iterate.mockImplementation((callback: (value: unknown) => void) => {
      callback({ storeName: 'store', key: 'fail', lastAccessed: 1 })
      callback({ storeName: 'store', key: 'ok', lastAccessed: 2 })
    })

    const cleaned = await quota.cleanup(2)
    expect(silentLogger.error).toHaveBeenCalledWith('清理缓存项失败')
    expect(JSON.stringify(vi.mocked(silentLogger.error).mock.calls)).not.toContain('fail')
    expect(cleaned).toEqual(['ok'])
  })

  it('returns empty array when cleanup is not needed', async () => {
    const quota = createQuotaManager()
    stubStorageEstimate({ usage: 100, quota: 1000 })

    const cleaned = await quota.cleanup()
    expect(cleaned).toEqual([])
  })

  it('returns true from autoCleanup when cleanup runs', async () => {
    const removeItem = vi.fn()
    const quota = createQuotaManager(removeItem)
    stubStorageEstimate({ usage: 900, quota: 1000 })

    mockStorage.iterate.mockImplementation((callback: (value: unknown) => void) => {
      callback({ storeName: 'store', key: 'old', lastAccessed: 1 })
    })

    const result = await quota.autoCleanup()
    expect(result).toBe(true)
  })

  it('returns false from autoCleanup when no cleanup is needed', async () => {
    const quota = createQuotaManager()
    stubStorageEstimate({ usage: 100, quota: 1000 })

    const result = await quota.autoCleanup()
    expect(result).toBe(false)
  })
})
