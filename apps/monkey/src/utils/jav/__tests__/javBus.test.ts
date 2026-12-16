// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest'
import { javCache } from '@/utils/cache/javCache'
import { JAV_SOURCE } from '../jav'
import { JavBus } from '../javBus'

afterEach(() => {
  vi.restoreAllMocks()
})

it('按 NFO 字段区分片商、发行商、系列与横竖封面', async () => {
  const bus = new JavBus()
  vi.spyOn(bus.request, 'get').mockResolvedValueOnce(new Response(`
    <div class="container">
      <h3>TST-123 示例影片</h3>
      <div class="movie">
        <a class="bigImage"><img src="/pics/cover/demo_b.jpg"></a>
        <div class="info">
          <p><span class="header">識別碼:</span><span>TST-123</span></p>
          <p><span class="header">發行日期:</span> 2024-02-29</p>
          <p><span class="header">長度:</span> 120 分鐘</p>
          <p><span class="header">導演:</span><a href="/director/a">导演甲</a></p>
          <p><span class="header">製作商:</span><a>制作甲</a></p>
          <p><span class="header">發行商:</span><a>发行乙</a></p>
          <p><span class="header">系列:</span><a>系列一</a><a>系列二</a></p>
          <p class="header">類別:</p><p><a>剧情</a></p>
        </div>
      </div>
    </div>
    <div id="sample-waterfall"><a href="/sample.jpg"><img src="/small.jpg"></a></div>
  `))
  const info = await bus.getInfoByAvNumber('TST-123')
  const detailUrl = 'https://www.javbus.com/TST-123'
  const searchUrl = 'https://www.javbus.com/search/TST-123'
  expect(info).toMatchObject({
    provider: { name: JAV_SOURCE.JAVBUS, baseUrl: 'https://www.javbus.com', detailUrl, searchUrl },
    uniqueIds: [{ type: 'jav', value: 'TST-123', default: true }],
    title: '示例影片',
    premiered: '2024-02-29',
    runtime: 120,
    directors: [{ name: '导演甲', url: 'https://www.javbus.com/director/a' }],
    studios: [{ name: '制作甲' }],
    extra: { publishers: [{ name: '发行乙' }] },
    sets: [{ name: '系列一' }, { name: '系列二' }],
    genres: [{ name: '剧情' }],
    art: {
      landscape: { url: 'https://www.javbus.com/pics/cover/demo_b.jpg', referer: detailUrl },
      poster: { url: 'https://www.javbus.com/pics/thumb/demo.jpg', referer: searchUrl },
      fanart: [{ url: 'https://www.javbus.com/sample.jpg', preview: 'https://www.javbus.com/small.jpg' }],
    },
  })
})

it('旧版扁平缓存按未命中处理', async () => {
  const get = vi.spyOn(javCache.storage, 'getItem')
  get.mockResolvedValue({ value: { avNumber: 'TST-123', title: '旧标题' }, createdAt: 1, updatedAt: 1 })
  const remove = vi.spyOn(javCache, 'remove').mockResolvedValue(undefined)
  expect(await new JavBus().getInfoByCache('TST-123')).toBeUndefined()
  expect(remove).toHaveBeenCalledWith('JavBus:TST-123')
})

it('按配置主站探测和查询，并据此解析相对链接', async () => {
  const origin = 'https://bus.example.test:8443'
  const bus = new JavBus(origin)
  const get = vi.spyOn(bus.request, 'get')
    .mockResolvedValueOnce(new Response('<a class="movie-box" href="/TST-123">示例影片</a>'))
    .mockResolvedValueOnce(new Response('<div class="container"><a class="bigImage"><img src="/pics/cover/demo_b.jpg"></a></div>'))
  expect(await bus.testConnection(new AbortController().signal)).toBe(true)
  const info = await bus.getInfoByAvNumber('TST-123')
  const detailUrl = `${origin}/TST-123`
  const searchUrl = `${origin}/search/TST-123`
  expect(info).toMatchObject({
    provider: { baseUrl: origin, detailUrl, searchUrl },
    art: {
      landscape: { url: `${origin}/pics/cover/demo_b.jpg`, referer: detailUrl },
      poster: { url: `${origin}/pics/thumb/demo.jpg`, referer: searchUrl },
    },
  })
  expect(get.mock.calls.map(([url]) => url)).toEqual([origin, detailUrl])
})

it('同一来源并发查询时，封面与详情链接始终对应各自影片', async () => {
  const bus = new JavBus()
  vi.spyOn(bus.request, 'get').mockImplementation(async url => new Response(`
    <div class="container"><a class="bigImage"><img src="${new URL(url).pathname}.jpg"></a></div>
  `))
  const codes = ['TST-001', 'TST-002']
  const movies = await Promise.all(codes.map(code => bus.getInfoByAvNumber(code)))
  for (const [index, code] of codes.entries()) {
    const detailUrl = `https://www.javbus.com/${code}`
    expect(movies[index]?.provider.detailUrl).toBe(detailUrl)
    expect(movies[index]?.art?.landscape).toEqual({ url: `${detailUrl}.jpg`, referer: detailUrl })
  }
})
