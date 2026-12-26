import type { KeyValueCache, MovieTransport } from '../model/types.ts'
import type { SourceCircuitBreaker } from '../orchestrator/circuitBreaker.ts'
import type { IdentityFlowId } from '../orchestrator/flowPolicy.ts'
import type { SourceRateLimiterPool } from '../orchestrator/sourcePool.ts'
import type { MediaLookupQuery } from '../providers/types.ts'
import type { AnimeIndex, AnimeIndexSource } from './animeIndex.ts'
import type { WikidataEvidence } from './wikidata.ts'
import { MOVIE_CACHE_NAMESPACE } from '../cache/keys.ts'
import { createMemoryKeyValueCache } from '../cache/memory.ts'
import { ScraperError } from '../model/errors.ts'
import { untilAbort } from '../orchestrator/challengeGuard.ts'
import { isLowInformationTitle, normalizeTitleForMatch, toProviderHttpError } from '../providers/matching.ts'
import { createPauseableClock } from '../service/clock.ts'
import { createAnimeIndex, lookupAnimeIds, parseAnimeIndexSnapshot } from './animeIndex.ts'
import { lookupWikidata } from './wikidata.ts'

export interface AnimeIndexDownload {
  source: AnimeIndexSource
  version: string
  load: (signal: AbortSignal) => Promise<unknown>
}

export interface TitleIdentityOptions {
  wikidata?: boolean
  animeIndexes?: readonly AnimeIndexDownload[]
}

const INDEX_NAMESPACE = 'anime-title-index-v1'
const DAY_MS = 86_400_000

export function createTitleIdentityResolver(options: TitleIdentityOptions & {
  rateLimiter: SourceRateLimiterPool
  circuitBreaker: SourceCircuitBreaker
  transport: MovieTransport
  userAgent?: string
  cache?: KeyValueCache
  now: () => number
}) {
  const { rateLimiter, circuitBreaker, now } = options
  const cache = options.cache ?? createMemoryKeyValueCache({ now })
  const clock = createPauseableClock({ now, createTimeoutError: () => new DOMException('Title identity request timed out', 'TimeoutError') })
  const indexes = new Map<AnimeIndexSource, AnimeIndex>()
  const disposal = new AbortController()
  const wikiInFlight = new Map<string, {
    controller: AbortController
    promise: Promise<WikidataEvidence | null | undefined>
    subscribers: number
  }>()
  let refresh: Promise<void> | undefined
  let refreshAfter = 0

  async function run<T>(id: IdentityFlowId, signal: AbortSignal, execute: (signal: AbortSignal, pace: <R>(fn: () => Promise<R>) => Promise<R>) => Promise<T>) {
    if (!rateLimiter.isIdle(id) || !circuitBreaker.canAttempt(id))
      return undefined
    return rateLimiter.schedule(id, async (_, context) => {
      if (!circuitBreaker.canAttempt(id))
        return undefined
      const flow = rateLimiter.getFlowPolicy(id)
      signal.throwIfAborted()
      circuitBreaker.beginAttempt(id)
      const started = now()
      try {
        const value = await clock.within(started + flow.timeout.requestBudgetMs, signal, active => execute(active, fn => context ? context.paceHttp(fn, active) : fn()))
        circuitBreaker.recordSuccess(id, now() - started)
        return value
      }
      catch (error) {
        if (signal.aborted) {
          circuitBreaker.recordFailure(id, new ScraperError('queue_timeout'))
        }
        else {
          circuitBreaker.recordFailure(id, error)
          // The scheduler's penalty preserves Retry-After beyond the breaker's clamp.
          if (error instanceof ScraperError && error.retryAt !== undefined)
            rateLimiter.penalize(id, error.retryAt)
        }
        throw error
      }
    }, { signal, priority: 3 })
  }

  async function refreshIndexes(): Promise<void> {
    if (refresh || now() < refreshAfter || disposal.signal.aborted)
      return refresh
    refresh = (async () => {
      const downloads = options.animeIndexes ?? []
      // Restore all usable snapshots before trying any network update.
      for (const { source } of downloads) {
        if (indexes.has(source))
          continue
        try {
          const stored = await cache.getEntry<unknown>(INDEX_NAMESPACE, source, { includeExpired: true })
          if (stored?.value) {
            const snapshot = await parseAnimeIndexSnapshot(stored.value, source, disposal.signal)
            const index = await createAnimeIndex(snapshot, disposal.signal)
            disposal.signal.throwIfAborted()
            indexes.set(source, index)
          }
        }
        catch {}
      }
      for (const { source, version, load } of downloads) {
        if (indexes.get(source)?.version === version || disposal.signal.aborted)
          continue
        try {
          const snapshot = await run(`identity:${source}`, disposal.signal, async (signal, pace) => {
            const result = await parseAnimeIndexSnapshot(await pace(() => load(signal)), source, signal)
            if (result.version !== version)
              throw new Error('Unexpected anime index version')
            return result
          })
          if (snapshot && !disposal.signal.aborted) {
            const index = await createAnimeIndex(snapshot, disposal.signal)
            await cache.set(INDEX_NAMESPACE, source, snapshot, { ttlMs: 365 * DAY_MS })
            if (!disposal.signal.aborted)
              indexes.set(source, index)
          }
        }
        catch {}
      }
    })().finally(() => {
      refresh = undefined
      refreshAfter = now() + 60_000
    })
    return refresh
  }

  async function resolveWikidata(query: MediaLookupQuery, signal: AbortSignal) {
    if (!options.wikidata || query.category === 'anime' || query.year === undefined || query.explicitIds || isLowInformationTitle(query.title))
      return undefined
    const key = `wikidata-title-v1|${JSON.stringify([query.category, normalizeTitleForMatch(query.title), query.year])}`
    const callerSignal = AbortSignal.any([signal, disposal.signal])
    callerSignal.throwIfAborted()
    let entry = wikiInFlight.get(key)
    if (!entry || entry.controller.signal.aborted) {
      const controller = new AbortController()
      const promise = fetchWikidata(key, query, controller.signal).finally(() => {
        if (wikiInFlight.get(key)?.controller === controller)
          wikiInFlight.delete(key)
      })
      entry = { controller, promise, subscribers: 0 }
      wikiInFlight.set(key, entry)
    }
    entry.subscribers++
    try {
      return (await untilAbort(entry.promise, callerSignal)) ?? undefined
    }
    finally {
      if (--entry.subscribers === 0 && wikiInFlight.get(key) === entry)
        entry.controller.abort(callerSignal.reason)
    }
  }

  async function fetchWikidata(key: string, query: MediaLookupQuery, signal: AbortSignal) {
    return cache.cachedFetch(MOVIE_CACHE_NAMESPACE, key, async () => {
      const result = await run('identity:wikidata', signal, async (active, pace) => {
        const evidence = await lookupWikidata(query, url => pace(async () => {
          const response = await options.transport(url, {
            headers: {
              'Accept': 'application/json',
              'Api-User-Agent': options.userAgent ?? '115Master/1.0 (https://github.com/cbingb666/115master)',
            },
            credentials: 'omit',
            redirect: 'error',
            timeout: rateLimiter.getFlowPolicy('identity:wikidata').timeout.requestBudgetMs,
            signal: active,
          })
          if (!response.ok)
            throw toProviderHttpError('Wikidata', response, { now: now() })
          const data: unknown = await response.json()
          if (data && typeof data === 'object' && 'error' in data) {
            const lag = data.error && typeof data.error === 'object' && 'code' in data.error && data.error.code === 'maxlag'
            if (lag)
              throw new ScraperError('rate_limited', 'Wikidata maxlag', { retryAt: now() + 60_000 })
            throw new ScraperError('invalid_data', 'Wikidata API error')
          }
          return data
        }))
        return evidence ?? null
      })
      if (result === undefined)
        throw new ScraperError('queue_timeout', 'Wikidata is busy or cooling down')
      return result
    }, {
      ttlMs: 7 * DAY_MS,
      negativeTtlMs: 60 * 60_000,
      isNegative: value => value === null,
      signal,
    })
  }

  return {
    resolveAnime: (query: MediaLookupQuery) => lookupAnimeIds([...indexes.values()], query),
    refreshIndexes,
    resolveWikidata,
    dispose: () => disposal.abort(),
  }
}
