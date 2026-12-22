import type { LibraryScrapeOutcome, LibraryScrapePort, LibraryScrapeRequest } from '@115master/media-library/legacy'
import type { MovieSourceId, ScrapableMediaCategory } from '@115master/movie-source'
import { getEffectiveCategorySources, getMovieSourceMeta } from '@115master/movie-source'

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

/**
 * 本地演示模式（dev:mock）专用的离线影库刮削适配器：
 * 100% 离线、零外网请求、遵循当前分类源顺序并支持构建中/暂停态动态调序与前台抢占验证。
 */
export function createMonkeyScrapePort(): LibraryScrapePort {
  return {
    getSourceHealth() {
      return []
    },

    async scrape(req: LibraryScrapeRequest): Promise<LibraryScrapeOutcome> {
      const startedAt = Date.now()
      const { file, policy, priority, signal } = req
      const delayMs = priority === 'P0' ? 120 : 220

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

      const id = file.parsedIdentity
      const category = id.category
      if (!isScrapableCategory(category)) {
        return {
          status: 'unmatched',
          failureReason: '未识别出影片名称或番号',
          elapsedMs: Date.now() - startedAt,
        }
      }

      const enabledSet = new Set<MovieSourceId>(policy.enabledSources)
      const ordered = getEffectiveCategorySources(category, policy.categoryOrders, enabledSet)
      const firstSource = ordered[0]
      if (!firstSource) {
        return {
          status: 'unmatched',
          failureReason: '未启用可用在线来源',
          elapsedMs: Date.now() - startedAt,
        }
      }

      const sourceName = getMovieSourceMeta(firstSource).name
      const lower = file.fileName.toLowerCase()

      // 模拟一个依赖调序/重试才能命中的示例条目（用于演示失败筛选与调序自动重试）
      if (lower.includes('本地演示') && firstSource === 'Douban') {
        return {
          status: 'failed',
          matchedSource: sourceName,
          failureReason: '来源限流冷却中',
          elapsedMs: Date.now() - startedAt,
        }
      }

      // 模拟一个确定未命中的演示视频样本
      if (lower.includes('180p') || lower.includes('test-clip') || lower.endsWith('.mov')) {
        return {
          status: 'unmatched',
          failureReason: '无命中来源',
          elapsedMs: Date.now() - startedAt,
        }
      }

      const title = id.category === 'jav_code'
        ? `${id.javCode} 本地演示影片信息`
        : id.title || file.fileName.replace(/\.[^.]+$/, '')
      const hash = [...file.fid].reduce((acc, ch) => acc + ch.charCodeAt(0), 0)
      const poster = localUrl(MOCK_POSTERS[hash % MOCK_POSTERS.length]!)
      const backdrop = localUrl(MOCK_STILLS[hash % MOCK_STILLS.length]!)
      const uniqueIds = id.category === 'jav_code'
        ? [{ type: 'jav', value: id.javCode || 'DEMO-001', default: true }]
        : [{ type: 'douban', value: `mock_${file.fid}`, default: true }]

      return {
        status: 'matched',
        matchedSource: sourceName,
        elapsedMs: Date.now() - startedAt,
        result: {
          provider: {
            id: firstSource,
            name: sourceName,
            baseUrl: typeof location === 'undefined' ? 'http://localhost' : location.origin,
          },
          sources: [sourceName],
          movie: {
            title,
            year: String(id.year ?? 2026),
            premiered: `${id.year ?? 2026}-06-15`,
            runtime: Math.max(1, Math.round((file.videoDurationSec ?? 5400) / 60)),
            plot: `${title} 是一部用于验证本地影库与 Space 长廊即时呈现的虚构示例影片，包含海报、剧照、评分与演职员元数据。`,
            genres: [{ name: id.category === 'tv_episode' ? '剧集' : '剧情' }, { name: '科幻' }],
            directors: [{ name: '林野' }],
            actors: [
              { name: '周野', role: '主角', order: 0, thumb: localUrl('/mock-assets/avatar.svg') },
              { name: '林栖', role: '搭档', order: 1, thumb: localUrl('/mock-assets/avatar.svg') },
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
