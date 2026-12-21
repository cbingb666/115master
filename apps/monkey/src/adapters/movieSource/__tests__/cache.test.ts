import { afterEach, describe, expect, it, vi } from 'vitest'
import { javCache } from '@/utils/cache/javCache'
import { idbJavCacheAdapter } from '../cache'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('idbJavCacheAdapter', () => {
  it('reads legacy v2 flat JavInfo entries and converts them to MovieSourceResult', async () => {
    vi.spyOn(javCache, 'get').mockResolvedValueOnce({
      value: {
        provider: {
          name: 'JavDB',
          baseUrl: 'https://javdb.com',
          detailUrl: 'https://javdb.com/v/demo',
          searchUrl: 'https://javdb.com/search?q=TST-123',
        },
        uniqueIds: [{ type: 'jav', value: 'TST-123', default: true }],
        title: '旧缓存标题',
      },
      createdAt: 1,
      updatedAt: 1,
    })

    expect(await idbJavCacheAdapter.get('JavDB:TST-123')).toEqual({
      movie: {
        uniqueIds: [{ type: 'jav', value: 'TST-123', default: true }],
        title: '旧缓存标题',
      },
      provider: {
        id: 'JavDB',
        name: 'JavDB',
        baseUrl: 'https://javdb.com',
        detailUrl: 'https://javdb.com/v/demo',
        searchUrl: 'https://javdb.com/search?q=TST-123',
      },
      sources: ['JavDB'],
      extra: undefined,
    })
  })

  it('evicts stale pre-v2 flat cache entries missing provider metadata', async () => {
    vi.spyOn(javCache, 'get').mockResolvedValueOnce({
      value: { avNumber: 'TST-123', title: '史前缓存' },
      createdAt: 1,
      updatedAt: 1,
    })
    const remove = vi.spyOn(javCache, 'remove').mockResolvedValue(undefined)

    expect(await idbJavCacheAdapter.get('JavBus:TST-123')).toBeUndefined()
    expect(remove).toHaveBeenCalledExactlyOnceWith('JavBus:TST-123')
  })
})
