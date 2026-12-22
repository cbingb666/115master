import type { LibraryScrapeOutcome, LibraryScrapePort, LibraryScrapeRequest } from '@115master/media-library/legacy'
import type { MovieSourceId, MovieSourceResult, ScrapableMediaCategory } from '@115master/movie-source'
import { toNumericScrapePriority } from '@115master/media-library/legacy'
import {
  createSourceCircuitBreaker,
  createSourceRateLimiterPool,
  DEFAULT_HARD_DEADLINE_MS,
  DEFAULT_HEDGE_DELAY_MS,
  DEFAULT_MOVIE_SOURCE_ORDER,
  getEffectiveCategorySources,
  getMovieSourceMeta,
  isScraperError,
  runHedgedCandidates,
  ScraperError,
} from '@115master/movie-source'
import { hostMovieService, monkeyMovieConfigPort } from '@/adapters/movieSource'

function isScrapableCategory(category: string): category is ScrapableMediaCategory {
  return category === 'movie' || category === 'tv_episode' || category === 'anime' || category === 'jav_code'
}

function formatScrapeFailureReason(sourceId: MovieSourceId | undefined, error: unknown): string {
  const sourceName = sourceId ? getMovieSourceMeta(sourceId).name : ''
  if (isScraperError(error)) {
    if (error.code === 'rate_limited')
      return `${sourceName || '数据源'}限流冷却中`
    if (error.code === 'challenge')
      return `${sourceName || '数据源'}触发风控冷却`
    if (error.code === 'unauthorized')
      return `${sourceName || '数据源'}凭据无效`
    if (error.code === 'network')
      return '网络连接失败'
  }
  if (error instanceof DOMException && error.name === 'TimeoutError')
    return '超时 5s'
  if (error instanceof Error && /timeout|超时/i.test(error.message))
    return '超时 5s'
  return '查询未能完成'
}

function isDoubanRiskError(error: unknown): boolean {
  if (isScraperError(error)) {
    return error.code === 'rate_limited'
      || error.code === 'challenge'
      || error.httpStatus === 403
      || error.httpStatus === 418
      || error.httpStatus === 429
      || error.httpStatus === 302
  }
  const err = error as { status?: number, httpStatus?: number } | undefined
  const status = err?.status ?? err?.httpStatus
  return status === 403 || status === 418 || status === 429 || status === 302
}

/**
 * 宿主影库刮削端口：
 * 复用 `@115master/movie-source` 的 `hostMovieService`、分源限流桶、半开熔断与 ≤5s 阶梯对冲编排，
 * 并对后台 P3 豆瓣施加保守保护（单并发 + 首撞风控立即熔断切 JustWatch）。
 */
export function createMonkeyScrapePort(): LibraryScrapePort {
  const rateLimiter = createSourceRateLimiterPool()
  const circuitBreaker = createSourceCircuitBreaker()

  return {
    getSourceHealth() {
      return circuitBreaker.getAllHealth(DEFAULT_MOVIE_SOURCE_ORDER)
    },

    async scrape(req: LibraryScrapeRequest): Promise<LibraryScrapeOutcome> {
      const startedAt = Date.now()
      const { file, policy, priority, signal, backgroundConservative } = req
      const category = file.parsedIdentity.category
      if (!isScrapableCategory(category)) {
        return {
          status: 'unmatched',
          failureReason: '未识别出影片名称或番号',
          elapsedMs: 0,
        }
      }

      const enabledSet = new Set<MovieSourceId>(policy.enabledSources)
      const orderedIds = getEffectiveCategorySources(category, policy.categoryOrders, enabledSet)
      if (!orderedIds.length) {
        return {
          status: 'unmatched',
          failureReason: '未启用可用在线来源',
          elapsedMs: Date.now() - startedAt,
        }
      }

      const baseIdentity = hostMovieService.identify({
        filename: file.fileName,
        parentDirNames: req.parentDirNames,
      })
      /** 若 IndexEngine 已在建库时融合父目录解析出有效片名，优先保留更完整的 parsedIdentity */
      const effectiveIdentity = (!baseIdentity.parsed.title && file.parsedIdentity.title)
        ? { ...baseIdentity, parsed: file.parsedIdentity }
        : baseIdentity

      const plan = hostMovieService.planSingleLookup(
        {
          filename: file.fileName,
          parentDirNames: req.parentDirNames,
          identity: effectiveIdentity,
          size: file.sizeBytes,
          fileKey: file.pickCode,
          duration: file.videoDurationSec,
        },
        {
          categoryOrders: policy.categoryOrders,
          enabledSources: enabledSet,
          configSnapshot: monkeyMovieConfigPort.getSnapshot(),
          allowTmdb: enabledSet.has('TMDB'),
        },
      )

      const entryById = new Map(plan.sources.map(entry => [entry.id, entry]))
      const numericPriority = toNumericScrapePriority(priority)

      const candidates = orderedIds
        .filter((id) => {
          if (!entryById.has(id))
            return false
          if (
            id === 'AniList'
            && file.parsedIdentity.title
            && /^[\u4E00-\u9FFF\s\d·：:《》-]+$/.test(file.parsedIdentity.title)
            && !file.parsedIdentity.altTitle
          ) {
            return false
          }
          return true
        })
        .map((id) => {
          const entry = entryById.get(id)!
          return {
            id,
            run: async (candidateSignal: AbortSignal): Promise<MovieSourceResult | undefined> => {
              try {
                return await entry.load(candidateSignal)
              }
              catch (error) {
                // 后台 P3 豆瓣首撞风控即转成标准 challenge 触发熔断自动切 JustWatch
                if (id === 'Douban' && backgroundConservative && isDoubanRiskError(error) && !isScraperError(error)) {
                  throw new ScraperError('challenge', '豆瓣触发风控冷却', {
                    httpStatus: 418,
                    kind: 'verification',
                    cause: error,
                  })
                }
                throw error
              }
            },
          }
        })

      if (!candidates.length) {
        return {
          status: 'unmatched',
          failureReason: '无命中来源',
          elapsedMs: Date.now() - startedAt,
        }
      }

      const run = await runHedgedCandidates<MovieSourceResult>({
        candidates,
        hardDeadlineMs: DEFAULT_HARD_DEADLINE_MS,
        hedgeDelayMs: backgroundConservative ? DEFAULT_HARD_DEADLINE_MS : DEFAULT_HEDGE_DELAY_MS,
        priority: numericPriority,
        signal,
        rateLimiter,
        circuitBreaker,
        isAccepted: value => Boolean(value?.movie?.title),
      })

      const elapsedMs = run.elapsedMs ?? (Date.now() - startedAt)
      const winner = run.value && run.sourceId
        ? { value: run.value, sourceId: run.sourceId }
        : run.fallback
      if (winner) {
        return {
          status: 'matched',
          result: winner.value,
          matchedSource: getMovieSourceMeta(winner.sourceId).name,
          elapsedMs,
        }
      }

      if (run.allSkippedCooldown) {
        let earliestRetryAt: number | undefined
        for (const id of orderedIds) {
          const until = circuitBreaker.getCooldownUntil(id)
          if (until !== undefined && (earliestRetryAt === undefined || until < earliestRetryAt))
            earliestRetryAt = until
        }
        return {
          status: 'failed',
          matchedSource: orderedIds[0] ? getMovieSourceMeta(orderedIds[0]).name : undefined,
          failureReason: '来源冷却中，稍后重试',
          allSourcesCooldown: true,
          ...(earliestRetryAt !== undefined ? { retryAt: earliestRetryAt } : {}),
          elapsedMs,
        }
      }

      if (run.timedOut) {
        return {
          status: 'failed',
          matchedSource: run.firstError?.sourceId ? getMovieSourceMeta(run.firstError.sourceId).name : undefined,
          failureReason: '超时 5s',
          elapsedMs,
        }
      }

      if (run.firstError) {
        return {
          status: 'failed',
          matchedSource: getMovieSourceMeta(run.firstError.sourceId).name,
          failureReason: formatScrapeFailureReason(run.firstError.sourceId, run.firstError.error),
          elapsedMs,
        }
      }

      return {
        status: 'unmatched',
        failureReason: '无命中来源',
        elapsedMs,
      }
    },
  }
}
