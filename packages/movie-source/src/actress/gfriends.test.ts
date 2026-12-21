import { createMemoryDataCache } from '@115master/shared'
import { describe, expect, it, vi } from 'vitest'
import { ACTRESS_CACHE_NAMESPACE, GFRIENDS_CACHE_KEY } from '../cache/keys.ts'
import { GFRIENDS_FILETREE_URLS, GfriendsActressDB } from './gfriends.ts'

const content = { Content: { Studio: { '演员.jpg': '头像.jpg?t=123' } } }

describe('gfriendsActressDB', () => {
  it('falls back to secondary URL on primary failure and writes to unified DataCache', async () => {
    const transport = vi.fn()
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
      .mockResolvedValueOnce(Response.json(content))
    const cache = createMemoryDataCache()
    const db = new GfriendsActressDB({ transport, cache })

    await db.init()
    expect(await db.findActress('演员')).toMatchObject({
      folder: 'Studio',
      filename: '头像.jpg?t=123',
      url: expect.stringContaining('/Content/Studio/头像.jpg?t=123'),
    })
    expect(transport).toHaveBeenNthCalledWith(1, GFRIENDS_FILETREE_URLS[0], expect.objectContaining({ timeout: 30000 }))
    expect(transport).toHaveBeenNthCalledWith(2, GFRIENDS_FILETREE_URLS[1], expect.objectContaining({ timeout: 30000 }))

    const stored = await cache.get(ACTRESS_CACHE_NAMESPACE, GFRIENDS_CACHE_KEY)
    expect(stored).toMatchObject({
      imageMap: [['演员', [{ folder: 'Studio', filename: '头像.jpg?t=123', timestamp: 123 }]]],
    })
  })

  it('preserves stale cache when expired update fails offline', async () => {
    let clock = 100_000
    const cache = createMemoryDataCache({ now: () => clock })
    const dayMs = 24 * 60 * 60 * 1000
    await cache.set(
      ACTRESS_CACHE_NAMESPACE,
      GFRIENDS_CACHE_KEY,
      {
        timestamp: Date.now() - 48 * 60 * 60 * 1000,
        imageMap: [['演员', [{ folder: 'Studio', filename: '旧头像.jpg?t=1', timestamp: 1 }]]],
      },
      { ttlMs: dayMs },
    )
    // 让缓存项在 DataCache 中也过期，验证 includeExpired 仍能保底
    clock += 2 * dayMs

    const staleDb = new GfriendsActressDB({
      transport: vi.fn().mockRejectedValue(new Error('offline')),
      cache,
    })
    await staleDb.init()
    expect(await staleDb.findActress('演员')).toMatchObject({ filename: '旧头像.jpg?t=1' })
  })
})
