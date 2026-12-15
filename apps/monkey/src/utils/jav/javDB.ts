import type { CommentPage, JavInfo } from './jav'
import type { Actor } from '@/utils/nfo'
import md5 from 'blueimp-md5'
import dayjs from 'dayjs'
import { DEFAULT_JAV_ORIGINS } from '@/preferences/jav'
import { getAvNumber, getJavDBMovieId, javIds, parseFanart, parseNamedItems, parsePremiered, parseRuntime, parseUrl } from './fields'
import { Jav, JAV_SOURCE } from './jav'

const JAVDB_DEFAULT_HOST = new URL(DEFAULT_JAV_ORIGINS.JavDB).hostname
const API_BASE = 'https://jdforrepam.com/api/v1'
const APP_CLIENT_ID = 'lpw6vgqzsp'
const APP_SIGNATURE_SALT = '71cf27bb3c0bcdf207b64abecddc970098c7421ee7203b9cdae54478478a199e7d5a6e1a57691123c1a931c057842fb73ba3b3c83bcd69c17ccf174081e3d8aa'
const PAGE_SIZE = 20

interface JavDBReview {
  id: number
  username: string
  content: string
  score: number
  created_at: string
  likes_count: number
}

function isReview(value: unknown): value is JavDBReview {
  return !!value && typeof value === 'object'
    && 'id' in value && typeof value.id === 'number'
    && 'username' in value && typeof value.username === 'string'
    && 'content' in value && typeof value.content === 'string'
    && 'score' in value && typeof value.score === 'number'
    && 'created_at' in value && typeof value.created_at === 'string'
    && 'likes_count' in value && typeof value.likes_count === 'number'
}

export class JavDB extends Jav {
  readonly source = JAV_SOURCE.JAVDB

  constructor(readonly baseUrl: string = DEFAULT_JAV_ORIGINS.JavDB) {
    super()
  }

  getMovieId(detailUrl: string) {
    return getJavDBMovieId(detailUrl, this.baseUrl)
  }

  async confirmMissingAvatar(url: string, status: number, signal: AbortSignal) {
    if (status !== 403)
      return false
    const actorId = /^https:\/\/c0\.jdbstatic\.com\/avatars\/[\da-z]+\/([\da-z]+)\.jpg$/i.exec(url)?.[1]
    if (!actorId)
      return false

    const response = await this.request.get(`${this.baseUrl}/actors/${actorId}`, { signal, redirect: 'follow' })
    if (response.status !== 200)
      return false
    const profile = new DOMParser().parseFromString(await response.text(), 'text/html')
    return Boolean(profile.querySelector('.actor-section-name')) && !profile.querySelector('.actor-avatar .avatar')
  }

  override async getInfoByCache(avNumber: string) {
    const info = await super.getInfoByCache(avNumber)
    return info && getAvNumber(info) ? info : undefined
  }

  getSearchUrl(avNumber: string) {
    const params = new URLSearchParams({
      q: avNumber,
    })
    return new URL(`/search?${params.toString()}`, this.baseUrl).href
  }

  async getInfoByAvNumber(avNumber: string) {
    const searchUrl = this.getSearchUrl(avNumber)
    const detailUrl = this.getDetailUrl(await this.getPage(searchUrl))
    if (!detailUrl)
      throw new Jav.PageError()
    return this.parseInfo(await this.getPage(detailUrl), { detailUrl, searchUrl })
  }

  getDetailUrl(html: string) {
    const dom = new DOMParser().parseFromString(html, 'text/html')
    const page = parseUrl(dom.querySelector('.movie-list .item a')?.getAttribute('href'), this.baseUrl)
    if (!page)
      return undefined
    const url = new URL(page)
    return url.origin === this.baseUrl || url.hostname === JAVDB_DEFAULT_HOST
      ? `${this.baseUrl}${url.pathname}${url.search}${url.hash}`
      : undefined
  }

  async getReviews(movieId: string, page: number, signal: AbortSignal): Promise<CommentPage> {
    const timestamp = Math.floor(Date.now() / 1000)
    const signature = md5(`${timestamp}${APP_SIGNATURE_SALT}`)
    const response = await this.request.get(`${API_BASE}/movies/${encodeURIComponent(movieId)}/reviews`, {
      headers: { jdSignature: `${timestamp}.${APP_CLIENT_ID}.${signature}` },
      params: { page, limit: PAGE_SIZE, sort_by: 'hotly' },
      signal,
    })
    if (!response.ok)
      throw new Error('JavDB 评论请求失败')

    const payload: unknown = await response.json()
    if (!payload || typeof payload !== 'object' || !('success' in payload) || payload.success !== 1
      || !('data' in payload) || !payload.data || typeof payload.data !== 'object'
      || !('reviews' in payload.data) || !Array.isArray(payload.data.reviews)
      || !payload.data.reviews.every(isReview)) {
      throw new Error('JavDB 评论数据格式异常')
    }

    const reviews: JavDBReview[] = payload.data.reviews
    return {
      comments: reviews.map(review => ({
        id: String(review.id),
        name: review.username,
        content: review.content,
        score: review.score,
        time: dayjs(review.created_at).valueOf() || 0,
        likeCount: review.likes_count,
      })),
      hasMore: reviews.length >= PAGE_SIZE,
    }
  }

  protected parseMovie(dom: Document, provider: JavInfo['provider']): JavInfo {
    const headers = dom.querySelectorAll('.container .panel-block strong')
    const labels = new Map(Array.from(headers, header => [header.textContent.trim().replace(/[:：]$/, '').trimEnd(), header]))
    function getValue(...names: string[]) {
      const name = names.find(name => labels.has(name))
      return name ? labels.get(name)?.parentElement?.querySelector('.value') : undefined
    }

    const landscape = parseUrl(dom.querySelector('img.video-cover')?.getAttribute('src'), this.baseUrl)
    const fanart = parseFanart(dom.querySelectorAll('.preview-images .tile-item'), this.baseUrl)
    return {
      provider,
      uniqueIds: javIds(getValue('番號', '番号', 'ID')?.textContent.trim()),
      title: dom.querySelector('.current-title')?.textContent.trim(),
      premiered: parsePremiered(getValue('日期', 'Released Date')?.textContent),
      runtime: parseRuntime(getValue('時長', '时长', 'Duration')?.textContent),
      directors: parseNamedItems(getValue('導演', '导演', 'Director'), this.baseUrl),
      actors: this.parseActors(getValue('演員', '演员', 'Actor(s)')),
      studios: parseNamedItems(getValue('片商', 'Maker'), this.baseUrl),
      sets: parseNamedItems(getValue('系列', 'Series'), this.baseUrl),
      genres: parseNamedItems(getValue('類別', '类别', 'Tags'), this.baseUrl),
      art: {
        landscape: landscape ? { url: landscape, referer: provider.detailUrl } : undefined,
        fanart,
      },
    }
  }

  private parseActors(container?: Element | null): Actor[] | undefined {
    const actors = container?.querySelectorAll('a')
    if (!actors?.length)
      return undefined
    return Array.from(actors, (link) => {
      const url = parseUrl(link.getAttribute('href'), this.baseUrl)
      const file = url && new URL(url).pathname.split('/').pop()
      const marker = link.nextElementSibling?.classList
      return {
        name: link.textContent.trim(),
        url,
        thumb: file ? `https://c0.jdbstatic.com/avatars/${file.slice(0, 2).toLowerCase()}/${file}.jpg` : undefined,
        sex: marker?.contains('female') ? 1 : marker?.contains('male') ? 0 : undefined,
      }
    })
  }
}
