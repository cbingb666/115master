import type { CommentPage, JavInfo } from '@/utils/jav/jav'
import { Jav, JAV_SOURCE } from '@/utils/jav/jav'

export { Jav } from '@/utils/jav/jav'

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
    content: '开场光影和构图都很舒服，节奏克制不拖沓，值得反复重看。',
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
    content: '全屏模式下边看边翻信息很顺手，滚动两段停顿也不容易误关。',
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

export async function confirmJavDBAvatarMissing() {
  return false
}

export class JavDB {
  source = JAV_SOURCE.JAVDB
  baseUrl = localOrigin()
  detailUrl = ''
  searchUrl = ''

  static getMovieId(detailUrl: string) {
    return /\/v\/([a-z\d-]+)\/?(?:[?#]|$)/i.exec(detailUrl)?.[1]
  }

  getSearchUrl(avNumber: string) {
    return `https://javdb.com/search?q=${encodeURIComponent(normalizeCode(avNumber))}`
  }

  async getInfo(avNumber: string): Promise<JavInfo> {
    const code = normalizeCode(avNumber)
    const origin = localOrigin()
    const detailUrl = `https://javdb.com/v/mock-${code.toLowerCase()}`
    const searchUrl = this.getSearchUrl(code)
    this.baseUrl = origin
    this.detailUrl = detailUrl
    this.searchUrl = searchUrl

    const avatarUrl = new URL('/mock-assets/avatar.svg', origin).href

    return {
      source: JAV_SOURCE.JAVDB,
      baseUrl: origin,
      detailUrl,
      searchUrl,
      avNumber: code,
      title: `${code} 本地演示影片信息：光影测试与双源交互样例`,
      date: 1794873600000,
      duration: 124,
      director: [{ name: '林野导演', url: searchUrl }],
      actors: [
        { name: '星野晴', sex: 1, face: avatarUrl, url: searchUrl },
        { name: '白川遥', sex: 1, face: avatarUrl, url: searchUrl },
        { name: '浅仓真', sex: 0, url: searchUrl },
      ],
      studio: [{ name: 'Mock Studio', url: searchUrl }],
      series: [{ name: '本地演示精选', url: searchUrl }],
      category: [
        { name: '高清演示', url: searchUrl },
        { name: '双源切换', url: searchUrl },
        { name: '剧情', url: searchUrl },
        { name: '单人特写', url: searchUrl },
      ],
      cover: { url: '/mock-assets/sample.jpg', referer: origin },
      coverSingle: { url: '/mock-assets/sample.png', referer: origin },
      preview: MOCK_PREVIEW_ASSETS.map(src => ({ raw: src, thumbnail: src })),
    }
  }

  async getReviews(_movieId: string, page: number, signal: AbortSignal): Promise<CommentPage> {
    if (signal.aborted)
      throw new DOMException('Aborted', 'AbortError')
    if (page === 1)
      return { comments: MOCK_COMMENTS_PAGE_1.map(item => ({ ...item })), hasMore: true }
    if (page === 2)
      return { comments: MOCK_COMMENTS_PAGE_2.map(item => ({ ...item })), hasMore: false }
    return { comments: [], hasMore: false }
  }
}

export class JavBus {
  source = JAV_SOURCE.JAVBUS
  baseUrl = localOrigin()
  detailUrl = ''
  searchUrl = ''

  getSearchUrl(avNumber: string) {
    return `https://www.javbus.com/search/${encodeURIComponent(normalizeCode(avNumber))}`
  }

  async getInfo(avNumber: string): Promise<JavInfo> {
    const code = normalizeCode(avNumber)
    const origin = localOrigin()
    const detailUrl = `https://www.javbus.com/${encodeURIComponent(code)}`
    const searchUrl = this.getSearchUrl(code)
    this.baseUrl = origin
    this.detailUrl = detailUrl
    this.searchUrl = searchUrl

    const avatarUrl = new URL('/mock-assets/avatar.svg', origin).href

    return {
      source: JAV_SOURCE.JAVBUS,
      baseUrl: origin,
      detailUrl,
      searchUrl,
      avNumber: code,
      title: `${code} [JavBus] 本地演示影片信息条目`,
      date: 1794873600000,
      duration: 124,
      director: [{ name: '林野', url: searchUrl }],
      actors: [
        { name: '星野晴', face: avatarUrl, url: searchUrl },
        { name: '白川遥', face: avatarUrl, url: searchUrl },
      ],
      studio: [{ name: 'Mock Studio (Bus)', url: searchUrl }],
      series: [{ name: '本地演示精选', url: searchUrl }],
      category: [
        { name: '高清演示', url: searchUrl },
        { name: 'JavBus 来源', url: searchUrl },
      ],
      cover: { url: '/mock-assets/sample.webp', referer: origin },
      coverSingle: { url: '/mock-assets/sample.png', referer: origin },
      preview: MOCK_PREVIEW_ASSETS.slice(0, 6).map(src => ({ raw: src, thumbnail: src })),
    }
  }
}

export const mockJavErrorClasses = { NotFound: Jav.NotFound, PageError: Jav.PageError }
