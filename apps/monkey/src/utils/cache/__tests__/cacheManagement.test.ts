import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GMRequestInstance } from '../../request/gmRequest'
import { clearAllCacheGroups, clearCacheGroup, getAllCacheGroupStats, getCacheGroupStats } from '../cacheManagement'
import { gmRequestCache } from '../gmRequestCache'
import { subtitlePreference } from '../subtitlePreference'

const mocks = vi.hoisted(() => ({
  stores: new Map<string, { getStats: ReturnType<typeof vi.fn>, clear: ReturnType<typeof vi.fn> }>(),
}))

vi.mock('@115master/shared', () => ({
  CacheCore: class {
    getStats: ReturnType<typeof vi.fn>
    clear: ReturnType<typeof vi.fn>
    constructor({ storeName }: { storeName: string }) {
      this.getStats = vi.fn()
      this.clear = vi.fn()
      mocks.stores.set(storeName, this)
    }
  },
  InfraError: class extends Error {},
}))
vi.mock('@/utils/logger', () => ({ appLogger: { sub: () => ({ info: vi.fn(), error: vi.fn() }) } }))
vi.mock('vite-plugin-monkey/dist/client', () => ({ GM_info: undefined, GM_xmlhttpRequest: vi.fn() }))

const groupStores = {
  images: ['image_cache', 'video_cover_cache_v1', 'actress_face_json_cache'],
  metadata: ['jav_cache'],
  subtitles: ['subtitle_cache'],
  network: ['gm-request-cache'],
} as const

beforeEach(() => {
  for (const store of mocks.stores.values()) {
    store.getStats.mockReset().mockResolvedValue({ itemCount: 2, estimatedSize: 100 })
    store.clear.mockReset().mockResolvedValue(undefined)
  }
})

describe('cache management', () => {
  it('aggregates only the stores belonging to each group', async () => {
    for (const id of Object.keys(groupStores) as (keyof typeof groupStores)[]) {
      await expect(getCacheGroupStats(id)).resolves.toEqual({
        itemCount: groupStores[id].length * 2,
        estimatedSize: groupStores[id].length * 100,
      })
    }
    expect(subtitlePreference.getStats).not.toHaveBeenCalled()
  })

  it('forwards cancellation to every store in a group', async () => {
    const controller = new AbortController()
    await getCacheGroupStats('images', controller.signal)

    for (const name of groupStores.images)
      expect(mocks.stores.get(name)!.getStats).toHaveBeenCalledWith(controller.signal)
  })

  it.each(Object.entries(groupStores))('clears only the %s group', async (id, storeNames) => {
    await clearCacheGroup(id as keyof typeof groupStores)
    for (const [name, store] of mocks.stores) {
      expect(store.clear).toHaveBeenCalledTimes((storeNames as readonly string[]).includes(name) ? 1 : 0)
    }
  })

  it('attempts every image store even when one clear fails', async () => {
    const error = new Error('Storage unavailable')
    mocks.stores.get('image_cache')!.clear.mockRejectedValue(error)
    await expect(clearCacheGroup('images')).rejects.toBe(error)
    for (const name of groupStores.images)
      expect(mocks.stores.get(name)!.clear).toHaveBeenCalledOnce()
  })

  it('reports all stats even if one group fails', async () => {
    const error = new Error('Storage unavailable')
    mocks.stores.get('jav_cache')!.getStats.mockRejectedValue(error)
    await expect(getAllCacheGroupStats()).resolves.toEqual([
      { id: 'images', status: 'fulfilled', value: { itemCount: 6, estimatedSize: 300 } },
      { id: 'metadata', status: 'rejected', reason: error },
      { id: 'subtitles', status: 'fulfilled', value: { itemCount: 2, estimatedSize: 100 } },
      { id: 'network', status: 'fulfilled', value: { itemCount: 2, estimatedSize: 100 } },
    ])
  })

  it('reports subtitle clear failures and still clears every other cache', async () => {
    const error = new Error('Storage unavailable')
    mocks.stores.get('subtitle_cache')!.clear.mockRejectedValue(error)
    await expect(clearAllCacheGroups()).resolves.toEqual([
      { id: 'images', status: 'fulfilled', value: undefined },
      { id: 'metadata', status: 'fulfilled', value: undefined },
      { id: 'subtitles', status: 'rejected', reason: error },
      { id: 'network', status: 'fulfilled', value: undefined },
    ])
    for (const storeNames of Object.values(groupStores)) {
      for (const storeName of storeNames)
        expect(mocks.stores.get(storeName)!.clear).toHaveBeenCalledOnce()
    }
  })

  it('does not clear subtitle preferences, settings or uploaded files', async () => {
    const clearSettings = vi.fn()
    const removeSetting = vi.fn()
    vi.stubGlobal('localStorage', { clear: clearSettings, removeItem: removeSetting })
    const deleteDatabase = vi.fn()
    vi.stubGlobal('indexedDB', { deleteDatabase })
    try {
      await clearAllCacheGroups()
      expect(subtitlePreference.clear).not.toHaveBeenCalled()
      expect(clearSettings).not.toHaveBeenCalled()
      expect(removeSetting).not.toHaveBeenCalled()
      expect(deleteDatabase).not.toHaveBeenCalled()
      expect([...mocks.stores.keys()].sort()).toEqual([
        ...Object.values(groupStores).flat(),
        'subtitle_preference',
      ].sort())
    }
    finally {
      vi.unstubAllGlobals()
    }
  })

  it('manages the same network cache used by the request singleton', () => {
    expect(GMRequestInstance.getCache()).toBe(gmRequestCache)
  })
})
