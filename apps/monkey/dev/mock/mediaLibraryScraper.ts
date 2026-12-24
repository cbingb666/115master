import type {
  MovieSourceId,
  ScrapableMediaCategory,
  ScrapeOneRequest,
  ScrapeOutcome,
  ScraperEngine,
} from '@115master/movie-source'
import {
  decodeNfoDocument,
  DEFAULT_JAV_ORIGINS,
  DEFAULT_MOVIE_SOURCE_ORDER,
  getEffectiveCategorySources,
  getMovieSourceMeta,
  parseNfo,
} from '@115master/movie-source'
import { hostCircuitBreaker } from '@/adapters/movieSource/service'

const MOCK_POSTERS = [
  '/mock-assets/tide-poster.svg',
  '/mock-assets/sample.png',
  '/mock-assets/sample.jpg',
] as const

const MOCK_STILLS = [
  '/mock-assets/tide-fanart.svg',
  '/mock-assets/sample.jpg',
  '/mock-assets/sample.webp',
] as const

function localUrl(path: string): string {
  return typeof location === 'undefined' ? `http://localhost${path}` : new URL(path, location.href).href
}

function isScrapableCategory(category: string): category is ScrapableMediaCategory {
  return category === 'movie' || category === 'tv_episode' || category === 'anime' || category === 'jav_code'
}

function hashText(text: string): number {
  let hash = 0
  for (let i = 0; i < text.length; i += 1)
    hash = ((hash * 31) + text.charCodeAt(i)) >>> 0
  return hash
}

export function createMockScraperEngine(): ScraperEngine {
  const localNfoHelpers = {
    parseNfo: (raw: string) => parseNfo(raw),
    decodeNfoDocument: (bytes: Uint8Array, contentType?: string) => decodeNfoDocument(bytes, contentType),
  }

  return {
    getSourceHealth() {
      return hostCircuitBreaker.getAllHealth(DEFAULT_MOVIE_SOURCE_ORDER)
    },

    parseNfo: (raw: string) => parseNfo(raw),

    dispose() {},

    async scrapeOne(req: ScrapeOneRequest): Promise<ScrapeOutcome> {
      const startedAt = Date.now()
      const { input, policy, priority, signal } = req
      signal.throwIfAborted()

      if (policy.nfoEnabled && input.loadLocalNfo) {
        const localMovie = await input.loadLocalNfo(signal, localNfoHelpers)
        signal.throwIfAborted()
        if (localMovie?.title) {
          return {
            status: 'matched',
            matchedSource: 'NFO',
            elapsedMs: Math.max(0, Date.now() - startedAt),
            result: {
              movie: localMovie,
              provider: { id: 'NFO', name: 'NFO' },
              sources: ['NFO'],
            },
          }
        }
      }

      const delayMs = priority <= 1 ? 80 : 120
      await new Promise<void>((resolve, reject) => {
        if (signal.aborted) {
          reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
          return
        }
        let timer: ReturnType<typeof setTimeout>
        const onAbort = () => {
          clearTimeout(timer)
          reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
        }
        timer = setTimeout(() => {
          signal.removeEventListener('abort', onAbort)
          resolve()
        }, delayMs)
        signal.addEventListener('abort', onAbort, { once: true })
      })

      const id = input.identity.parsed
      const category = input.identity.code || id.category === 'jav_code'
        ? 'jav_code'
        : isScrapableCategory(id.category)
          ? id.category
          : undefined
      if (!category) {
        return {
          status: 'unmatched',
          failureReason: '未识别出影片名称或番号',
          elapsedMs: Math.max(0, Date.now() - startedAt),
        }
      }

      const enabledSet = new Set<MovieSourceId>(policy.enabledSources)
      const ordered = getEffectiveCategorySources(category, policy.categoryOrders, enabledSet)
      const firstSource = ordered[0]
      if (!firstSource) {
        return {
          status: 'unmatched',
          failureReason: '未启用可用在线来源',
          elapsedMs: Math.max(0, Date.now() - startedAt),
        }
      }

      const sourceName = getMovieSourceMeta(firstSource).name
      const lower = input.fileName.toLowerCase()

      if (lower.includes('180p') || lower.includes('test-clip')) {
        return {
          status: 'unmatched',
          failureReason: '无命中来源',
          elapsedMs: Math.max(0, Date.now() - startedAt),
        }
      }

      const javCode = input.identity.code ?? id.javCode
      const title = category === 'jav_code'
        ? `${javCode} 本地演示影片信息`
        : id.title || input.fileName.replace(/\.[^.]+$/, '')
      const hash = hashText(`${input.fileName}:${input.sizeBytes ?? 0}`)
      const poster = localUrl(MOCK_POSTERS[hash % MOCK_POSTERS.length]!)
      const backdrop = localUrl(MOCK_STILLS[hash % MOCK_STILLS.length]!)
      const origin = typeof location === 'undefined' ? 'http://localhost' : location.origin
      const displayCode = javCode || 'DEMO-001'
      const uniqueIds = category === 'jav_code'
        ? [{ type: 'jav', value: displayCode, default: true }]
        : [{ type: 'douban', value: `mock_${hash}`, default: true }]
      /** 补齐来源详情地址，使本地影库记录与在线客户端的评论/原始链接能力保持一致。 */
      const detailUrl = category === 'jav_code'
        ? firstSource === 'JavBus'
          ? `${DEFAULT_JAV_ORIGINS.JavBus}/${encodeURIComponent(displayCode)}`
          : `${DEFAULT_JAV_ORIGINS.JavDB}/v/mock-${displayCode.toLowerCase()}`
        : undefined

      return {
        status: 'matched',
        matchedSource: firstSource,
        elapsedMs: Math.max(0, Date.now() - startedAt),
        result: {
          provider: {
            id: firstSource,
            name: sourceName,
            baseUrl: origin,
            ...(detailUrl ? { detailUrl } : {}),
          },
          sources: [sourceName],
          movie: {
            title,
            year: String(id.year ?? 2026),
            premiered: `${id.year ?? 2026}-06-15`,
            runtime: Math.max(1, Math.round((input.durationSec ?? 5400) / 60)),
            plot: `${title} 是一部用于验证本地影库与播放页零网络即时复用的虚构示例影片，包含海报、剧照、评分与演职员元数据。`,
            genres: [{ name: category === 'tv_episode' ? '剧集' : '剧情' }, { name: '科幻' }],
            directors: [{ name: '林野' }],
            actors: [
              { name: '周野', role: '主角', order: 0, thumb: localUrl('/mock-assets/avatar.svg') },
              { name: '林夏', role: '主角', order: 1, thumb: localUrl('/mock-assets/avatar.svg') },
              { name: '林栖', role: '搭档', order: 2, thumb: localUrl('/mock-assets/avatar.svg') },
            ],
            ratings: [{ name: sourceName, value: 8.7, max: 10, votes: 18420, default: true }],
            uniqueIds,
            art: {
              poster: { url: poster },
              landscape: { url: backdrop },
              fanart: MOCK_STILLS.map(src => ({ url: localUrl(src), preview: localUrl(src) })),
            },
          },
        },
      }
    },
  }
}

export const hostScraperEngine = createMockScraperEngine()
