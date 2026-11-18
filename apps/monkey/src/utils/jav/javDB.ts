import type { CommentPage, JavInfo } from './jav'
import md5 from 'blueimp-md5'
import dayjs from 'dayjs'
import { GMRequestInstance } from '@/utils/request/gmRequest'
import { Jav, JAV_SOURCE } from './jav'

const JAVDB_ORIGIN = 'https://javdb.com'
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

export async function confirmJavDBAvatarMissing(url: string, status: number, signal: AbortSignal) {
  if (status !== 403)
    return false
  const actorId = /^https:\/\/c0\.jdbstatic\.com\/avatars\/[\da-z]+\/([\da-z]+)\.jpg$/i.exec(url)?.[1]
  if (!actorId)
    return false

  const response = await GMRequestInstance.get(`${JAVDB_ORIGIN}/actors/${actorId}`, { signal })
  if (response.status !== 200)
    return false
  const profile = new DOMParser().parseFromString(await response.text(), 'text/html')
  return Boolean(profile.querySelector('.actor-section-name')) && !profile.querySelector('.actor-avatar .avatar')
}

/**
 * JavDB 类
 */
export class JavDB extends Jav {
  source = JAV_SOURCE.JAVDB
  baseUrl = JAVDB_ORIGIN
  detailUrl = ''
  searchUrl = ''
  labels: { [k: string]: Element | undefined } = {}

  static getMovieId(detailUrl: string) {
    return /^https:\/\/javdb\.com\/v\/([a-z\d]+)\/?(?:[?#]|$)/i.exec(detailUrl)?.[1]
  }

  override async getInfoByCache(avNumber: string) {
    const info = await super.getInfoByCache(avNumber)
    return info?.avNumber ? info : undefined
  }

  getSearchUrl(avNumber: string) {
    const params = new URLSearchParams({
      q: avNumber,
    })
    return new URL(`/search?${params.toString()}`, this.baseUrl).href
  }

  async getInfoByAvNumber(avNumber: string) {
    const searchUrl = this.getSearchUrl(avNumber)
    this.searchUrl = searchUrl
    const html = await this.request.get(searchUrl)
    if (html.status === 404) {
      throw new Jav.NotFound()
    }
    if (html.status !== 200 && html.status !== 302) {
      throw new Jav.PageError()
    }

    const detailUrl = this.getDetailUrl(await html.text())
    if (!detailUrl) {
      throw new Jav.PageError()
    }
    this.detailUrl = detailUrl
    const avNumberPageResponse = await this.request.get(detailUrl)

    if (avNumberPageResponse.status === 404) {
      throw new Jav.NotFound()
    }
    if (
      avNumberPageResponse.status !== 200
      && avNumberPageResponse.status !== 302
    ) {
      throw new Jav.PageError()
    }
    return await this.parseInfo(await avNumberPageResponse.text())
  }

  getDetailUrl(html: string) {
    const dom = new DOMParser().parseFromString(html, 'text/html')
    const page = dom.querySelector('.movie-list .item a')?.getAttribute('href')
    return page ? new URL(page, this.baseUrl).href : undefined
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

  async parseInfoBefore(dom: Document): Promise<Document> {
    const labels = this.getLabels(dom)
    this.labels = labels
    return dom
  }

  getLabels(dom: Document) {
    const headers = dom.querySelectorAll('.container .panel-block strong')
    return Object.fromEntries(
      Array.from(headers).map(i => [
        i.textContent.trim().replace(/[:：]$/, '').trimEnd(),
        i,
      ]),
    )
  }

  parseAvNumber() {
    return this.getValue('番號', '番号', 'ID')?.textContent.trim() || undefined
  }

  parseTitle(dom: Document) {
    const title = dom.querySelector('.current-title')?.textContent?.trim()
    return title ?? undefined
  }

  parseDate() {
    const date = this.getValue('日期', 'Released Date')?.textContent.trim()
    return date ? dayjs(date.replace(/[^\d-]/g, '')).valueOf() : 0
  }

  parseDuration() {
    const duration = this.getValue('時長', '时长', 'Duration')?.textContent.trim()
    return duration ? Number(duration.replace(/\D/g, '')) : 0
  }

  parseDirector() {
    const directors = this.getValue('導演', '导演', 'Director')?.querySelectorAll('a')
    return directors?.length
      ? Array.from(directors)
          .map(i => ({
            name: i.textContent!,
            url: i.getAttribute('href') ?? undefined,
          }))
          .map(i => ({
            ...i,
            url: i.url ? new URL(i.url, this.baseUrl).href : undefined,
          }))
      : undefined
  }

  parseActor() {
    const actors = this.getValue('演員', '演员', 'Actor(s)')?.querySelectorAll('a')
    return actors?.length
      ? Array.from(actors).map((i) => {
          const href = i.getAttribute('href') ?? undefined
          const url = href ? new URL(href, this.baseUrl) : undefined
          const file = url?.pathname.split('/').pop()
          /** 前两位是分组 */
          const fileGroup = file?.slice(0, 2).toLowerCase()
          const face = file ? `https://c0.jdbstatic.com/avatars/${fileGroup}/${file}.jpg` : undefined
          return {
            name: i.textContent!,
            url: url?.href,
            face,
            sex: i.nextElementSibling?.classList.contains('female')
              ? (1 as const)
              : i.nextElementSibling?.classList.contains('male')
                ? (0 as const)
                : undefined,
          }
        })
      : undefined
  }

  parseStudio() {
    const studios = this.getValue('片商', 'Maker')?.querySelectorAll('a')
    return studios?.length
      ? Array.from(studios)
          .map(i => ({
            name: i.textContent!,
            url: i.getAttribute('href') ?? undefined,
          }))
          .map(i => ({
            ...i,
            url: i.url ? new URL(i.url, this.baseUrl).href : undefined,
          }))
      : undefined
  }

  parsePublisher() {
    return undefined
  }

  parseCover(dom: Document) {
    const cover = dom.querySelector('img.video-cover')?.getAttribute('src')
    return cover
      ? {
          url: new URL(cover, this.baseUrl).href,
          referer: this.detailUrl,
        }
      : undefined
  }

  /** TODO: 单页封面 */
  parseCoverSingle(): JavInfo['coverSingle'] {
    return {
      url: '',
      referer: this.detailUrl,
    }
  }

  parsePreview(dom: Document) {
    const previews = dom.querySelectorAll('.preview-images .tile-item')
    return previews.length
      ? Array.from(previews)
          .map(i => ({
            raw: i?.getAttribute('href') ?? undefined,
            thumbnail: i.querySelector('img')?.getAttribute('src') ?? undefined,
          }))
          .filter(i => !!i.raw || !!i.thumbnail)
      : undefined
  }

  parseSeries() {
    const series = this.getValue('系列', 'Series')?.querySelectorAll('a')
    return series?.length
      ? Array.from(series)
          .map(i => ({
            name: i.textContent!,
            url: i.getAttribute('href') ?? undefined,
          }))
          .map(i => ({
            ...i,
            url: i.url ? new URL(i.url, this.baseUrl).href : undefined,
          }))
      : undefined
  }

  parseCategory() {
    const categories = this.getValue('類別', '类别', 'Tags')?.querySelectorAll('a')
    return categories?.length
      ? Array.from(categories)
          .map(i => ({
            name: i.textContent!,
            url: i.getAttribute('href') ?? undefined,
          }))
          .map(i => ({
            ...i,
            url: i.url ? new URL(i.url, this.baseUrl).href : undefined,
          }))
      : undefined
  }

  parseComments() {
    return []
  }

  private getValue(...labels: string[]) {
    const label = labels.find(label => this.labels[label])
    return label ? this.labels[label]?.parentElement?.querySelector('.value') : undefined
  }
}
