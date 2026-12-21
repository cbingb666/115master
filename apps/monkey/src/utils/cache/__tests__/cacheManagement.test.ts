import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const clearHooks: Array<() => void> = []
  return {
    clearHooks,
    clearFilePreview: vi.fn(),
    clearRecentCovers: vi.fn(),
    data: {
      getStats: vi.fn(),
      clear: vi.fn(),
    },
    image: {
      getStats: vi.fn(),
      clear: vi.fn(async () => {
        for (const fn of clearHooks)
          fn()
      }),
      onClear: vi.fn((fn: () => void) => {
        clearHooks.push(fn)
        return () => {}
      }),
    },
  }
})

vi.mock('@115master/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@115master/shared')>()
  return {
    ...actual,
    createTwoLayerCache: () => ({
      dbName: '115master_cache_v2',
      data: mocks.data,
      image: mocks.image,
      close: vi.fn(),
    }),
  }
})
vi.mock('@/utils/cache/fileImagePreviewUrls', () => ({
  clearFileImagePreviewUrls: mocks.clearFilePreview,
  getFileImagePreview: vi.fn(),
}))
vi.mock('@/hooks/useVideoCover/memory', () => ({
  clearRecentVideoCovers: mocks.clearRecentCovers,
}))
vi.mock('@/utils/logger', () => ({ appLogger: { sub: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) } }))
vi.mock('vite-plugin-monkey/dist/client', () => ({ GM_info: undefined, GM_xmlhttpRequest: vi.fn() }))

const { GMRequestInstance } = await import('../../request/gmRequest')
const { httpRequestCache } = await import('../httpCache')
const {
  CACHE_LAYER_INFO,
  clearAllCacheLayers,
  clearCacheLayer,
  getAllCacheLayerStats,
  getCacheLayerStats,
} = await import('../cacheManagement')

beforeEach(() => {
  mocks.clearFilePreview.mockClear()
  mocks.clearRecentCovers.mockClear()
  mocks.data.getStats.mockReset().mockResolvedValue({ itemCount: 3, estimatedSize: 150 })
  mocks.data.clear.mockReset().mockResolvedValue(undefined)
  mocks.image.getStats.mockReset().mockResolvedValue({ itemCount: 5, estimatedSize: 500 })
  mocks.image.clear.mockReset().mockImplementation(async () => {
    for (const fn of mocks.clearHooks)
      fn()
  })
})

describe('two-layer cache management', () => {
  it('exposes exactly data and image layers with expected labels', () => {
    expect(Object.keys(CACHE_LAYER_INFO)).toEqual(['data', 'image'])
    expect(CACHE_LAYER_INFO.data.label).toBe('数据缓存')
    expect(CACHE_LAYER_INFO.image.label).toBe('图像缓存')
  })

  it('reads stats independently for data and image layers and forwards AbortSignal', async () => {
    const controller = new AbortController()
    await expect(getCacheLayerStats('data', controller.signal)).resolves.toEqual({ itemCount: 3, estimatedSize: 150 })
    await expect(getCacheLayerStats('image', controller.signal)).resolves.toEqual({ itemCount: 5, estimatedSize: 500 })
    expect(mocks.data.getStats).toHaveBeenCalledWith(controller.signal)
    expect(mocks.image.getStats).toHaveBeenCalledWith(controller.signal)
  })

  it('clears data layer without triggering image L1 hooks', async () => {
    await clearCacheLayer('data')
    expect(mocks.data.clear).toHaveBeenCalledOnce()
    expect(mocks.image.clear).not.toHaveBeenCalled()
    expect(mocks.clearFilePreview).not.toHaveBeenCalled()
    expect(mocks.clearRecentCovers).not.toHaveBeenCalled()
  })

  it('clears image layer and invokes registered L1 memory hooks', async () => {
    await clearCacheLayer('image')
    expect(mocks.image.clear).toHaveBeenCalledOnce()
    expect(mocks.data.clear).not.toHaveBeenCalled()
    expect(mocks.clearFilePreview).toHaveBeenCalledOnce()
    expect(mocks.clearRecentCovers).toHaveBeenCalledOnce()
  })

  it('reports settled stats and clear results even when one layer fails', async () => {
    const error = new Error('Storage unavailable')
    mocks.data.getStats.mockRejectedValueOnce(error)
    await expect(getAllCacheLayerStats()).resolves.toEqual([
      { id: 'data', status: 'rejected', reason: error },
      { id: 'image', status: 'fulfilled', value: { itemCount: 5, estimatedSize: 500 } },
    ])

    mocks.image.clear.mockRejectedValueOnce(error)
    await expect(clearAllCacheLayers()).resolves.toEqual([
      { id: 'data', status: 'fulfilled', value: undefined },
      { id: 'image', status: 'rejected', reason: error },
    ])
    expect(mocks.data.clear).toHaveBeenCalledOnce()
  })

  it('does not touch localStorage settings or delete databases when clearing caches', async () => {
    const clearSettings = vi.fn()
    const removeSetting = vi.fn()
    vi.stubGlobal('localStorage', { clear: clearSettings, removeItem: removeSetting })
    const deleteDatabase = vi.fn()
    vi.stubGlobal('indexedDB', { deleteDatabase })
    try {
      await clearAllCacheLayers()
      expect(clearSettings).not.toHaveBeenCalled()
      expect(removeSetting).not.toHaveBeenCalled()
      expect(deleteDatabase).not.toHaveBeenCalled()
    }
    finally {
      vi.unstubAllGlobals()
    }
  })

  it('connects GMRequestInstance to httpRequestCache backed by data layer', () => {
    expect(GMRequestInstance.getCache()).toBe(httpRequestCache)
  })
})
