// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest'
import { javCache } from '@/utils/cache/javCache'
import { JAV_SOURCE } from '../jav'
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
    avNumber: 'TST-123',
    title: '示例影片',
    date: new Date(2025, 2, 4).getTime(),
    duration: 160,
    director: [{ name: '示例导演', url: 'https://javdb.com/directors/example' }],
    studio: [{ name: '示例片商' }],
    series: [{ name: '示例系列' }],
    category: [{ name: '示例分类' }],
    actors: [
      { name: '示例演员', face: 'https://c0.jdbstatic.com/avatars/ex/example.jpg' },
      { name: '无链接演员', face: undefined },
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
    director: [
      { name: '无链接导演', url: undefined },
      { name: '示例导演', url: 'https://javdb.com/directors/example' },
      { name: '空链接导演', url: undefined },
    ],
    studio: undefined,
    series: undefined,
    category: [{ name: '示例分类', url: 'https://javdb.com/tags?example' }],
  })
})

it('重新获取缺少番号的旧缓存，并用新详情替换它', async () => {
  const cached = {
    source: JAV_SOURCE.JAVDB,
    baseUrl: 'https://javdb.com',
    detailUrl,
    searchUrl: 'https://javdb.com/search?q=TST-123',
    title: '旧标题',
    duration: 0,
  }
  vi.spyOn(javCache, 'get').mockResolvedValue({ value: cached, createdAt: 1, updatedAt: 1 })
  const save = vi.spyOn(javCache, 'set').mockResolvedValue(undefined)
  const javDB = new JavDB()
  vi.spyOn(javDB.request, 'get')
    .mockResolvedValueOnce(new Response('<div class="movie-list"><div class="item"><a href="/v/example">示例影片</a></div></div>'))
    .mockResolvedValueOnce(new Response(detailPage(simplifiedLabels)))

  const info = await javDB.getInfo('TST-123')

  expect(info).toMatchObject({ avNumber: 'TST-123', title: '示例影片', duration: 160, detailUrl })
  expect(save).toHaveBeenCalledWith('JavDB:TST-123', info)
})
