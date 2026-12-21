import { describe, expect, it, vi } from 'vitest'
import { GFRIENDS_FILETREE_URLS, GfriendsActressDB } from './gfriends.ts'

const content = { Content: { Studio: { '演员.jpg': '头像.jpg?t=123' } } }

describe('gfriendsActressDB', () => {
  it('falls back to secondary URL on primary failure and preserves stale cache on offline update', async () => {
    const transport = vi.fn()
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
      .mockResolvedValueOnce(Response.json(content))
    const save = vi.fn()
    const db = new GfriendsActressDB({
      transport,
      cache: {
        getActressData: vi.fn().mockResolvedValue(null),
        saveActressData: save,
      },
    })

    await db.init()
    expect(await db.findActress('演员')).toMatchObject({
      folder: 'Studio',
      filename: '头像.jpg?t=123',
      url: expect.stringContaining('/Content/Studio/头像.jpg?t=123'),
    })
    expect(transport).toHaveBeenNthCalledWith(1, GFRIENDS_FILETREE_URLS[0], expect.objectContaining({ timeout: 30000 }))
    expect(transport).toHaveBeenNthCalledWith(2, GFRIENDS_FILETREE_URLS[1], expect.objectContaining({ timeout: 30000 }))
    expect(save).toHaveBeenCalledOnce()

    const staleDb = new GfriendsActressDB({
      transport: vi.fn().mockRejectedValue(new Error('offline')),
      cache: {
        getActressData: vi.fn().mockResolvedValue({
          timestamp: Date.now() - 48 * 60 * 60 * 1000,
          imageMap: [['演员', [{ folder: 'Studio', filename: '旧头像.jpg?t=1', timestamp: 1 }]]],
        }),
        saveActressData: vi.fn(),
      },
    })
    await staleDb.init()
    expect(await staleDb.findActress('演员')).toMatchObject({ filename: '旧头像.jpg?t=1' })
  })
})
