import { describe, expect, it, vi } from 'vitest'
import { ACTRESS_CACHE_NAMESPACE, GFRIENDS_CACHE_KEY } from '../cache/keys.ts'
import { createMemoryKeyValueCache } from '../cache/memory.ts'
import { GfriendsActressDB } from './gfriends.ts'

const content = { Content: { Studio: { '演员.jpg': '头像.jpg?t=123' } } }
const REPO_BASE_URL = 'https://cdn.example.test/gfriends'
const FILETREE_URLS = [
  'https://cdn.example.test/gfriends/Filetree.json',
  'https://fallback.example.test/gfriends/Filetree.json',
] as const

describe('gfriendsActressDB', () => {
  it('falls back to secondary URL on primary failure and writes to unified KeyValueCache', async () => {
    const transport = vi.fn()
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
      .mockResolvedValueOnce(Response.json(content))
    const cache = createMemoryKeyValueCache()
    const db = new GfriendsActressDB({
      repoBaseUrl: REPO_BASE_URL,
      filetreeUrls: FILETREE_URLS,
      transport,
      cache,
    })

    await db.init()
    expect(await db.findActress('演员')).toMatchObject({
      folder: 'Studio',
      filename: '头像.jpg?t=123',
      url: `${REPO_BASE_URL}/Content/Studio/头像.jpg?t=123`,
    })
    expect(transport).toHaveBeenNthCalledWith(1, FILETREE_URLS[0], expect.objectContaining({ timeout: 30000 }))
    expect(transport).toHaveBeenNthCalledWith(2, FILETREE_URLS[1], expect.objectContaining({ timeout: 30000 }))

    const stored = await cache.get(ACTRESS_CACHE_NAMESPACE, GFRIENDS_CACHE_KEY)
    expect(stored).toMatchObject({
      imageMap: [['演员', [{ folder: 'Studio', filename: '头像.jpg?t=123', timestamp: 123 }]]],
    })
  })

  it('preserves stale cache when expired update fails offline', async () => {
    let clock = 100_000
    const cache = createMemoryKeyValueCache({ now: () => clock })
    const dayMs = 24 * 60 * 60 * 1000
    await cache.set(
      ACTRESS_CACHE_NAMESPACE,
      GFRIENDS_CACHE_KEY,
      {
        timestamp: Date.now() - 48 * 60 * 60 * 1000,
        imageMap: ['演员', '曾用名'].map(name => [name, [{ folder: 'Studio', filename: '演员.jpg?t=1', timestamp: 1 }]]),
      },
      { ttlMs: dayMs },
    )
    clock += 2 * dayMs

    const staleDb = new GfriendsActressDB({
      repoBaseUrl: REPO_BASE_URL,
      filetreeUrls: FILETREE_URLS,
      transport: vi.fn().mockRejectedValue(new Error('offline')),
      cache,
    })
    expect((await staleDb.getAliasIndex()).get('曾用名')?.names).toEqual(['曾用名', '演员'])
    expect(await staleDb.findActress('演员')).toMatchObject({ filename: '演员.jpg?t=1' })
  })

  it('indexes explicit lookup names with the same named portrait paths and refreshes with the manifest', async () => {
    const notify = vi.fn()
    const transport = vi.fn()
      .mockResolvedValueOnce(Response.json({
        Content: {
          Studio: {
            '月森澪.jpg': '月森澪.jpg?t=1',
            'Ｍｉｏ Ｔｓｕｋｉ.jpg': '月森澪.jpg?t=2',
            '重名.jpg': '月森澪.jpg?t=1',
            '不明甲.jpg': 'default.jpg?t=1',
            '不明乙.jpg': 'default.jpg?t=1',
            'default.jpg': 'default.jpg?t=1',
            '无锚甲.jpg': 'group.jpg?t=1',
            '无锚乙.jpg': 'group.jpg?t=1',
          },
          Other: {
            '月森澪.jpg': 'AI-Fix-月森澪-2.jpg?t=1',
            'Ｍｉｏ Ｔｓｕｋｉ.jpg': 'AI-Fix-月森澪-2.jpg?t=1',
            '重名.jpg': '他人.jpg?t=1',
            '无头像.jpg': '',
          },
        },
      }))
      .mockResolvedValueOnce(Response.json({
        Content: { Studio: { '月森澪.jpg': '月森澪.jpg', '水城零.jpg': '月森澪.jpg' } },
      }))
    const db = new GfriendsActressDB({ repoBaseUrl: REPO_BASE_URL, filetreeUrls: FILETREE_URLS, transport, notify })
    const index = await db.getAliasIndex()
    expect(index.get('mio tsuki')).toBe(index.get('月森澪'))
    expect([...index.keys()].sort()).toEqual(['mio tsuki', '月森澪'])
    expect(index.get('月森澪')).toEqual({
      names: ['月森澪', 'Ｍｉｏ Ｔｓｕｋｉ'],
      portraitPaths: ['Other/AI-Fix-月森澪-2.jpg', 'Studio/月森澪.jpg'],
    })
    expect(await db.getAliasIndex()).toBe(index)
    expect(transport).toHaveBeenCalledTimes(1)
    expect(notify).not.toHaveBeenCalled()
    await db.updateDB()
    expect([...(await db.getAliasIndex()).keys()]).toEqual(['月森澪', '水城零'])
  })
})
