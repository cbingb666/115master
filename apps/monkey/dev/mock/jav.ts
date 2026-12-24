import type { MovieCommentPage, MovieSourceResult, StashDBClientConfig } from '@115master/movie-source'
import type { ThePornDBConfig } from '@/preferences/thePornDB'
import {
  createStashDBClient,
  createThePornDBClient,
  createTmdbClient,
  DEFAULT_JAV_ORIGINS,
  getJavDBMovieId,
} from '@115master/movie-source'
import { gmBoundedTransport, gmRequestTransport } from '@/adapters/movieSource/transport'
import { tmdbToken } from '@/preferences/tmdb'

const MOCK_PREVIEW_ASSETS = [
  '/mock-assets/sample.jpg',
  '/mock-assets/sample.webp',
  '/mock-assets/demo.svg',
  '/mock-assets/sample.png',
  '/mock-assets/animated.gif',
  '/mock-assets/sample.jpg',
  '/mock-assets/sample.webp',
  '/mock-assets/demo.svg',
] as const

const MOCK_COMMENTS_PAGE_1 = [
  {
    id: 'mock-review-1',
    name: '影迷甲',
    score: 5,
    time: 1794873600000,
    likeCount: 42,
    content: '开场 ０：０１ 到 2秒 的光影和构图都很舒服，值得反复重看。',
  },
  {
    id: 'mock-review-2',
    name: '夜间观影',
    score: 4,
    time: 1794787200000,
    likeCount: 19,
    content: '中段推进流畅，可以搭配同系列前作 DEMO-002 一起看，衔接很自然。',
  },
  {
    id: 'mock-review-3',
    name: '胶片控',
    score: 5,
    time: 1794700800000,
    likeCount: 31,
    content: '画质细腻，特写镜头稳定，声音层次也处理得不错。\n本地演示评论支持换行与长文本排版检查。',
  },
  {
    id: 'mock-review-4',
    name: '存档整理员',
    score: 4,
    time: 1794614400000,
    likeCount: 12,
    content: '示例离线磁力识别：magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567',
  },
  {
    id: 'mock-review-5',
    name: '路过记录',
    score: 3,
    time: 1794528000000,
    likeCount: 5,
    content: '前半段铺垫略长，后半段进入状态后观感明显提升。',
  },
  {
    id: 'mock-review-6',
    name: '细节党',
    score: 5,
    time: 1794441600000,
    likeCount: 27,
    content: '服化道与场景细节很用心，背景音乐点到为止，不会抢戏。',
  },
  {
    id: 'mock-review-7',
    name: '慢镜头',
    score: 4,
    time: 1794355200000,
    likeCount: 9,
    content: '整体完成度高，演员状态在线，双源信息核对无误。',
  },
  {
    id: 'mock-review-8',
    name: '周末影厅',
    score: 4,
    time: 1794268800000,
    likeCount: 14,
    content: '配乐克制，夜戏灯光过渡自然，整体观感很舒服。',
  },
  {
    id: 'mock-review-9',
    name: '清晰度优先',
    score: 5,
    time: 1794182400000,
    likeCount: 22,
    content: '高码率版本暗部噪点很少，剧照预览缩放很清楚。',
  },
  {
    id: 'mock-review-10',
    name: '归档笔记',
    score: 4,
    time: 1794096000000,
    likeCount: 8,
    content: '编号和导演信息已归档，系列合集里表现属于上游水准。',
  },
] as const

const MOCK_COMMENTS_PAGE_2 = [
  {
    id: 'mock-review-11',
    name: '第二页观众 A',
    score: 5,
    time: 1794009600000,
    likeCount: 16,
    content: '翻页加载的评论内容，用于验证滚动到底部自动加载下一页。',
  },
  {
    id: 'mock-review-12',
    name: '第二页观众 B',
    score: 4,
    time: 1793923200000,
    likeCount: 7,
    content: '结尾收束利落，没有多余拖尾。',
  },
] as const

function localOrigin() {
  return typeof location === 'undefined' ? 'http://localhost' : location.origin
}

function normalizeCode(avNumber: string) {
  return avNumber.trim().toUpperCase() || 'DEMO-001'
}

export function createHostJavDBClient(baseUrl: string = DEFAULT_JAV_ORIGINS.JavDB) {
  function getSearchUrl(avNumber: string) {
    return `${baseUrl}/search?q=${encodeURIComponent(normalizeCode(avNumber))}`
  }

  async function getInfo(avNumber: string): Promise<MovieSourceResult> {
    const code = normalizeCode(avNumber)
    const origin = localOrigin()
    const detailUrl = `${baseUrl}/v/mock-${code.toLowerCase()}`
    const searchUrl = getSearchUrl(code)
    const avatarUrl = new URL('/mock-assets/avatar.svg', origin).href

    return {
      provider: { id: 'JavDB', name: 'JavDB', baseUrl, detailUrl, searchUrl },
      sources: ['JavDB'],
      movie: {
        uniqueIds: [{ type: 'jav', value: code, default: true }],
        title: `${code} 本地演示影片信息`,
        premiered: '2026-11-17',
        year: '2026',
        runtime: 124,
        directors: [{ name: '林野导演', url: searchUrl }],
        actors: [
          { name: '星野晴', sex: 1, thumb: avatarUrl, url: searchUrl },
          { name: '白川遥', sex: 1, thumb: avatarUrl, url: searchUrl },
          { name: '浅仓真', sex: 0, url: searchUrl },
        ],
        studios: [{ name: 'Mock Studio', url: searchUrl }],
        sets: [{ name: '本地演示精选', url: searchUrl }],
        genres: [
          { name: '高清演示', url: searchUrl },
          { name: '双源切换', url: searchUrl },
          { name: '剧情', url: searchUrl },
          { name: '单人特写', url: searchUrl },
        ],
        art: {
          landscape: { url: '/mock-assets/sample.jpg', referer: origin },
          poster: { url: '/mock-assets/sample.png', referer: origin },
          fanart: MOCK_PREVIEW_ASSETS.map(src => ({ url: src, preview: src })),
        },
      },
    }
  }

  async function getReviews(_movieId: string, page: number, signal: AbortSignal): Promise<MovieCommentPage> {
    if (signal.aborted)
      throw new DOMException('Aborted', 'AbortError')
    if (page === 1)
      return { comments: MOCK_COMMENTS_PAGE_1.map(item => ({ ...item })), hasMore: true }
    if (page === 2)
      return { comments: MOCK_COMMENTS_PAGE_2.map(item => ({ ...item })), hasMore: false }
    return { comments: [], hasMore: false }
  }

  return {
    id: 'JavDB' as const,
    baseUrl,
    getMovieId: (detailUrl: string) => getJavDBMovieId(detailUrl, baseUrl),
    confirmMissingAvatar: async () => false,
    testConnection: async (signal: AbortSignal) => !signal.aborted,
    getSearchUrl,
    getCached: async () => undefined,
    getInfoByCache: async () => undefined,
    getInfo,
    lookup: async ({ code }: { code?: string }) => code ? getInfo(code) : undefined,
    getReviews,
  }
}

export function createHostJavBusClient(baseUrl: string = DEFAULT_JAV_ORIGINS.JavBus) {
  function getSearchUrl(avNumber: string) {
    return `${baseUrl}/search/${encodeURIComponent(normalizeCode(avNumber))}`
  }

  async function getInfo(avNumber: string): Promise<MovieSourceResult> {
    const code = normalizeCode(avNumber)
    const origin = localOrigin()
    const detailUrl = `${baseUrl}/${encodeURIComponent(code)}`
    const searchUrl = getSearchUrl(code)
    const avatarUrl = new URL('/mock-assets/avatar.svg', origin).href

    return {
      provider: { id: 'JavBus', name: 'JavBus', baseUrl, detailUrl, searchUrl },
      sources: ['JavBus'],
      movie: {
        uniqueIds: [{ type: 'jav', value: code, default: true }],
        title: `${code} [JavBus] 本地演示影片信息条目`,
        premiered: '2026-11-17',
        year: '2026',
        runtime: 124,
        directors: [{ name: '林野', url: searchUrl }],
        actors: [
          { name: '星野晴', thumb: avatarUrl, url: searchUrl },
          { name: '白川遥', thumb: avatarUrl, url: searchUrl },
        ],
        studios: [{ name: 'Mock Studio (Bus)', url: searchUrl }],
        sets: [{ name: '本地演示精选', url: searchUrl }],
        genres: [
          { name: '高清演示', url: searchUrl },
          { name: 'JavBus 来源', url: searchUrl },
        ],
        art: {
          landscape: { url: '/mock-assets/sample.webp', referer: origin },
          poster: { url: '/mock-assets/sample.png', referer: origin },
          fanart: MOCK_PREVIEW_ASSETS.slice(0, 6).map(src => ({ url: src, preview: src })),
        },
      },
    }
  }

  return {
    id: 'JavBus' as const,
    baseUrl,
    testConnection: async (signal: AbortSignal) => !signal.aborted,
    getSearchUrl,
    getCached: async () => undefined,
    getInfoByCache: async () => undefined,
    getInfo,
    lookup: async ({ code }: { code?: string }) => code ? getInfo(code) : undefined,
  }
}

function mockConnection(signal: AbortSignal) {
  return Promise.resolve(signal.aborted ? 'unreachable' as const : 'connected' as const)
}

export function createHostStashDBClient(config: Readonly<StashDBClientConfig>) {
  return { ...createStashDBClient(config, gmRequestTransport), testConnection: mockConnection }
}

export function createHostThePornDBClient({ apiKey }: Readonly<ThePornDBConfig>) {
  return { ...createThePornDBClient(apiKey, gmRequestTransport), testConnection: mockConnection }
}

export function createHostTmdbClient(configId: string) {
  return {
    ...createTmdbClient({
      getToken: () => tmdbToken(configId),
      transport: gmBoundedTransport,
    }),
    testConnection: mockConnection,
  }
}
