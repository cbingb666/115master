import type { MovieSourceResult, MovieTransport } from '@115master/movie-source'
import { createLibreDmmClient, getMemberFlowPolicy, isScraperError, libreDmmCode, ScraperError } from '@115master/movie-source'
import { dataCache } from '@/utils/cache'

const LOCK = '115master:libredmm:lookup'
const STORAGE = '115master:libredmm:gate'
const CACHE = 'libredmm-work-v1'
const DAY = 86_400_000
const MIN_DISPATCH_INTERVAL = 5_050
const flow = getMemberFlowPolicy('LibreDMM')

// All network callers in the MASTER origin, including other tabs, use this lock.
interface GateState {
  nextAt: number
  retryAt?: number
  code?: 'challenge' | 'rate_limited' | 'network'
  failures?: number
}

interface CachedWork {
  checkedAt: number
  result?: MovieSourceResult
}

function readGate(): GateState {
  const stored: unknown = JSON.parse(localStorage.getItem(STORAGE) ?? 'null')
  if (!stored || typeof stored !== 'object' || !('nextAt' in stored) || !Number.isFinite(stored.nextAt))
    return { nextAt: 0 }
  return stored as GateState
}

function writeGate(state: GateState) {
  localStorage.setItem(STORAGE, JSON.stringify(state))
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel)
      resolve()
    }, ms)
    function cancel() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', cancel, { once: true })
  })
}

export function createHostLibreDmmClient(transport: MovieTransport) {
  const base = createLibreDmmClient(transport)

  async function lookup(code: string, signal: AbortSignal, refresh?: boolean) {
    const requestedAt = Date.now()
    const getCached = async () => {
      const cached = await dataCache.get<CachedWork>(CACHE, code)
      signal.throwIfAborted()
      return cached && (!refresh || cached.checkedAt >= requestedAt) ? cached : undefined
    }
    const cached = await getCached()
    if (cached)
      return cached.result
    if (!navigator.locks)
      throw new ScraperError('network', '此浏览器无法协调 LibreDMM 跨标签页访问')

    return navigator.locks.request(LOCK, { signal }, async () => {
      const shared = await getCached()
      if (shared)
        return shared.result
      const gate = readGate()
      if (gate.retryAt && gate.retryAt > Date.now())
        throw new ScraperError(gate.code ?? 'network', 'LibreDMM 冷却中', { retryAt: gate.retryAt })
      if (gate.nextAt > Date.now())
        await wait(gate.nextAt - Date.now(), signal)
      signal.throwIfAborted()
      const nextAt = Date.now() + MIN_DISPATCH_INTERVAL
      writeGate({ nextAt, failures: gate.failures })
      const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(flow.timeout.requestBudgetMs)])
      let result: MovieSourceResult | undefined
      try {
        result = await base.lookup({ code }, { signal: requestSignal })
        requestSignal.throwIfAborted()
      }
      catch (error) {
        if (signal.aborted)
          throw signal.reason
        const failure = isScraperError(error) ? error : undefined
        const kind = failure?.code === 'challenge' || failure?.code === 'unauthorized'
          ? 'challenge'
          : failure?.code === 'rate_limited' ? 'rate_limited' : 'network'
        const failures = Math.min((gate.failures ?? 0) + 1, 5)
        const delay = kind === 'challenge' ? 15 * 60_000 : kind === 'rate_limited' ? 60_000 : 15_000 * 2 ** (failures - 1)
        const retryAt = Math.max(Date.now() + delay, failure?.retryAt ?? 0)
        writeGate({ nextAt, retryAt, code: kind, failures })
        throw new ScraperError(kind, 'LibreDMM 暂时不可用', { retryAt, httpStatus: failure?.httpStatus, kind: failure?.kind })
      }
      writeGate({ nextAt })
      /** Keep the previous successful response if an explicit refresh returns no match. */
      const previous = result ? undefined : await dataCache.get<CachedWork>(CACHE, code)
      if (!previous?.result) {
        const ttlMs = result?.movie.ratings?.length ? 7 * DAY : result ? DAY : 30 * 60_000
        await dataCache.set<CachedWork>(CACHE, code, { checkedAt: Date.now(), result }, { ttlMs })
      }
      signal.throwIfAborted()
      return result
    })
  }

  return {
    ...base,
    lookup(query: Parameters<typeof base.lookup>[0], options: Parameters<typeof base.lookup>[1]) {
      const code = libreDmmCode(query.code)
      return code ? lookup(code, options.signal, options.retry) : Promise.resolve(undefined)
    },
    async getCached(raw: string) {
      const code = libreDmmCode(raw)
      return code ? (await dataCache.get<CachedWork>(CACHE, code))?.result : undefined
    },
    async testConnection(signal: AbortSignal) {
      return Boolean(await lookup('SSIS-001', signal))
    },
  }
}
