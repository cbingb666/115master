import type { HtmlDocumentParser, MovieCachePort, MovieSourceResult, MovieTransport } from '../../model/types.ts'
import type { OriginChallengeGuard } from '../../orchestrator/challengeGuard.ts'
import type { MovieSourceProvider, ProviderLookupOptions, ProviderLookupQuery } from '../types.ts'
import { ScraperError } from '../../model/errors.ts'
import { DEFAULT_JAV_ORIGINS } from '../../registry/index.ts'
import { parseHtml } from '../shared.ts'
import { parseJavBusHtml } from './parser.ts'

export interface JavBusClientOptions {
  baseUrl?: string
  transport: MovieTransport
  cache?: MovieCachePort<MovieSourceResult>
  allowRedirect?: boolean
  includeMicrodata?: boolean
  challengeGuard?: OriginChallengeGuard
  parseHtml?: HtmlDocumentParser
}

export function getJavBusCacheKey(baseUrl: string, avNumber: string): string {
  return baseUrl === DEFAULT_JAV_ORIGINS.JavBus
    ? `JavBus:${avNumber}`
    : JSON.stringify(['JavBus', baseUrl, avNumber])
}

export function getJavBusSearchUrl(baseUrl: string, avNumber: string): string {
  return new URL(`/search/${encodeURIComponent(avNumber)}`, baseUrl).href
}

export function getJavBusDetailUrl(baseUrl: string, avNumber: string): string {
  return new URL(`/${encodeURIComponent(avNumber)}`, baseUrl).href
}

export function createJavBusClient(options: JavBusClientOptions): Omit<MovieSourceProvider, 'testConnection'> & {
  getInfo: (avNumber: string, signal?: AbortSignal) => Promise<MovieSourceResult | undefined>
  getInfoByCache: (avNumber: string) => Promise<MovieSourceResult | undefined>
  getInfoByAvNumber: (avNumber: string, lookupOptions?: Partial<ProviderLookupOptions>) => Promise<MovieSourceResult | undefined>
  parseInfo: (html: string, urls?: { detailUrl?: string, searchUrl?: string, expectedCode?: string }) => MovieSourceResult | undefined
  testConnection: (signal: AbortSignal) => Promise<boolean>
  getSearchUrl: (avNumber: string) => string
} {
  const baseUrl = options.baseUrl ?? DEFAULT_JAV_ORIGINS.JavBus
  const allowRedirect = options.allowRedirect ?? true
  const includeMicrodata = options.includeMicrodata ?? true

  function getSearchUrl(avNumber: string) {
    return getJavBusSearchUrl(baseUrl, avNumber)
  }

  function parseInfo(html: string, urls: { detailUrl?: string, searchUrl?: string, expectedCode?: string } = {}) {
    return parseJavBusHtml(html, {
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
      return Boolean(dom.querySelector('a.movie-box[href]'))
    }
    catch {
      return false
    }
  }

  async function getInfoByCache(avNumber: string): Promise<MovieSourceResult | undefined> {
    if (!options.cache)
      return undefined
    return options.cache.get(getJavBusCacheKey(baseUrl, avNumber))
  }

  async function fetchDetailHtml(detailUrl: string, signal?: AbortSignal, strict = false, retry = false): Promise<string | undefined> {
    const run = async () => {
      const response = await options.transport(detailUrl, {
        method: 'GET',
        credentials: 'omit',
        redirect: allowRedirect ? 'follow' : 'manual',
        signal,
      })
      if (response.status === 404) {
        options.challengeGuard?.markAllowed(baseUrl)
        if (strict)
          return undefined
        throw new ScraperError('not_found', '未找到番号', { httpStatus: 404 })
      }
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location') ?? undefined
        if (options.challengeGuard?.isVerificationRedirect('JavBus', baseUrl, detailUrl, location))
          throw options.challengeGuard.markBlocked(baseUrl)
        throw new ScraperError('network', '服务器返回重定向，长廊不跟随跳转', {
          httpStatus: response.status,
          reason: '服务器返回重定向，长廊不跟随跳转',
          kind: 'redirect',
        })
      }
      if (response.status !== 200)
        throw new ScraperError('network', '请求页面错误', { httpStatus: response.status })

      options.challengeGuard?.markAllowed(baseUrl)
      return response.text()
    }

    if (options.challengeGuard) {
      return options.challengeGuard.run('JavBus', baseUrl, { signal, retry }, run)
    }
    return run()
  }

  async function getInfoByAvNumber(
    avNumber: string,
    lookupOptions: Partial<ProviderLookupOptions> = {},
  ): Promise<MovieSourceResult | undefined> {
    const detailUrl = getJavBusDetailUrl(baseUrl, avNumber)
    const searchUrl = getSearchUrl(avNumber)
    const html = await fetchDetailHtml(detailUrl, lookupOptions.signal, Boolean(lookupOptions.strict), Boolean(lookupOptions.retry))
    if (html === undefined)
      return undefined
    return parseInfo(html, {
      detailUrl,
      searchUrl,
      expectedCode: lookupOptions.strict ? avNumber : undefined,
    })
  }

  async function getInfo(avNumber: string, signal?: AbortSignal): Promise<MovieSourceResult | undefined> {
    const cached = await getInfoByCache(avNumber)
    if (cached)
      return cached

    const info = await getInfoByAvNumber(avNumber, { signal })
    if (info && options.cache)
      void options.cache.set(getJavBusCacheKey(baseUrl, avNumber), info)
    return info
  }

  async function lookup(query: ProviderLookupQuery, lookupOptions: ProviderLookupOptions): Promise<MovieSourceResult | undefined> {
    if (!query.code)
      return undefined
    if (lookupOptions.strict)
      return getInfoByAvNumber(query.code, lookupOptions)
    return getInfo(query.code, lookupOptions.signal)
  }

  return {
    id: 'JavBus',
    baseUrl,
    lookup,
    getCached: getInfoByCache,
    getInfo,
    getInfoByCache,
    getInfoByAvNumber,
    parseInfo,
    testConnection,
    getSearchUrl,
  }
}
