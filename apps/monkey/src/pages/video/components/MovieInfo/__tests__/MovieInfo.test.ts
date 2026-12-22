// @vitest-environment jsdom

import type { Actor, ImageInfo, MovieSourceResult } from '@115master/movie-source'
import type { DialogConfirmOptions } from '@115master/ui'
import { DEFAULT_JAV_ORIGINS, parseJavBusHtml, parseNfo, parseStashDBMovie } from '@115master/movie-source'
import { ModalHost } from '@115master/ui'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, effectScope, h, nextTick, shallowRef } from 'vue'
import { getDriveNfoDetails, resetHostResilienceState } from '@/adapters/movieSource'
import { createJavSources, useDataMovieInfo } from '@/pages/video/data/useDataMovieInfo'
import { DEFAULT_STASHDB_CONFIG } from '@/preferences/stashDB'
import { readThePornDB, saveThePornDB } from '@/preferences/thePornDB'
import { userSettings } from '@/utils/userSettings'
import MovieInfo from '../index'

const mocks = vi.hoisted(() => ({
  seek: vi.fn(),
  alert: vi.fn(),
  cloudDownload: vi.fn(),
  confirm: vi.fn(),
  get: vi.fn(),
  getComments: vi.fn(),
  hash: vi.fn(),
  stash: vi.fn(),
  client: vi.fn(),
  thePornDB: vi.fn(),
  thePornDBClient: vi.fn(),
}))

vi.mock('@/adapters/movieSource/oshash', () => ({ calculateDriveOshash: mocks.hash }))
vi.mock('@/adapters/movieSource/clients', async (original) => {
  const actual = await original<typeof import('@/adapters/movieSource/clients')>()
  return {
    ...actual,
    createHostStashDBClient: mocks.client,
    createHostThePornDBClient: mocks.thePornDBClient,
  }
})

const config = { endpoint: 'https://stash.example.test/graphql', apiKey: 'example-key' }
const thePornDBConfig = { apiKey: 'example-theporndb-key' }
const thePornDBMovie: MovieSourceResult = {
  movie: { title: '灯塔故事' },
  provider: {
    id: 'ThePornDB',
    name: 'ThePornDB',
    baseUrl: 'https://catalog.example.test',
    detailUrl: 'https://catalog.example.test/scenes/lighthouse',
  },
  sources: ['ThePornDB'],
}

vi.mock('@/app/modal', () => ({
  useAppModal: () => ({ confirm: mocks.confirm }),
}))

vi.mock('@/app/modalContext', () => ({
  useAppModal: () => ({ confirm: mocks.confirm }),
}))

vi.mock('@/hooks/useDriveAction/useCloudDownloadAction', () => ({
  useCloudDownloadAction: () => ({ cloudDownload: mocks.cloudDownload }),
}))

vi.mock('@/utils/request/gmRequest', () => ({
  GMRequest: class {
    request(url: string, options?: unknown) {
      return url.startsWith('https://jdforrepam.com/')
        ? mocks.getComments(url, options)
        : mocks.get(url, options)
    }

    get(url: string, options?: unknown) {
      return this.request(url, options)
    }
  },
  GMRequestInstance: { get: mocks.get, request: mocks.get },
}))

vi.mock('@/utils/cache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/cache')>()
  return {
    ...actual,
    dataCache: {
      get: async () => undefined,
      getEntry: async () => undefined,
      set: async () => {},
      remove: async () => {},
      clearNamespace: async () => {},
      clear: async () => {},
      getStats: async () => ({ itemCount: 0, estimatedSize: 0 }),
      cachedFetch: async (_ns: string, _key: string, fetcher: () => Promise<unknown>) => fetcher(),
    },
    imageCache: { ...actual.imageCache, get: async () => undefined, set: async () => {}, remove: async () => {} },
  }
})

const apps: ReturnType<typeof createApp>[] = []

function createJavFixture() {
  return { sources: createJavSources('TST-001') }
}

function mount(actors?: Actor[], javBusInfo?: MovieSourceResult, fanart?: ImageInfo[]) {
  const root = document.createElement('div')
  const app = createApp({
    setup() {
      const movieInfo = createJavFixture()
      const [primarySource, secondarySource] = movieInfo.sources
      if (actors) {
        primarySource.info.state.value = {
          movie: {
            actors,
            title: '示例影片',
            art: { fanart },
          },
          provider: {
            id: 'JavDB',
            name: 'JavDB',
            baseUrl: 'https://javdb.com',
            detailUrl: 'https://javdb.com/v/example',
            searchUrl: '',
          },
          sources: ['JavDB'],
        }
      }
      else {
        primarySource.info.error.value = new Error('影片信息服务不可用')
      }
      if (secondarySource)
        secondarySource.info.state.value = javBusInfo ?? primarySource.info.state.value
      return () => h(ModalHost, () => h(MovieInfo, { movieInfo, commentPlayback: { duration: 3600, seek: mocks.seek } }))
    },
  })
  app.mount(root)
  apps.push(app)
  return root
}

beforeEach(() => {
  mocks.client.mockReturnValue({ findMovieByOshash: mocks.stash })
  mocks.thePornDBClient.mockReturnValue({ findMovieByOshash: mocks.thePornDB })
  vi.stubGlobal('alert', mocks.alert)
  mocks.cloudDownload.mockResolvedValue(false)
  mocks.confirm.mockResolvedValue(false)
  mocks.getComments.mockImplementation(async () => Response.json({ success: 1, data: { reviews: [] } }))
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  mocks.seek.mockReset()
  mocks.alert.mockReset()
  mocks.cloudDownload.mockReset()
  mocks.confirm.mockReset()
  mocks.get.mockReset()
  mocks.getComments.mockReset()
  mocks.hash.mockReset()
  mocks.stash.mockReset()
  mocks.client.mockReset()
  mocks.thePornDB.mockReset()
  mocks.thePornDBClient.mockReset()
  userSettings.saveStashDB(config, DEFAULT_STASHDB_CONFIG)
  saveThePornDB(readThePornDB()!, { apiKey: '' })
  resetHostResilienceState()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it.each([404, 410])('头像返回 HTTP %i 时显示灰色占位头像', async (status) => {
  mocks.get.mockResolvedValue(new Response(null, { status }))
  const root = mount([
    { name: '示例演员', thumb: 'https://c0.jdbstatic.com/avatars/ex/example.jpg' },
    { name: '无头像演员' },
  ])

  await vi.waitFor(() => {
    const placeholder = root.querySelector('img[alt="无头像演员"]')?.getAttribute('src')
    expect(placeholder).toMatch(/^data:image\/svg\+xml/)
    expect(root.querySelector('img[alt="示例演员"]')?.getAttribute('src')).toBe(placeholder)
  })
  expect(mocks.get).toHaveBeenCalledTimes(1)
})

it('头像服务暂时不可用时显示加载失败', async () => {
  mocks.get.mockResolvedValue(new Response(null, { status: 503 }))
  const root = mount([{ name: '示例演员', thumb: 'https://c0.jdbstatic.com/avatars/ex/example.jpg' }])

  await vi.waitFor(() => expect(root.textContent).toContain('图片加载失败'))
})

it('根据演员资料页区分 JavDB 头像返回 403 时的头像缺失与加载失败', async () => {
  mocks.get.mockImplementation(async (url: string) => {
    if (url === 'https://javdb.com/actors/WithPhoto')
      return new Response('<div class="actor-avatar"><span class="avatar"></span></div><span class="actor-section-name"></span>')
    if (url === 'https://javdb.com/actors/NoPhoto')
      return new Response('<span class="actor-section-name"></span>')
    return new Response(null, { status: 403 })
  })
  const root = mount([
    { name: '头像缺失', thumb: 'https://c0.jdbstatic.com/avatars/no/NoPhoto.jpg' },
    { name: '无法访问的头像', thumb: 'https://c0.jdbstatic.com/avatars/wi/WithPhoto.jpg' },
  ])

  await vi.waitFor(() => {
    expect(root.querySelector('img[alt="头像缺失"]')?.getAttribute('src')).toMatch(/^data:image\/svg\+xml/)
    expect(root.querySelector('[aria-label="无法访问的头像加载失败"]')).not.toBeNull()
  })
})

it('切换到 JavBus 后显示真实头像，并为站点占位图和 404 使用灰色头像', async () => {
  const javBusInfo = parseJavBusHtml(`
    <div class="container"><div class="movie"><div class="info">
      <p class="header">演員</p></div>
      <ul>
        <li><a href="/star/example"><img title="有头像" src="/pics/actress/example.jpg"></a></li>
        <li><a href="/star/missing"><img title="地址已失效" src="/pics/actress/missing.jpg"></a></li>
        <li><a href="/star/empty"><img title="无头像"></a></li>
        <li><a href="/star/placeholder"><img title="站点占位" src="/pics/actress/nowprinting.gif?v=1"></a></li>
      </ul>
    </div></div>
  `, { baseUrl: DEFAULT_JAV_ORIGINS.JavBus })
  expect(javBusInfo).toBeDefined()
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL = () => 'blob:javbus-avatar'
    static override revokeObjectURL = () => {}
  })
  mocks.get
    .mockResolvedValueOnce(new Response('photo', { headers: { 'Content-Type': 'image/jpeg' } }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
  const root = mount([], javBusInfo)
  const tab = [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(button => button.textContent?.trim() === 'JavBus')
  expect(tab).toBeDefined()
  tab?.click()
  await nextTick()
  expect(tab?.getAttribute('aria-selected')).toBe('true')

  const avatarSrc = (name: string) => root.querySelector(`img[alt="${name}"]`)?.getAttribute('src')
  await vi.waitFor(() => {
    expect(avatarSrc('有头像')).toBe('blob:javbus-avatar')
    expect(avatarSrc('无头像')).toMatch(/^data:image\/svg\+xml/)
    expect(avatarSrc('站点占位')).toBe(avatarSrc('无头像'))
    expect(avatarSrc('地址已失效')).toBe(avatarSrc('无头像'))
    expect(root.querySelector('[aria-label="影片评论"]')).toBeNull()
  })
  expect(mocks.get).toHaveBeenCalledTimes(2)
  expect(mocks.get).toHaveBeenCalledWith('https://www.javbus.com/pics/actress/example.jpg', expect.objectContaining({
    headers: { Referer: 'https://www.javbus.com/' },
  }))
})

it('影片信息加载失败时通过应用 Dialog 显示错误详情', async () => {
  const root = mount()
  const detail = [...root.querySelectorAll<HTMLButtonElement>('button')]
    .find(button => button.textContent?.includes('查看'))

  expect(detail).toBeDefined()
  detail?.click()
  await nextTick()

  expect(mocks.alert).not.toHaveBeenCalled()
  expect(mocks.confirm).toHaveBeenCalledOnce()
  const options = mocks.confirm.mock.calls[0]![0] as DialogConfirmOptions
  expect(options).toEqual(expect.objectContaining({
    title: '影片信息错误',
    cancelText: '关闭',
    confirmOnEnter: false,
  }))
})

it('在预览图下方自动加载评论，滚动翻页失败后重试同一页并去重', async () => {
  const visibility = new Map<Element, (isIntersecting: boolean) => void>()
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private readonly callback: (entries: Pick<IntersectionObserverEntry, 'target' | 'isIntersecting'>[]) => void) {}

    observe(target: Element) {
      visibility.set(target, isIntersecting => this.callback([{ target, isIntersecting }]))
    }

    unobserve(target: Element) {
      visibility.delete(target)
    }

    disconnect() {}
  })

  const review = {
    id: 1,
    username: '示例用户',
    content: '评论正文',
    score: 4,
    created_at: '2026-01-02 12:30:00',
    likes_count: 2,
  }
  const firstPage = Array.from({ length: 20 }, (_, index) => ({ ...review, id: index + 1 }))
  const secondPage = [review, ...Array.from({ length: 19 }, (_, index) => ({ ...review, id: index + 21 }))]
  const lastPage = [{ ...review, id: 40, content: '完整正文 <strong>示例</strong>\n第二行' }]
  mocks.getComments
    .mockResolvedValueOnce(Response.json({ success: 1, data: { reviews: firstPage } }))
    .mockResolvedValueOnce(Response.json({ success: 0, data: { reviews: [] } }))
    .mockResolvedValueOnce(Response.json({ success: 1, data: { reviews: secondPage } }))
    .mockResolvedValueOnce(Response.json({ success: 1, data: { reviews: lastPage } }))
  const previewUrl = 'https://example.com/preview.jpg'
  const root = mount([], undefined, [{ url: previewUrl }])
  const previewLink = root.querySelector(`a[href="${previewUrl}"]`)
  const comments = root.querySelector('section[aria-label="影片评论"]')
  const button = () => comments?.querySelector('button')

  expect(comments).not.toBeNull()
  expect(previewLink?.parentElement?.nextElementSibling).toBe(comments)
  const waitForNextPage = () => vi.waitFor(() => {
    const entry = [...visibility.entries()].find(([target]) => target.parentElement === comments)
    if (!entry)
      throw new Error('评论底部尚未开始观察')
    return entry
  })
  const nextPage = await waitForNextPage()
  expect(button()).toBeNull()
  expect(mocks.getComments).toHaveBeenCalledTimes(1)
  expect(comments?.querySelectorAll('li')).toHaveLength(20)
  const firstComment = comments?.querySelector('li')
  expect(firstComment?.textContent).toContain('示例用户')
  expect(firstComment?.querySelector('time')?.textContent).toBe('2026-01-02')
  expect(firstComment?.querySelector('[role="img"][aria-label="点赞 2"]')?.textContent).toBe('2')
  expect(firstComment?.textContent).not.toMatch(/·|4\/5|赞/)
  const stars = firstComment?.querySelector('[role="img"][aria-label="评分 4 星，满分 5 星"]')?.children
  expect(stars).toHaveLength(5)
  expect(stars?.item(3)?.getAttribute('aria-current')).toBe('true')

  const [target, setVisible] = nextPage
  setVisible(false)
  await nextTick()
  expect(mocks.getComments).toHaveBeenCalledTimes(1)

  setVisible(true)
  setVisible(true)
  await vi.waitFor(() => expect(comments?.querySelector('[role="alert"]')?.textContent).toBe('评论加载失败'))
  expect(visibility.has(target)).toBe(false)
  expect(mocks.getComments).toHaveBeenCalledTimes(2)
  expect(comments?.querySelectorAll('li')).toHaveLength(20)
  expect(button()?.textContent).toBe('重试')

  button()?.click()
  const [followingTarget, showFollowingPage] = await waitForNextPage()
  expect(followingTarget).not.toBe(target)
  expect(comments?.querySelectorAll('li')).toHaveLength(39)
  expect(mocks.getComments).toHaveBeenCalledTimes(3)
  showFollowingPage(true)
  await vi.waitFor(() => expect(comments?.querySelector('[role="status"]')?.textContent).toBe('评论已加载完毕'))
  expect(comments?.querySelectorAll('li')).toHaveLength(40)
  expect(comments?.textContent).toContain(lastPage[0]?.content)
  expect(comments?.querySelector('strong')).toBeNull()
  expect(mocks.getComments.mock.calls.map(([url, options]) => [url, options.params.page])).toEqual([
    ['https://jdforrepam.com/api/v1/movies/example/reviews', 1],
    ['https://jdforrepam.com/api/v1/movies/example/reviews', 2],
    ['https://jdforrepam.com/api/v1/movies/example/reviews', 2],
    ['https://jdforrepam.com/api/v1/movies/example/reviews', 3],
  ])
})

it('高亮评论里的链接，保留正文、标点和换行', async () => {
  const ed2k = 'ed2k://|file|example file.zip|12|0123456789abcdef0123456789abcdef|/'
  const magnet = 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=示例文件'
  const https = 'https://example.com/wiki/Example_(film)'
  const http = 'http://[2001:db8::1]/file'
  const ftp = 'ftp://example.com/file'
  const hexHash = '1234567890abcdef1234567890abcdef12345678'
  const base32Hash = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  const content = `示例（${ed2k}）\n${magnet}，参考 (${https}).\n[${http}]、${ftp}。<b>测试</b> javascript:alert(1) magnet:?dn=missing-hash magnet:?xt=urn:btih:ABCDEF012345\n哈希：${hexHash}、${base32Hash}，无效：_${hexHash} ${base32Hash}0`
  mocks.getComments.mockResolvedValueOnce(Response.json({
    success: 1,
    data: { reviews: [{ id: 1, username: '示例用户', content, score: 0, created_at: '', likes_count: 0 }] },
  }))

  const root = mount([])
  const comments = root.querySelector('section[aria-label="影片评论"]')
  await vi.waitFor(() => {
    const links = [...(comments?.querySelectorAll('a.link') ?? [])]
    expect(links.map(link => link.getAttribute('href'))).toEqual([
      ed2k,
      magnet,
      https,
      http,
      ftp,
      `magnet:?xt=urn:btih:${hexHash}`,
      `magnet:?xt=urn:btih:${base32Hash}`,
    ])
    expect(links.map(link => link.textContent)).toEqual([ed2k, magnet, https, http, ftp, hexHash, base32Hash])
  })
  expect(comments?.querySelector('li p')?.textContent).toBe(content)
  expect(comments?.querySelector('li b')).toBeNull()

  const downloadUrls = [ed2k, magnet, `magnet:?xt=urn:btih:${hexHash}`, `magnet:?xt=urn:btih:${base32Hash}`]
  for (const url of downloadUrls) {
    const link = [...(comments?.querySelectorAll('a.link') ?? [])].find(link => link.getAttribute('href') === url)
    expect(link?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))).toBe(false)
    await nextTick()
  }
  expect(mocks.cloudDownload.mock.calls).toEqual(downloadUrls.map(url => [undefined, undefined, url]))
})

it('评论里的时间可分别跳转，保留原文、番号和网址，跳过超出片长的时间', async () => {
  const url = 'https://example.com/watch?t=1:23'
  const content = `看 ０：０３～1分2秒，参考 ABC-123 和 ${url}。\n再看 2:03.5，片外 60:00、1:02:03。`
  mocks.getComments.mockResolvedValueOnce(Response.json({
    success: 1,
    data: { reviews: [{ id: 1, username: '示例用户', content, score: 0, created_at: '', likes_count: 0 }] },
  }))
  const root = mount([])
  const body = await vi.waitFor(() => {
    const body = root.querySelector('section[aria-label="影片评论"] li p')
    expect(body?.textContent).toBe(content)
    return body!
  })
  expect([...body.querySelectorAll('a')].map(link => link.textContent)).toEqual(['ABC-123', url])
  const buttons = [...body.querySelectorAll('button')]
  expect(buttons.map(button => button.textContent)).toEqual(['０：０３', '1分2秒', '2:03.5'])
  buttons.forEach(button => button.click())
  expect(mocks.seek.mock.calls).toEqual([[3], [62], [123.5]])
})

it('将评论里的多个番号链接到当前来源，保留已有网址', async () => {
  const url = 'https://example.com/movies/ABC-999'
  const content = `参考 ipx-123、FC2-PPV-123456。\n另见 ${url}。`
  mocks.getComments.mockResolvedValueOnce(Response.json({
    success: 1,
    data: { reviews: [{ id: 1, username: '示例用户', content, score: 0, created_at: '', likes_count: 0 }] },
  }))

  const root = mount([])
  const comments = root.querySelector('section[aria-label="影片评论"]')
  await vi.waitFor(() => {
    const links = [...(comments?.querySelectorAll('a.link') ?? [])]
    expect(links.map(link => [link.textContent, link.getAttribute('href'), link.getAttribute('target')])).toEqual([
      ['ipx-123', 'https://javdb.com/search?q=IPX-123', '_blank'],
      ['FC2-PPV-123456', 'https://javdb.com/search?q=FC2-PPV-123456', '_blank'],
      [url, url, '_blank'],
    ])
  })
  expect(comments?.querySelector('li p')?.textContent).toBe(content)
})

const magnetWithParameters = 'magnet:?dn=Example%20file&xt=urn:btih:ABCDEFGHIJKLMNOPQRSTUVWXYZ234567&tr=udp%3A%2F%2Ftracker.example%3A6969%2Fannounce&tr=https://tracker.example/announce&x.pe=127.0.0.1:6881'
const hybridMagnet = `magnet:?xt=urn:btmh:1220${'ab'.repeat(32)}&xt=urn:btih:${'01'.repeat(20)}`

it.each([
  {
    name: '哈希直接紧接正文',
    magnet: 'magnet:?xt=urn:btih:D495E7EBE0725643AB7E87653D0702A0F5FF0233',
    content: 'magnet:?xt=urn:btih:D495E7EBE0725643AB7E87653D0702A0F5FF0233加速加速',
  },
  {
    name: '哈希与正文之间有英文句点',
    magnet: 'magnet:?xt=urn:btih:E635FF366FF2042D8898F33E25DD3CA8DA9A8F92',
    content: '- magnet:?xt=urn:btih:E635FF366FF2042D8898F33E25DD3CA8DA9A8F92.无码\n-',
  },
  {
    name: '保留名称、多个 tracker 和 peer 参数',
    magnet: magnetWithParameters,
    content: `${magnetWithParameters}补充说明`,
  },
  {
    name: '保留编码名称并排除后面的正文',
    magnet: 'magnet:?xt=urn:btih:ABCDEFGHIJKLMNOPQRSTUVWXYZ234567&dn=%E7%A4%BA%E4%BE%8B',
    content: 'magnet:?xt=urn:btih:ABCDEFGHIJKLMNOPQRSTUVWXYZ234567&dn=%E7%A4%BA%E4%BE%8B补充说明',
  },
  {
    name: '保留 v2 和 v1 哈希并排除无效 tracker',
    magnet: hybridMagnet,
    content: `${hybridMagnet}&tr=补充说明`,
  },
])('磁力识别和离线下载预填：$name', async ({ magnet, content }) => {
  mocks.getComments.mockResolvedValueOnce(Response.json({
    success: 1,
    data: { reviews: [{ id: 1, username: '示例用户', content, score: 0, created_at: '', likes_count: 0 }] },
  }))

  const root = mount([])
  const comment = root.querySelector('section[aria-label="影片评论"]')
  const link = () => comment?.querySelector('li a.link')
  await vi.waitFor(() => expect(link()?.getAttribute('href')).toBe(magnet))
  expect(link()?.textContent).toBe(magnet)
  expect(comment?.querySelector('li p')?.textContent).toBe(content)

  link()?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  expect(mocks.cloudDownload).toHaveBeenCalledExactlyOnceWith(undefined, undefined, magnet)
})

it('支持垂直来源标签页的 ARIA 属性与方向键导航', async () => {
  const root = mount([])
  document.body.append(root)
  const nav = root.querySelector('nav[aria-label="影片信息来源"]')
  const tablist = nav?.querySelector('[role="tablist"][aria-orientation="vertical"]')
  const tabs = [...(tablist?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [])]

  expect(nav).not.toBeNull()
  expect(tablist).not.toBeNull()
  expect(tabs.length).toBeGreaterThanOrEqual(2)
  expect(tabs[0]?.getAttribute('aria-selected')).toBe('true')
  expect(tabs[0]?.getAttribute('tabindex')).toBe('0')
  expect(tabs[1]?.getAttribute('aria-selected')).toBe('false')
  expect(tabs[1]?.getAttribute('tabindex')).toBe('-1')

  tabs[0]?.focus()
  tabs[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
  await nextTick()
  expect(tabs[1]?.getAttribute('aria-selected')).toBe('true')
  expect(tabs[1]?.getAttribute('tabindex')).toBe('0')
  expect(document.activeElement).toBe(tabs[1])

  tabs[1]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }))
  await nextTick()
  expect(tabs[0]?.getAttribute('aria-selected')).toBe('true')
  expect(document.activeElement).toBe(tabs[0])

  tabs[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }))
  await nextTick()
  const last = tabs[tabs.length - 1]
  expect(last?.getAttribute('aria-selected')).toBe('true')
  expect(document.activeElement).toBe(last)

  last?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
  await nextTick()
  expect(tabs[tabs.length - 2]?.getAttribute('aria-selected')).toBe('true')
  expect(document.activeElement).toBe(tabs[tabs.length - 2])

  root.remove()
})

it('默认显示 NFO，更新详情时保留用户选择的在线来源', async () => {
  const root = document.createElement('div')
  const nfo = shallowRef(getDriveNfoDetails({ title: '河岸', plot: '雨停了。' }, []))
  const app = createApp({
    setup() {
      const movieInfo = createJavFixture()
      movieInfo.sources[0].info.error.value = new Error('在线来源不可用')
      return () => h(ModalHost, () => h(MovieInfo, { movieInfo, nfo: nfo.value }))
    },
  })
  app.mount(root)
  apps.push(app)
  const tabs = () => [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
  expect(tabs().map(tab => tab.textContent)).toEqual(['NFO', 'JavDB', 'JavBus'])
  expect(root.textContent).toContain('雨停了。')
  tabs()[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
  await nextTick()
  expect(root.textContent).toContain('影片信息错误')
  nfo.value = getDriveNfoDetails({ title: '河岸', plot: '雨停了。', year: '2025' }, [])
  await nextTick()
  expect(tabs()[1]?.getAttribute('aria-selected')).toBe('true')
  tabs()[0]!.click()
  await nextTick()
  expect(root.textContent).toContain('2025')
})

it('本地 NFO 和在线来源都将剧情放在片名下方、演员和详情之前', async () => {
  const root = document.createElement('div')
  const filmId = '11111111-1111-4111-8111-111111111111'
  const movie = {
    originalTitle: '河岸',
    outline: '雨停了。',
    uniqueIds: [{ type: 'catalog', value: filmId }],
    tags: [{ name: '渡口' }],
    ratings: [{ name: '示例', value: 8, max: 10 }],
    actors: [{ name: '示例演员', role: '旅人' }],
    runtime: 108,
    genres: [{ name: '悬疑' }],
    directors: [{ name: '示例导演' }],
  }
  const app = createApp({
    setup() {
      const movieInfo = createJavFixture()
      movieInfo.sources[0].info.state.value = {
        movie,
        provider: { id: 'JavDB', name: 'JavDB', baseUrl: 'https://example.test', detailUrl: 'https://example.test/film', searchUrl: '' },
        sources: ['JavDB'],
      }
      const nfo = getDriveNfoDetails(movie, [])
      return () => h(ModalHost, () => h(MovieInfo, { movieInfo, nfo }))
    },
  })
  app.mount(root)
  apps.push(app)
  function checkLayout() {
    expect(root.querySelector('h3')?.textContent).toBe('河岸')
    expect(root.querySelector('h3 + p')?.textContent).toBe('雨停了。')
    expect(root.textContent?.match(/雨停了。/g)).toHaveLength(1)
    expect(root.querySelector('.avatar img')?.getAttribute('alt')).toBe('示例演员')
    expect(root.querySelector('.badge')?.textContent).toBe('悬疑')
    expect(root.textContent).toContain('1小时 48分钟')
    expect(root.textContent).toContain('标签渡口')
    expect(root.textContent).toContain('评分示例 8 / 10')
    expect(root.textContent).not.toContain(filmId)
    expect(root.textContent).not.toContain('编号')
    expect(root.textContent).not.toContain('番号')
    expect(root.querySelector('button[aria-label="复制"]')).toBeNull()
  }
  checkLayout()
  expect(root.textContent).toContain('示例演员（旅人）')
  expect([...root.querySelectorAll('span.badge')].map(badge => badge.textContent)).toContain('渡口')
  expect(root.querySelector('a')).toBeNull()
  root.querySelector<HTMLButtonElement>('[data-app-movie-info-source="JavDB"]')!.click()
  await nextTick()
  checkLayout()
  const titleLink = root.querySelector<HTMLAnchorElement>('h3 a')
  expect(titleLink?.href).toBe('https://example.test/film')
  expect(titleLink?.target).toBe('_blank')
  expect(titleLink?.rel).toBe('noopener noreferrer')
})

it('显示本地 NFO 的片商编号、制作日期和标签说明，不启用外部标签链接', () => {
  const copy = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText: copy } })
  const { movie } = parseNfo(`<movie>
    <code> STUDIO-001 </code><premiered>2025-03-08</premiered><productiondate>2024</productiondate>
    <uniqueid type="jav">TST-002</uniqueid>
    <actor><name>演员甲</name><gender>female</gender><thumb>https://example.test/actor.jpg</thumb></actor>
    <tag><name>渡口</name><description>旅人上岸的地方。</description><url>https://example.test/tag</url></tag>
  </movie>`)
  const root = document.createElement('div')
  const nfo = getDriveNfoDetails(movie!, [])
  const app = createApp({ render: () => h(ModalHost, () => h(MovieInfo, { movieInfo: { sources: [] }, nfo })) })
  app.mount(root)
  apps.push(app)

  expect(root.textContent).toContain('片商编号STUDIO-001')
  expect(root.textContent).not.toContain('TST-002')
  expect(root.textContent).not.toContain('番号')
  expect(root.textContent).toContain('发行日期2025-03-08')
  expect(root.textContent).toContain('制作日期2024')
  expect(root.querySelector('.avatar')?.textContent).toBe('♀')
  expect(root.querySelector('.avatar img')?.getAttribute('src')).toMatch(/^data:image\/svg\+xml/)
  expect(root.querySelector('span.badge[title="旅人上岸的地方。"]')?.textContent).toBe('渡口')
  expect(root.querySelector('a')).toBeNull()
  const copyButtons = root.querySelectorAll<HTMLButtonElement>('button[aria-label="复制"]')
  expect(copyButtons).toHaveLength(1)
  copyButtons[0]!.click()
  expect(copy).toHaveBeenCalledExactlyOnceWith('STUDIO-001')
  expect(mocks.get).not.toHaveBeenCalled()
})

it('缺少片商编号时显示番号并链接到在线详情', async () => {
  const copy = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText: copy } })
  const detailUrl = 'https://example.test/film'
  const root = mount([], {
    movie: {
      title: '示例影片',
      uniqueIds: [{ type: 'jav', value: 'TST-001' }, { type: 'catalog', value: 'catalog-001' }],
    },
    provider: { id: 'JavBus', name: 'JavBus', baseUrl: 'https://example.test', detailUrl, searchUrl: '' },
    sources: ['JavBus'],
  })
  root.querySelector<HTMLButtonElement>('[data-app-movie-info-source="JavBus"]')!.click()
  await nextTick()

  expect(root.textContent).toContain('番号TST-001')
  expect(root.textContent).not.toContain('编号')
  expect(root.textContent).not.toContain('catalog-001')
  const detailLink = root.querySelector(`a[href="${detailUrl}"]`)
  expect(detailLink?.textContent).toBe('TST-001')
  expect(detailLink?.getAttribute('target')).toBe('_blank')
  expect(detailLink?.getAttribute('rel')).toBe('noopener noreferrer')
  const copyButtons = root.querySelectorAll<HTMLButtonElement>('button[aria-label="复制"]')
  expect(copyButtons).toHaveLength(1)
  copyButtons[0]!.click()
  expect(copy).toHaveBeenCalledExactlyOnceWith('TST-001')
})

it('有编号时资料库移到首位不会自动外发，手选后重排不切换或重复请求', async () => {
  const root = document.createElement('div')
  const [db, bus] = createJavFixture().sources
  const load = vi.fn()
  const stash = { ...db, label: 'StashDB' as const, lazy: true, info: { ...db.info, load } }
  const sources = shallowRef([stash, bus, db])
  const app = createApp({ render: () => h(ModalHost, () => h(MovieInfo, { movieInfo: { sources: sources.value }, visible: true })) })
  app.mount(root)
  apps.push(app)
  const active = () => root.querySelector('[aria-selected="true"]')?.textContent
  expect(active()).toBe('JavBus')
  expect(load).not.toHaveBeenCalled()
  root.querySelector<HTMLButtonElement>('[data-app-movie-info-source="StashDB"]')!.click()
  await nextTick()
  expect(load).toHaveBeenCalledOnce()
  sources.value = [db, bus, stash]
  await nextTick()
  expect(active()).toBe('StashDB')
  expect(load).toHaveBeenCalledOnce()
})

it('无番号也能按指纹查 StashDB，用 NFO 展示查询结果并在切换来源时复用', async () => {
  userSettings.saveStashDB(DEFAULT_STASHDB_CONFIG, config)
  const copy = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText: copy } })
  const root = document.createElement('div')
  const visible = shallowRef(false)
  const loading = shallowRef(true)
  const nfo = shallowRef<ReturnType<typeof getDriveNfoDetails>>()
  const file = { pickCode: 'example', size: 200000 }
  const baseUrl = 'https://stash.example.test'
  const sceneId = '11111111-1111-4111-8111-111111111111'
  const tagId = '55555555-5555-4555-8555-555555555555'
  const hash = '0000000000001234'
  const originalUrls = ['https://film.example.test/film', 'https://film.example.test/collection']
  let finishHash!: (hash: string) => void
  mocks.hash.mockReturnValue(new Promise<string>((resolve) => {
    finishHash = resolve
  }))
  mocks.stash.mockResolvedValue(parseStashDBMovie([[{
    id: sceneId,
    deleted: false,
    fingerprints: [{ hash, algorithm: 'OSHASH' }],
    code: ' TST-001 ',
    title: '远航',
    details: '小船驶向远方。',
    release_date: '2025-03-08',
    production_date: '2024-02',
    performers: [
      { performer: { name: '演员甲', gender: 'FEMALE' } },
      { performer: { name: '演员乙', gender: 'MALE' } },
      { performer: { name: '演员丙', gender: 'NON_BINARY' } },
    ],
    tags: [{ id: tagId, name: '海上', description: '故事发生在海上。' }, { name: '航海', description: '乘船旅行。' }],
    urls: originalUrls.map(url => ({ url, site: { name: '虚构影业' } })),
  }]], hash, baseUrl))
  let prepareOshash!: ReturnType<typeof useDataMovieInfo>['prepareOshash']
  const app = createApp({
    setup() {
      const movieInfo = useDataMovieInfo(() => file)
      prepareOshash = movieInfo.prepareOshash
      return () => h(ModalHost, () => h(MovieInfo, { movieInfo, visible: visible.value, nfo: nfo.value, nfoLoading: loading.value }))
    },
  })
  app.mount(root)
  apps.push(app)
  visible.value = true
  await nextTick()
  expect(mocks.hash).not.toHaveBeenCalled()
  nfo.value = getDriveNfoDetails({ title: '本地影片' }, [])
  loading.value = false
  await nextTick()
  const tabs = [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
  expect(tabs.map(tab => tab.textContent)).toEqual(['NFO', 'StashDB'])
  expect(root.textContent).toContain('本地影片')
  expect(root.textContent).not.toContain('标签')
  expect(root.textContent).toContain('日期-')
  for (const label of ['片商编号', '发行日期', '制作日期', '原始链接'])
    expect(root.textContent).not.toContain(label)
  expect(root.querySelector('h3 + p')).toBeNull()
  expect(mocks.hash).not.toHaveBeenCalled()

  const preparation = prepareOshash(Promise.resolve(), () => true)
  await vi.waitFor(() => expect(mocks.hash).toHaveBeenCalledOnce())
  tabs[1]!.click()
  await nextTick()
  expect(mocks.hash).toHaveBeenCalledOnce()
  expect(mocks.stash).not.toHaveBeenCalled()
  finishHash(hash)
  await preparation
  await vi.waitFor(() => expect(root.querySelector('h3 + p')?.textContent).toBe('小船驶向远方。'))
  expect(root.textContent).toContain('标签海上')
  const tagLink = root.querySelector<HTMLAnchorElement>('a.badge')
  expect(tagLink?.textContent).toBe('海上')
  expect(tagLink?.href).toBe(`${baseUrl}/tags/${tagId}`)
  expect(tagLink?.target).toBe('_blank')
  expect(tagLink?.title).toBe('故事发生在海上。')
  expect(root.querySelector('span.badge[title="乘船旅行。"]')?.textContent).toBe('航海')
  const detailLink = root.querySelector(`a[href="${baseUrl}/scenes/${sceneId}"]`)
  expect(detailLink?.textContent).toBe('TST-001')
  expect(detailLink?.getAttribute('target')).toBe('_blank')
  expect(detailLink?.getAttribute('rel')).toBe('noopener noreferrer')
  expect(root.textContent).toContain('片商编号TST-001')
  expect(root.textContent).not.toContain('番号')
  expect(root.textContent).not.toContain(sceneId)
  expect(root.textContent).toContain('发行日期2025-03-08')
  expect(root.textContent).toContain('制作日期2024-02')
  expect([...root.querySelectorAll('.avatar')].map(avatar => avatar.textContent)).toEqual(['♀', '♂', ''])
  expect(root.textContent).toContain('原始链接')
  const originalLinks = [...root.querySelectorAll<HTMLAnchorElement>('a[href^="https://film.example.test/"]')]
  expect(originalLinks.map(link => [link.textContent, link.href, link.title, link.target, link.rel])).toEqual(
    originalUrls.map(url => ['虚构影业', url, url, '_blank', 'noopener noreferrer']),
  )
  expect(mocks.get).not.toHaveBeenCalled()
  const copyButtons = root.querySelectorAll<HTMLButtonElement>('button[aria-label="复制"]')
  expect(copyButtons).toHaveLength(1)
  expect(copyButtons[0]?.closest('a')).toBeNull()
  copyButtons[0]!.click()
  expect(copy).toHaveBeenCalledExactlyOnceWith('TST-001')
  expect(mocks.hash).toHaveBeenCalledWith(file, expect.any(AbortSignal))
  expect(mocks.client).toHaveBeenCalledWith(config)
  expect(mocks.stash).toHaveBeenCalledWith(hash, expect.any(AbortSignal))
  tabs[0]!.click()
  await nextTick()
  tabs[1]!.click()
  await nextTick()
  expect(root.textContent).toContain('远航')
  expect(mocks.hash).toHaveBeenCalledOnce()
  expect(mocks.stash).toHaveBeenCalledOnce()
})

it('指纹预读失败后，打开 StashDB 来源时重新计算指纹', async () => {
  userSettings.saveStashDB(DEFAULT_STASHDB_CONFIG, config)
  const failure = new Error('文件分片无法读取')
  const hash = '0000000000001234'
  mocks.hash.mockRejectedValueOnce(failure).mockResolvedValueOnce(hash)
  const scope = effectScope()
  try {
    const movieInfo = scope.run(() => useDataMovieInfo(() => ({ pickCode: 'example', size: 200000 })))!
    await expect(movieInfo.prepareOshash(Promise.resolve(), () => true)).rejects.toBe(failure)
    expect(mocks.stash).not.toHaveBeenCalled()

    await movieInfo.sources[0]!.info.load()
    expect(mocks.hash).toHaveBeenCalledTimes(2)
    expect(mocks.stash).toHaveBeenCalledExactlyOnceWith(hash, expect.any(AbortSignal))
  }
  finally {
    scope.stop()
  }
})

it.each(['开发环境', '已保存'])('使用%s密钥时两个来源复用同一文件指纹，通过各自标签加载和重试', async (source) => {
  vi.stubEnv('STASHDB_API_KEY', 'example-dev-stash')
  vi.stubEnv('THEPORNDB_API_KEY', 'example-dev-tpdb')
  if (source === '已保存') {
    userSettings.saveStashDB(DEFAULT_STASHDB_CONFIG, config)
    saveThePornDB({ apiKey: '' }, thePornDBConfig)
  }
  const root = document.createElement('div')
  const file = { pickCode: 'example', size: 200000 }
  const nfo = getDriveNfoDetails({ title: '本地影片' }, [])
  const hash = '0000000000001234'
  let finishHash!: (value: string) => void
  mocks.hash.mockReturnValue(new Promise<string>((resolve) => {
    finishHash = resolve
  }))
  mocks.stash.mockResolvedValue({
    movie: { title: '海上旅程' },
    provider: { id: 'StashDB', name: 'StashDB', baseUrl: 'https://stash.example.test', detailUrl: 'https://stash.example.test/scenes/example' },
    sources: ['StashDB'],
  })
  mocks.thePornDB.mockRejectedValueOnce(new Error('查询失败')).mockResolvedValueOnce(thePornDBMovie)
  const app = createApp({
    setup() {
      const movieInfo = useDataMovieInfo(() => file)
      return () => h(ModalHost, () => h(MovieInfo, { movieInfo, nfo, visible: true }))
    },
  })
  app.mount(root)
  apps.push(app)
  const tabs = [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
  expect(tabs.map(tab => tab.textContent)).toEqual(['NFO', 'StashDB', 'ThePornDB'])
  expect(root.querySelector('h3')?.textContent).toBe('本地影片')
  expect(mocks.hash).not.toHaveBeenCalled()

  tabs[1]!.click()
  await nextTick()
  tabs[2]!.click()
  await nextTick()
  expect(mocks.hash).toHaveBeenCalledExactlyOnceWith(file, expect.any(AbortSignal))
  expect(mocks.stash).not.toHaveBeenCalled()
  expect(mocks.thePornDB).not.toHaveBeenCalled()
  finishHash(hash)
  await vi.waitFor(() => expect(root.textContent).toContain('影片信息错误'))
  expect(mocks.client).toHaveBeenCalledWith(source === '已保存' ? config : { ...DEFAULT_STASHDB_CONFIG, apiKey: 'example-dev-stash' })
  expect(mocks.thePornDBClient).toHaveBeenCalledWith(source === '已保存' ? thePornDBConfig : { apiKey: 'example-dev-tpdb' })
  expect(mocks.stash).toHaveBeenCalledExactlyOnceWith(hash, expect.any(AbortSignal))
  expect(mocks.thePornDB).toHaveBeenCalledExactlyOnceWith(hash, expect.any(AbortSignal))

  const detail = [...root.querySelectorAll('button')].find(button => button.textContent === '查看影片信息错误')
  expect(detail).toBeDefined()
  detail?.click()
  expect(mocks.confirm).toHaveBeenCalledOnce()
  const options = mocks.confirm.mock.calls[0]![0] as DialogConfirmOptions
  expect(options.confirmText).toBe('重试')
  await options.onConfirm?.()
  await vi.waitFor(() => expect(root.querySelector('h3 a')?.textContent).toBe('灯塔故事'))
  expect(root.querySelector('h3 a')?.getAttribute('href')).toBe(thePornDBMovie.provider.detailUrl)
  tabs[1]!.click()
  await nextTick()
  expect(root.querySelector('h3')?.textContent).toBe('海上旅程')
  expect(mocks.thePornDB).toHaveBeenCalledTimes(2)
  expect(mocks.thePornDB).toHaveBeenLastCalledWith(hash, expect.any(AbortSignal))
  expect(mocks.stash).toHaveBeenCalledOnce()
  expect(mocks.hash).toHaveBeenCalledOnce()
})

it('更新 ThePornDB 密钥时复用正在计算的指纹，并且只用新密钥查询', async () => {
  userSettings.saveStashDB(DEFAULT_STASHDB_CONFIG, config)
  saveThePornDB({ apiKey: '' }, thePornDBConfig)
  const scope = effectScope()
  const hash = '0000000000001234'
  let finishHash!: (value: string) => void
  mocks.hash.mockReturnValue(new Promise<string>((resolve) => {
    finishHash = resolve
  }))
  mocks.thePornDB.mockResolvedValue(thePornDBMovie)
  try {
    const movieInfo = scope.run(() => useDataMovieInfo(() => ({ pickCode: 'example', size: 200000 })))!
    const [, oldThePornDB] = movieInfo.sources
    const oldQuery = oldThePornDB!.info.load()
    const nextConfig = { apiKey: 'example-replacement-key' }
    saveThePornDB(thePornDBConfig, nextConfig)
    const [stashDB, thePornDB] = movieInfo.sources
    const queries = [oldQuery, stashDB!.info.load(), thePornDB!.info.load()]
    expect(mocks.hash).toHaveBeenCalledOnce()
    expect(mocks.hash.mock.calls[0]![1].aborted).toBe(false)

    finishHash(hash)
    await Promise.all(queries)
    expect(mocks.thePornDBClient).toHaveBeenCalledExactlyOnceWith(nextConfig)
    expect(mocks.thePornDB).toHaveBeenCalledExactlyOnceWith(hash, expect.any(AbortSignal))
    expect(mocks.stash).toHaveBeenCalledExactlyOnceWith(hash, expect.any(AbortSignal))
    expect(oldThePornDB!.info.state.value).toBeUndefined()
    expect(thePornDB!.info.state.value?.movie.title).toBe('灯塔故事')
  }
  finally {
    scope.stop()
  }
})

it.each([
  { label: 'StashDB', save: () => userSettings.saveStashDB(DEFAULT_STASHDB_CONFIG, config), remove: () => userSettings.saveStashDB(config, DEFAULT_STASHDB_CONFIG), lookup: mocks.stash },
  { label: 'ThePornDB', save: () => saveThePornDB({ apiKey: '' }, thePornDBConfig), remove: () => saveThePornDB(thePornDBConfig, { apiKey: '' }), lookup: mocks.thePornDB },
])('$label 未配置密钥或未展开时不计算指纹，切换影片和移除密钥时取消旧请求', async ({ label, save, remove, lookup }) => {
  const root = document.createElement('div')
  const visible = shallowRef(false)
  const file = shallowRef({ pickCode: 'pc-a', size: 200000 })
  let finishFirst!: (hash: string) => void
  const first = new Promise<string>((resolve) => {
    finishFirst = resolve
  })
  mocks.hash.mockReturnValueOnce(first).mockResolvedValue('0000000000001234')
  lookup.mockReturnValue(new Promise(() => {}))
  const app = createApp({
    setup() {
      const movieInfo = useDataMovieInfo(() => file.value)
      return () => h(ModalHost, () => h(MovieInfo, { movieInfo, visible: visible.value }))
    },
  })
  app.mount(root)
  apps.push(app)
  expect(root.querySelector('[role="tab"]')).toBeNull()
  save()
  await nextTick()
  expect(root.querySelector('[role="tab"]')?.textContent).toBe(label)
  expect(mocks.hash).not.toHaveBeenCalled()
  visible.value = true
  await nextTick()
  expect(mocks.hash).toHaveBeenCalledOnce()
  file.value = { pickCode: 'pc-b', size: 300000 }
  await vi.waitFor(() => expect(lookup).toHaveBeenCalledOnce())
  expect(mocks.hash.mock.calls[0]![1].aborted).toBe(true)
  finishFirst('000000000000abcd')
  await nextTick()
  expect(lookup).toHaveBeenCalledOnce()
  remove()
  await nextTick()
  expect(lookup.mock.calls[0]![1].aborted).toBe(true)
  expect(root.querySelector('[role="tab"]')).toBeNull()
})

it('nFO 优先，按顺序选择 TMDB，失败后仍可手动切换且不自动查询编号资料库', async () => {
  const root = document.createElement('div')
  const [db, bus] = createJavFixture().sources
  const load = vi.fn()
  const stashLoad = vi.fn()
  const stash = { ...db, label: 'StashDB' as const, lazy: true, info: { ...db.info, load: stashLoad } }
  const tmdb = { ...bus, label: 'TMDB' as const, lazy: true, info: { ...bus.info, load } }
  const local = shallowRef(true)
  const sources = shallowRef([tmdb, stash, db])
  const app = createApp({ render: () => h(ModalHost, () => h(MovieInfo, {
    movieInfo: { sources: sources.value },
    nfo: local.value ? getDriveNfoDetails({ title: '来自本地' }, []) : undefined,
    visible: true,
  })) })
  app.mount(root)
  apps.push(app)
  const active = () => root.querySelector('[aria-selected="true"]')?.textContent
  expect(active()).toBe('NFO')
  expect(load).not.toHaveBeenCalled()
  local.value = false
  await nextTick()
  expect(active()).toBe('TMDB')
  expect(load).toHaveBeenCalledOnce()
  tmdb.info.error.value = new Error('限流')
  await nextTick()
  expect(active()).toBe('JavDB')
  expect(stashLoad).not.toHaveBeenCalled()
  root.querySelector<HTMLButtonElement>('[data-app-movie-info-source="TMDB"]')!.click()
  await nextTick()
  expect(active()).toBe('TMDB')
  expect(load).toHaveBeenCalledTimes(2)
})
