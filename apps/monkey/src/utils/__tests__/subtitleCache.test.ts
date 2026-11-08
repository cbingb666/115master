import { describe, expect, it, vi } from 'vitest'
import { SubtitleCache } from '../cache/subtitleCache'
import { appLogger } from '../logger'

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

  it('缓存操作和错误日志不包含搜索词或字幕内容', async () => {
    vi.clearAllMocks()
    const cache = new SubtitleCache()
    const manager = cache.getQuotaManager()
    vi.spyOn(manager, 'recordAccess').mockResolvedValue(undefined)
    vi.spyOn(manager, 'autoCleanup').mockResolvedValue(false)
    vi.spyOn(cache.storage, 'setItem').mockResolvedValue(undefined)
    const keyword = 'private-search-term'
    const subtitles = [{ id: '1', title: 'private-subtitle-title', raw: new Blob(['subtitle']), format: 'srt', downloads: 0, comment: 0 as const, originLanguage: 'en', targetLanguage: 'zh-CN' }]
    const getItem = vi.spyOn(cache.storage, 'getItem').mockResolvedValue({
      version: cache.storageOptions.version,
      value: { subtitles, timestamp: Date.now(), expiresIn: 60_000 },
    })

    expect(await cache.getCache(keyword, 'zh-CN')).toEqual(subtitles)
    await cache.addCache(keyword, 'zh-CN', subtitles)
    getItem.mockRejectedValue(new Error(keyword))
    expect(await cache.getCache(keyword, 'zh-CN')).toBeNull()
    expect(appLogger.error).toHaveBeenCalledWith('获取缓存失败')

    const logs = JSON.stringify([vi.mocked(appLogger.info).mock.calls, vi.mocked(appLogger.error).mock.calls])
    expect(logs).not.toContain(keyword)
    expect(logs).not.toContain(subtitles[0].title)
  })
})
