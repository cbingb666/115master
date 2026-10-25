import { describe, expect, it, vi } from 'vitest'
import { SubtitleCache } from '../cache/subtitleCache'

vi.mock('../logger', () => {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), sub: vi.fn() }
  logger.sub.mockReturnValue(logger)
  return { appLogger: logger }
})

describe('字幕缓存编码', () => {
  it('不复用可能已被文本解码的旧版本字幕缓存', async () => {
    const cache = new SubtitleCache()
    vi.spyOn(cache.getQuotaManager(), 'recordAccess').mockResolvedValue(undefined)
    vi.spyOn(cache.getQuotaManager(), 'recordRemoval').mockResolvedValue(undefined)
    vi.spyOn(cache.storage, 'removeItem').mockResolvedValue(undefined)
    const subtitles = [{
      id: 'old',
      title: 'movie',
      raw: new Blob(['中文'], { type: 'text/plain; charset=gbk' }),
      format: 'srt',
    }]
    const item = {
      version: 2,
      value: { subtitles, timestamp: Date.now(), expiresIn: 60_000 },
    }
    const getItem = vi.spyOn(cache.storage, 'getItem').mockResolvedValue(item)

    expect(await cache.getCache('movie', 'zh-CN')).toBeNull()

    getItem.mockResolvedValue({ ...item, version: cache.storageOptions.version })
    expect(await cache.getCache('movie', 'zh-CN')).toEqual(subtitles)
  })
})
