// @vitest-environment jsdom

import type { JavInfo } from '../jav'
import { afterEach, assert, expect, it, vi } from 'vitest'
import { javCache } from '@/utils/cache/javCache'
import { Jav, JAV_SOURCE } from '../jav'
import { JavBus } from '../javBus'
import { JavDB } from '../javDB'

const detailUrl = 'https://javdb.com/v/example'

function detailPage(
  labels: string[],
  values = [
    '<a href="/video_codes/TST">TST</a>-123',
    '2025-03-04',
    '160 min',
    '<a href="/directors/example">示例导演</a>',
    '<a href="/makers/example">示例片商</a>',
    '<a href="/series/example">示例系列</a>',
    '<a href="/tags?example">示例分类</a>',
    '<a href="/actors/example">示例演员</a><a>无链接演员</a>',
  ],
) {
  return `
    <div class="container">
      <strong class="current-title">示例影片</strong>
      <nav class="panel movie-panel-info">
        ${labels.map((label, index) => `
          <div class="panel-block"><strong>${label}:</strong><span class="value">${values[index]}</span></div>
        `).join('')}
      </nav>
    </div>
  `
}

const simplifiedLabels = ['番号', '日期', '时长', '导演', '片商', '系列', '类别', '演员']
const customOrigin = 'http://movies.example.test:8080'

function searchPage(href: string) {
  return `<div class="movie-list"><div class="item"><a href="${href}">示例影片</a></div></div>`
}

afterEach(() => {
  vi.restoreAllMocks()
})

it.each([
  { locale: '繁体中文', labels: ['番號', '日期', '時長', '導演', '片商', '系列', '類別', '演員'] },
  { locale: '简体中文', labels: simplifiedLabels },
  { locale: '英语', labels: ['ID', 'Released Date', 'Duration', 'Director', 'Maker', 'Series', 'Tags', 'Actor(s)'] },
])('读取$locale详情页的影片字段', async ({ labels }) => {
  const info = await new JavDB().parseInfo(detailPage(labels))

  expect(info).toMatchObject({
    uniqueIds: [{ type: 'jav', value: 'TST-123', default: true }],
    title: '示例影片',
    premiered: '2025-03-04',
    runtime: 160,
    directors: [{ name: '示例导演', url: 'https://javdb.com/directors/example' }],
    studios: [{ name: '示例片商' }],
    sets: [{ name: '示例系列' }],
    genres: [{ name: '示例分类' }],
    actors: [
      { name: '示例演员', thumb: 'https://c0.jdbstatic.com/avatars/ex/example.jpg' },
      { name: '无链接演员', thumb: undefined },
    ],
  })
})

it('按标签优先级和页面顺序读取链接，保留没有地址的名称', async () => {
  const info = await new JavDB().parseInfo(detailPage(
    ['Director', '導演', '导演', 'Maker', '片商', 'Tags', '類別'],
    [
      '<a href="/directors/english">英文导演</a>',
      '<a>无链接导演</a><a href="/directors/example">示例导演</a><a href="">空链接导演</a>',
      '<a href="/directors/simplified">简体导演</a>',
      '<a href="/makers/example">英文片商</a>',
      '暂无片商',
      '<a>英文分类</a>',
      '<a href="https://javdb.com/tags?example">示例分类</a>',
    ],
  ))

  expect(info).toMatchObject({
    directors: [
      { name: '无链接导演', url: undefined },
      { name: '示例导演', url: 'https://javdb.com/directors/example' },
      { name: '空链接导演', url: undefined },
    ],
    studios: undefined,
    sets: undefined,
    genres: [{ name: '示例分类', url: 'https://javdb.com/tags?example' }],
  })
})

it('仅有站点 ID 的缓存缺少番号，重新获取详情并替换缓存', async () => {
  const provider = {
    name: JAV_SOURCE.JAVDB,
    baseUrl: 'https://javdb.com',
    detailUrl,
    searchUrl: 'https://javdb.com/search?q=TST-123',
  }
  const cached = { provider, title: '旧标题', uniqueIds: [{ type: 'javdb', value: 'example' }] }
  vi.spyOn(javCache, 'get').mockResolvedValue({ value: cached, createdAt: 1, updatedAt: 1 })
  const save = vi.spyOn(javCache, 'set').mockResolvedValue(undefined)
  const javDB = new JavDB()
  vi.spyOn(javDB.request, 'get')
    .mockResolvedValueOnce(new Response('<div class="movie-list"><div class="item"><a href="/v/example">示例影片</a></div></div>'))
    .mockResolvedValueOnce(new Response(detailPage(simplifiedLabels)))

  const info = await javDB.getInfo('TST-123')

  expect(info).toMatchObject({
    uniqueIds: [{ type: 'jav', value: 'TST-123', default: true }],
    title: '示例影片',
    runtime: 160,
    provider,
  })
  expect(save).toHaveBeenCalledWith('JavDB:TST-123', info)
})

it('保留封面来源和剧照缩略图，缺少海报时不写空地址', async () => {
  const javDB = new JavDB()
  vi.spyOn(javDB.request, 'get')
    .mockResolvedValueOnce(new Response('<div class="movie-list"><div class="item"><a href="/v/example"></a></div></div>'))
    .mockResolvedValueOnce(new Response(`
      <img class="video-cover" src="/cover.jpg">
      <div class="preview-images">
        <a class="tile-item" href="/sample.jpg"><img src="/small.jpg"></a>
        <a class="tile-item"><img src="/preview.jpg"></a>
        <a class="tile-item" href=""></a>
      </div>
    `))

  const info = await javDB.getInfoByAvNumber('TST-123')
  expect(info?.art?.landscape).toEqual({ url: 'https://javdb.com/cover.jpg', referer: detailUrl })
  expect(info?.art?.poster).toBeUndefined()
  expect(info?.art?.fanart).toEqual([
    { url: 'https://javdb.com/sample.jpg', preview: 'https://javdb.com/small.jpg' },
    { url: 'https://javdb.com/preview.jpg' },
  ])
  expect(info).not.toHaveProperty('comments')
})

it('使用配置主站探测、搜索、获取详情和确认缺失头像', async () => {
  const javDB = new JavDB(customOrigin)
  const get = vi.spyOn(javDB.request, 'get')
    .mockResolvedValueOnce(new Response(searchPage('/v/example')))
    .mockResolvedValueOnce(new Response(searchPage(`${detailUrl}?lang=zh#info`)))
    .mockResolvedValueOnce(new Response(`${detailPage(simplifiedLabels)}<img class="video-cover" src="https://cdn.example.test/cover.jpg">`))
    .mockResolvedValueOnce(new Response('<div class="actor-section-name">示例演员</div>'))
  const signal = new AbortController().signal
  expect(await javDB.testConnection(signal)).toBe(true)

  const info = await javDB.getInfoByAvNumber('TST-123')
  const customDetailUrl = `${customOrigin}/v/example?lang=zh#info`
  expect(info).toMatchObject({
    provider: {
      baseUrl: customOrigin,
      detailUrl: customDetailUrl,
      searchUrl: `${customOrigin}/search?q=TST-123`,
    },
    actors: [{
      url: `${customOrigin}/actors/example`,
      thumb: 'https://c0.jdbstatic.com/avatars/ex/example.jpg',
    }, { name: '无链接演员' }],
    art: { landscape: { url: 'https://cdn.example.test/cover.jpg', referer: customDetailUrl } },
  })
  expect(javDB.getMovieId(customDetailUrl)).toBe('example')
  expect(javDB.getMovieId(detailUrl)).toBeUndefined()
  expect(await javDB.confirmMissingAvatar('https://c0.jdbstatic.com/avatars/ex/example.jpg', 403, signal)).toBe(true)
  expect(get.mock.calls.map(([url]) => url)).toEqual([
    customOrigin,
    `${customOrigin}/search?q=TST-123`,
    customDetailUrl,
    `${customOrigin}/actors/example`,
  ])
  for (const [, options] of get.mock.calls)
    expect(options?.redirect).toBe('follow')
})

it.each(['javascript:alert(1)', 'https://other.example.test/v/example'])('不请求非主站详情链接 %s', async (href) => {
  const javDB = new JavDB(customOrigin)
  const get = vi.spyOn(javDB.request, 'get').mockResolvedValueOnce(new Response(searchPage(href)))
  await expect(javDB.getInfoByAvNumber('TST-123')).rejects.toBeInstanceOf(Jav.PageError)
  expect(get).toHaveBeenCalledExactlyOnceWith(`${customOrigin}/search?q=TST-123`, { redirect: 'follow' })
})

it('按来源和主站隔离缓存，并保留默认主站的旧缓存', async () => {
  const code = 'TST-123'
  const defaultMovie = await new JavDB().parseInfo(detailPage(simplifiedLabels))
  assert(defaultMovie)
  const entries = new Map<string, JavInfo>([[`JavDB:${code}`, defaultMovie]])
  vi.spyOn(javCache, 'get').mockImplementation(async (key) => {
    const value = entries.get(key)
    return value ? { value, createdAt: 1, updatedAt: 1 } : null
  })
  vi.spyOn(javCache, 'set').mockImplementation(async (key, value) => {
    entries.set(key, value)
  })
  const customDB = new JavDB(customOrigin)
  const customBus = new JavBus(customOrigin)
  const otherDB = new JavDB('https://other.example.test')
  vi.spyOn(customDB.request, 'get')
    .mockResolvedValueOnce(new Response(searchPage('/v/example')))
    .mockResolvedValueOnce(new Response(detailPage(simplifiedLabels)))
  vi.spyOn(customBus.request, 'get').mockResolvedValueOnce(new Response('<div class="container"><h3>示例影片</h3></div>'))
  const dbMovie = await customDB.getInfo(code)
  const busMovie = await customBus.getInfo(code)

  expect(dbMovie?.provider.detailUrl).toBe(`${customOrigin}/v/example`)
  expect(busMovie?.provider.detailUrl).toBe(`${customOrigin}/TST-123`)
  expect(await new JavDB(customOrigin).getInfoByCache(code)).toEqual(dbMovie)
  expect(await new JavBus(customOrigin).getInfoByCache(code)).toEqual(busMovie)
  expect(await otherDB.getInfoByCache(code)).toBeUndefined()
  expect(await new JavDB().getInfoByCache(code)).toEqual(defaultMovie)
})

it('无效日期、空番号和未知时长不产生虚构元数据', async () => {
  const info = await new JavDB().parseInfo(detailPage(['番号', '日期', '时长'], ['', '2025-02-29', '未知']))
  expect(info?.title).toBe('示例影片')
  expect(info?.uniqueIds).toBeUndefined()
  expect(info?.premiered).toBeUndefined()
  expect(info?.runtime).toBeUndefined()
})

it.each(['2025-3-4', '2025/03/04', '2025年03月04日', '20250304'])('将发行日期 %s 规范为年月日', async (date) => {
  const info = await new JavDB().parseInfo(detailPage(['日期'], [date]))
  expect(info?.premiered).toBe('2025-03-04')
})
