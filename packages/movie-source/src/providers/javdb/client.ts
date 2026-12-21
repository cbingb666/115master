import type { MovieCommentPage } from '../../model/comments.ts'
import type { HtmlDocumentParser, MovieCachePort, MovieSourceResult, MovieTransport } from '../../model/types.ts'
import type { MovieSourceProvider, ProviderLookupOptions, ProviderLookupQuery } from '../types.ts'
import md5 from 'blueimp-md5'
import dayjs from 'dayjs'
import { ScraperError } from '../../model/errors.ts'
import { getMovieAvNumber } from '../../model/nfo.ts'
import { DEFAULT_JAV_ORIGINS } from '../../registry/index.ts'
import { getJavDBMovieId, parseHtml } from '../shared.ts'
import { parseJavDBHtml, parseJavDBSearchDetailUrl } from './parser.ts'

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

export interface JavDBClientOptions {
  baseUrl?: string
  transport: MovieTransport
  cache?: MovieCachePort<MovieSourceResult>
  allowRedirect?: boolean
  includeMicrodata?: boolean
  parseHtml?: HtmlDocumentParser
}

export function getJavDBCacheKey(baseUrl: string, avNumber: string): string {
  return baseUrl === DEFAULT_JAV_ORIGINS.JavDB
    ? `JavDB:${avNumber}`
    : JSON.stringify(['JavDB', baseUrl, avNumber])
}

export function getJavDBSearchUrl(baseUrl: string, avNumber: string): string {
  const params = new URLSearchParams({ q: avNumber })
  return new URL(`/search?${params.toString()}`, baseUrl).href
}

export function createJavDBClient(options: JavDBClientOptions): Omit<MovieSourceProvider, 'testConnection'> & {
  getInfo: (avNumber: string, signal?: AbortSignal) => Promise<MovieSourceResult | undefined>
  getInfoByCache: (avNumber: string) => Promise<MovieSourceResult | undefined>
  getInfoByAvNumber: (avNumber: string, lookupOptions?: Partial<ProviderLookupOptions>) => Promise<MovieSourceResult | undefined>
  getDetailUrl: (html: string, strict?: boolean, expectedCode?: string) => string | undefined
  parseInfo: (html: string, urls?: { detailUrl?: string, searchUrl?: string, expectedCode?: string }) => MovieSourceResult
  testConnection: (signal: AbortSignal) => Promise<boolean>
  getSearchUrl: (avNumber: string) => string
  getMovieId: (detailUrl: string) => string | undefined
  getReviews: (movieId: string, page: number, signal: AbortSignal) => Promise<MovieCommentPage>
  confirmMissingAvatar: (url: string, status: number, signal: AbortSignal) => Promise<boolean>
} {
  const baseUrl = options.baseUrl ?? DEFAULT_JAV_ORIGINS.JavDB
  const allowRedirect = options.allowRedirect ?? true
  const includeMicrodata = options.includeMicrodata ?? true

  function getSearchUrl(avNumber: string) {
    return getJavDBSearchUrl(baseUrl, avNumber)
  }

  function getMovieId(detailUrl: string) {
    return getJavDBMovieId(detailUrl, baseUrl)
  }

  function getDetailUrl(html: string, strict = false, expectedCode?: string) {
    return parseJavDBSearchDetailUrl(html, {
      baseUrl,
      strict,
      expectedCode,
      parseHtml: options.parseHtml,
    })
  }

  function parseInfo(html: string, urls: { detailUrl?: string, searchUrl?: string, expectedCode?: string } = {}) {
    return parseJavDBHtml(html, {
      baseUrl,
      detailUrl: urls.detailUrl ?? '',
      searchUrl: urls.searchUrl ?? '',
      expectedCode: urls.expectedCode,
      includeMicrodata,
      parseHtml: options.parseHtml,
    })
  }

  async function testConnection(signal: AbortSignal): Promise<boolean> {
    try {
      const response = await options.transport(baseUrl, {
        method: 'GET',
        cache: 'no-cache',
        credentials: 'omit',
        redirect: 'follow',
        signal,
      })
      if (!response.ok)
        return false
      const dom = parseHtml(await response.text(), options.parseHtml)
      return Boolean(dom.querySelector('.movie-list .item a[href]'))
    }
    catch {
      return false
    }
  }

  async function confirmMissingAvatar(url: string, status: number, signal: AbortSignal): Promise<boolean> {
    if (status !== 403)
      return false
    const actorId = /^https:\/\/c0\.jdbstatic\.com\/avatars\/[\da-z]+\/([\da-z]+)\.jpg$/i.exec(url)?.[1]
    if (!actorId)
      return false

    const response = await options.transport(`${baseUrl}/actors/${actorId}`, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'follow',
      signal,
    })
    if (response.status !== 200)
      return false
    const profile = parseHtml(await response.text(), options.parseHtml)
    return Boolean(profile.querySelector('.actor-section-name')) && !profile.querySelector('.actor-avatar .avatar')
  }

  async function getInfoByCache(avNumber: string): Promise<MovieSourceResult | undefined> {
    if (!options.cache)
      return undefined
    const info = await options.cache.get(getJavDBCacheKey(baseUrl, avNumber))
    return info && getMovieAvNumber(info.movie) ? info : undefined
  }

  async function getPage(url: string, signal?: AbortSignal): Promise<string> {
    const response = await options.transport(url, {
      method: 'GET',
      credentials: 'omit',
      redirect: allowRedirect ? 'follow' : 'manual',
      signal,
    })
    if (response.status === 404)
      throw new ScraperError('not_found', '未找到番号', { httpStatus: 404 })
    if (response.status >= 300 && response.status < 400) {
      throw new ScraperError('network', '服务器返回重定向，长廊不跟随跳转', {
        httpStatus: response.status,
        reason: '服务器返回重定向，长廊不跟随跳转',
        kind: 'redirect',
      })
    }
    if (response.status !== 200)
      throw new ScraperError('network', '请求页面错误', { httpStatus: response.status })
    return response.text()
  }

  async function getInfoByAvNumber(
    avNumber: string,
    lookupOptions: Partial<ProviderLookupOptions> = {},
  ): Promise<MovieSourceResult | undefined> {
    const searchUrl = getSearchUrl(avNumber)
    const strict = Boolean(lookupOptions.strict)
    const searchHtml = await getPage(searchUrl, lookupOptions.signal)
    const detailUrl = getDetailUrl(searchHtml, strict, strict ? avNumber : undefined)
    if (!detailUrl) {
      if (strict)
        return undefined
      throw new ScraperError('network', '请求页面错误')
    }
    const detailHtml = await getPage(detailUrl, lookupOptions.signal)
    return parseInfo(detailHtml, {
      detailUrl,
      searchUrl,
      expectedCode: strict ? avNumber : undefined,
    })
  }

  async function getInfo(avNumber: string, signal?: AbortSignal): Promise<MovieSourceResult | undefined> {
    const cached = await getInfoByCache(avNumber)
    if (cached)
      return cached

    const info = await getInfoByAvNumber(avNumber, { signal })
    if (info && options.cache)
      void options.cache.set(getJavDBCacheKey(baseUrl, avNumber), info)
    return info
  }

  async function getReviews(movieId: string, page: number, signal: AbortSignal): Promise<MovieCommentPage> {
    const timestamp = Math.floor(Date.now() / 1000)
    const signature = md5(`${timestamp}${APP_SIGNATURE_SALT}`)
    const response = await options.transport(`${API_BASE}/movies/${encodeURIComponent(movieId)}/reviews`, {
      method: 'GET',
      credentials: 'omit',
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

  async function lookup(query: ProviderLookupQuery, lookupOptions: ProviderLookupOptions): Promise<MovieSourceResult | undefined> {
    if (!query.code)
      return undefined
    if (lookupOptions.strict)
      return getInfoByAvNumber(query.code, lookupOptions)
    return getInfo(query.code, lookupOptions.signal)
  }

  return {
    id: 'JavDB',
    baseUrl,
    lookup,
    getCached: getInfoByCache,
    getInfo,
    getInfoByCache,
    getInfoByAvNumber,
    getDetailUrl,
    parseInfo,
    testConnection,
    getSearchUrl,
    getMovieId,
    getReviews,
    confirmMissingAvatar,
  }
}
