import type { NamedItem, NfoMovie } from '@/utils/nfo'
import { javCache } from '@/utils/cache/javCache'
import { GMRequest } from '@/utils/request/gmRequest'

export enum JAV_SOURCE {
  JAVBUS = 'JavBus',
  JAVDB = 'JavDB',
}

export interface JavInfo extends NfoMovie {
  provider: {
    name: JAV_SOURCE
    baseUrl: string
    detailUrl: string
    searchUrl: string
  }
  extra?: {
    publishers?: NamedItem[]
    viewCount?: number
    downloadCount?: number
  }
}

export interface Comment {
  id: string
  content: string
  name: string
  avatar?: string
  score: number
  time: number
  likeCount: number
}

export interface CommentPage {
  comments: Comment[]
  hasMore: boolean
}

export class JavNotFound extends Error {
  constructor() {
    super('未找到番号')
  }
}

export class JavPageError extends Error {
  constructor() {
    super('请求页面错误')
  }
}

export abstract class Jav {
  static NotFound = JavNotFound
  static PageError = JavPageError
  readonly request = new GMRequest()
  abstract readonly source: JAV_SOURCE
  abstract readonly baseUrl: string

  async getInfo(avNumber: string): Promise<JavInfo | undefined> {
    const cached = await this.getInfoByCache(avNumber)
    if (cached)
      return cached

    const info = await this.getInfoByAvNumber(avNumber)
    if (info)
      void javCache.set(`${this.source}:${avNumber}`, info)
    return info
  }

  async getInfoByCache(avNumber: string): Promise<JavInfo | undefined> {
    const cached = await javCache.get(`${this.source}:${avNumber}`)
    return cached?.value
  }

  async parseInfo(html: string, urls = { detailUrl: '', searchUrl: '' }) {
    const dom = new DOMParser().parseFromString(html, 'text/html')
    return this.parseMovie(dom, { name: this.source, baseUrl: this.baseUrl, ...urls })
  }

  protected async getPage(url: string) {
    const response = await this.request.get(url)
    if (response.status === 404)
      throw new Jav.NotFound()
    if (response.status !== 200 && response.status !== 302)
      throw new Jav.PageError()
    return response.text()
  }

  abstract getSearchUrl(avNumber: string): string
  abstract getInfoByAvNumber(avNumber: string): Promise<JavInfo | undefined>
  protected abstract parseMovie(dom: Document, provider: JavInfo['provider']): JavInfo | undefined
}
