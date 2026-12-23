#!/usr/bin/env node
/**
 * 实时刮削吞吐基准（访问真实来源，禁止在 CI 中运行）。
 *
 * 通过真实的 MediaLibrary 调度器 + ScraperEngine + fetch 传输层跑固定唯一键样本，
 * 输出每轮 JSON：完成墙钟、逐键查询耗时、逐源请求数/状态/耗时/并发/速率、风控状态、
 * 冷却失败、排队超时、重试计数与假超时计数。
 *
 * 用法（需先构建对应仓库的 packages）：
 *   node scripts/bench/scrape-throughput.mjs \
 *     --repo /path/to/worktree \
 *     --fixture scripts/bench/scrape-throughput.fixture.json \
 *     --label candidate-1 \
 *     --out /tmp/scrape-bench-candidate-1.json
 *
 * 仅依赖 Node 22+ 全局 fetch / Response；不读取任何凭据或 Cookie。
 */
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_REPO = path.resolve(SCRIPT_DIR, '../..')
const DEFAULT_FIXTURE = path.join(SCRIPT_DIR, 'scrape-throughput.fixture.json')
const DEFAULT_TIMEOUT_MS = 120_000
const POLL_INTERVAL_MS = 20
const USER_AGENT = '115Master/1.0 (https://github.com/cbingb666/115master)'
const RISK_STATUSES = new Set([403, 418, 429])

function parseArgs(argv) {
  const args = {
    repo: DEFAULT_REPO,
    fixture: DEFAULT_FIXTURE,
    label: `live-${new Date().toISOString()}`,
    out: undefined,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    pollMs: POLL_INTERVAL_MS,
    maxConcurrency: undefined,
    backgroundTickDelayMs: undefined,
    rawRequests: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const next = () => {
      const value = argv[i + 1]
      if (value === undefined)
        throw new Error(`missing value for ${arg}`)
      i += 1
      return value
    }
    if (arg === '--repo') {
      args.repo = path.resolve(next())
    }
    else if (arg === '--fixture') {
      args.fixture = path.resolve(next())
    }
    else if (arg === '--label') {
      args.label = next()
    }
    else if (arg === '--out') {
      args.out = path.resolve(next())
    }
    else if (arg === '--timeout-ms') {
      args.timeoutMs = Number(next())
    }
    else if (arg === '--poll-ms') {
      args.pollMs = Number(next())
    }
    else if (arg === '--max-concurrency') {
      args.maxConcurrency = Number(next())
    }
    else if (arg === '--bg-tick-ms') {
      args.backgroundTickDelayMs = Number(next())
    }
    else if (arg === '--raw-requests') {
      args.rawRequests = true
    }
    else if (arg === '--help' || arg === '-h') {
      console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0])
      process.exit(0)
    }
    else {
      throw new Error(`unknown argument: ${arg}`)
    }
  }
  return args
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function hashText(text) {
  return crypto.createHash('sha256').update(text).digest('hex')
}

function percentile(sortedValues, ratio) {
  if (!sortedValues.length)
    return 0
  const index = Math.min(sortedValues.length - 1, Math.max(0, Math.floor(sortedValues.length * ratio)))
  return sortedValues[index]
}

function classifySource(url) {
  let host = ''
  try {
    host = new URL(url).hostname.toLowerCase()
  }
  catch {
    return 'unknown'
  }
  if (host === 'movie.douban.com' || host === 'm.douban.com' || host.endsWith('.douban.com') || host === 'doubanio.com' || host.endsWith('.doubanio.com'))
    return host.endsWith('doubanio.com') ? 'DoubanImage' : 'Douban'
  if (host.includes('media-imdb') || host === 'www.imdb.com' || host.endsWith('.imdb.com'))
    return 'IMDb'
  if (host === 'api.bgm.tv' || host === 'lain.bgm.tv')
    return host === 'api.bgm.tv' ? 'Bangumi' : 'BangumiImage'
  if (host.includes('justwatch'))
    return 'JustWatch'
  if (host.includes('tvmaze'))
    return 'TVmaze'
  if (host.includes('anilist'))
    return 'AniList'
  if (host.includes('javdb'))
    return 'JavDB'
  if (host.includes('javbus'))
    return 'JavBus'
  if (host.includes('media-amazon'))
    return 'IMDbImage'
  if (host.includes('themoviedb.org') || host.includes('tmdb.org'))
    return host.startsWith('api.') ? 'TMDB' : 'TMDBImage'
  if (host.includes('stashdb') || host.includes('stash'))
    return 'StashDB'
  if (host.includes('theporndb'))
    return 'ThePornDB'
  return host
}

function createFetchTransport(requestLog, runStartedAt) {
  return async (url, init) => {
    const startMs = Date.now()
    const method = init?.method ?? 'GET'
    const timeoutMs = typeof init?.timeout === 'number' ? init.timeout : undefined
    const callerSignal = init?.signal ?? undefined
    const signals = []
    if (callerSignal)
      signals.push(callerSignal)
    if (timeoutMs !== undefined && timeoutMs > 0)
      signals.push(AbortSignal.timeout(timeoutMs))
    const signal = signals.length > 0 ? AbortSignal.any(signals) : undefined
    const fetchInit = {}
    if (init?.method !== undefined)
      fetchInit.method = init.method
    if (init?.headers !== undefined)
      fetchInit.headers = init.headers
    if (init?.body !== undefined)
      fetchInit.body = init.body
    if (init?.redirect !== undefined)
      fetchInit.redirect = init.redirect
    if (init?.credentials !== undefined)
      fetchInit.credentials = init.credentials
    if (init?.referrer !== undefined)
      fetchInit.referrer = init.referrer
    if (init?.referrerPolicy !== undefined)
      fetchInit.referrerPolicy = init.referrerPolicy
    if (init?.keepalive !== undefined)
      fetchInit.keepalive = init.keepalive
    if (init?.integrity !== undefined)
      fetchInit.integrity = init.integrity
    if (signal)
      fetchInit.signal = signal

    const source = classifySource(url)
    try {
      const response = await fetch(url, fetchInit)
      const endMs = Date.now()
      requestLog.push({
        source,
        method,
        url,
        status: response.status,
        startMs: startMs - runStartedAt,
        endMs: endMs - runStartedAt,
        durationMs: endMs - startMs,
        ...(response.headers.get('retry-after') ? { retryAfter: response.headers.get('retry-after') } : {}),
        ...(response.headers.get('location') ? { location: response.headers.get('location') } : {}),
      })
      return response
    }
    catch (error) {
      const endMs = Date.now()
      requestLog.push({
        source,
        method,
        url,
        status: 'error',
        error: error instanceof Error ? error.message : String(error),
        startMs: startMs - runStartedAt,
        endMs: endMs - runStartedAt,
        durationMs: endMs - startMs,
      })
      throw error
    }
  }
}

function summarizeRequests(requestLog) {
  const bySource = {}
  for (const req of requestLog) {
    const bucket = bySource[req.source] ?? {
      count: 0,
      statuses: {},
      riskEvents: 0,
      durationMs: [],
      startMs: Number.POSITIVE_INFINITY,
      endMs: 0,
    }
    bucket.count += 1
    const statusKey = String(req.status)
    bucket.statuses[statusKey] = (bucket.statuses[statusKey] ?? 0) + 1
    if (typeof req.status === 'number' && (RISK_STATUSES.has(req.status) || (req.status >= 300 && req.status < 400)))
      bucket.riskEvents += 1
    bucket.durationMs.push(req.durationMs)
    bucket.startMs = Math.min(bucket.startMs, req.startMs)
    bucket.endMs = Math.max(bucket.endMs, req.endMs)
    bySource[req.source] = bucket
  }

  const result = {}
  for (const [source, bucket] of Object.entries(bySource)) {
    const spans = requestLog
      .filter(req => req.source === source)
      .map(req => [req.startMs, req.endMs])
    const events = []
    for (const [start, end] of spans) {
      events.push([start, 1])
      events.push([Math.max(start, end), -1])
    }
    events.sort((a, b) => a[0] - b[0] || a[1] - b[1])
    let active = 0
    let maxConcurrency = 0
    for (const [, delta] of events) {
      active += delta
      maxConcurrency = Math.max(maxConcurrency, active)
    }
    const sorted = [...bucket.durationMs].sort((a, b) => a - b)
    const activeWindowMs = Math.max(1, bucket.endMs - bucket.startMs)
    result[source] = {
      count: bucket.count,
      statuses: bucket.statuses,
      riskEvents: bucket.riskEvents,
      durationMs: {
        sum: sorted.reduce((sum, value) => sum + value, 0),
        p50: percentile(sorted, 0.5),
        p90: percentile(sorted, 0.9),
        max: sorted[sorted.length - 1] ?? 0,
      },
      maxConcurrency,
      activeWindowMs,
      requestsPerSec: Math.round((bucket.count / activeWindowMs) * 1000 * 100) / 100,
      firstRequestMs: bucket.startMs,
      lastEndMs: bucket.endMs,
    }
  }
  return result
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const fixtureRaw = fs.readFileSync(args.fixture, 'utf8')
  const fixture = JSON.parse(fixtureRaw)
  if (!Array.isArray(fixture.keys) || fixture.keys.length === 0)
    throw new Error(`fixture has no keys: ${args.fixture}`)

  const importFromRepo = async relativePath =>
    // eslint-disable-next-line no-restricted-syntax -- 基准需按 --repo 动态加载本地已构建 dist，以对比不同 worktree 的基线/候选
    import(pathToFileURL(path.join(args.repo, relativePath)).href)
  const requireFromRepo = createRequire(path.join(args.repo, 'packages/media-library/package.json'))
  const { JSDOM } = requireFromRepo('jsdom')
  const [fileIndex, movieSource, movieSourceService, mediaLibrary] = await Promise.all([
    importFromRepo('packages/file-index/dist/index.js'),
    importFromRepo('packages/movie-source/dist/index.js'),
    importFromRepo('packages/movie-source/dist/service/index.js'),
    importFromRepo('packages/media-library/dist/index.js'),
  ])

  let gitSha = 'unknown'
  try {
    gitSha = execFileSync('git', ['-C', args.repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  }
  catch {}

  const nodeParseXml = raw => new JSDOM().window.DOMParser().parseFromString(raw, 'text/xml')
  const nodeParseHtml = html => new JSDOM(html, { contentType: 'text/html' }).window.document

  const entries = fixture.keys.map((key, index) => ({
    nativeId: `bench-${index}`,
    parentNativeId: `bench-dir-${index}`,
    name: key.fileName,
    path: ['bench-root', ...[...key.parentDirNames].reverse(), key.fileName].join('/'),
    kind: 'video',
    sizeBytes: 1_000_000_000 + index,
    modifiedAtMs: 1_760_000_000_000,
    contentHash: { algo: 'sha1', value: hashText(`${index}:${key.fileName}`) },
  }))

  const sourceId = fileIndex.createSourceId('bench', 'live-fixture')
  const fileSource = {
    sourceId,
    provider: 'local',
    capabilities: { incrementalDelta: false, recursiveListing: true, stableNativeId: true },
    async listEntries() {
      return { items: entries }
    },
  }
  const indexStore = fileIndex.createMemoryFileIndexStore()
  const indexEngine = fileIndex.createFileIndexEngine({ source: fileSource, store: indexStore, now: () => Date.now() })
  await indexEngine.syncFull({ id: 'root', sourceId, rootNativeId: 'bench-root' })

  const requestLog = []
  const lookupLog = []
  const runStartedAt = Date.now()
  const transport = createFetchTransport(requestLog, runStartedAt)
  const policy = {
    version: 1,
    nfoEnabled: true,
    enabledSources: [...movieSource.DEFAULT_KEY_FREE_MOVIE_SOURCES],
    categoryOrders: movieSource.createDefaultCategorySourceOrders(),
  }
  const rateLimiter = movieSource.createSourceRateLimiterPool()
  const circuitBreaker = movieSource.createSourceCircuitBreaker()
  const scraper = movieSource.createScraperEngine({
    config: {
      getSnapshot: () => ({
        javOrigins: movieSource.DEFAULT_JAV_ORIGINS,
        stashDB: movieSourceService.DEFAULT_STASHDB_CONFIG,
        thePornDB: movieSourceService.DEFAULT_THEPORNDB_CONFIG,
      }),
    },
    transports: { anonymous: transport, credential: transport, bounded: transport },
    cache: {
      cache: movieSource.createMemoryKeyValueCache(),
      ttlMs: 7 * 24 * 60 * 60 * 1000,
      negativeTtlMs: 10 * 60 * 1000,
    },
    parseHtml: nodeParseHtml,
    parseXml: nodeParseXml,
    userAgent: USER_AGENT,
    rateLimiter,
    circuitBreaker,
  })
  const originalScrapeOne = scraper.scrapeOne
  scraper.scrapeOne = async (request) => {
    const lookupStart = Date.now()
    try {
      const outcome = await originalScrapeOne(request)
      const lookupEnd = Date.now()
      lookupLog.push({
        category: request.input.identity.parsed.category,
        title: request.input.identity.parsed.title ?? '',
        ...(request.input.identity.parsed.year !== undefined ? { year: request.input.identity.parsed.year } : {}),
        status: outcome.status,
        ...(outcome.status === 'matched' ? { matchedSource: outcome.matchedSource } : {}),
        ...(outcome.status !== 'matched' && outcome.failureReason ? { failureReason: outcome.failureReason } : {}),
        ...(outcome.status === 'failed' && outcome.errorCode ? { errorCode: outcome.errorCode } : {}),
        elapsedMs: lookupEnd - lookupStart,
        startMs: lookupStart - runStartedAt,
        endMs: lookupEnd - runStartedAt,
      })
      return outcome
    }
    catch (error) {
      const lookupEnd = Date.now()
      lookupLog.push({
        category: request.input.identity.parsed.category,
        title: request.input.identity.parsed.title ?? '',
        status: 'threw',
        error: error instanceof Error ? error.message : String(error),
        elapsedMs: lookupEnd - lookupStart,
        startMs: lookupStart - runStartedAt,
        endMs: lookupEnd - runStartedAt,
      })
      throw error
    }
  }

  const libStore = mediaLibrary.createMemoryMediaLibraryStore()
  const clock = {
    now: () => Date.now(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: handle => clearTimeout(handle),
  }
  const engineOptions = {
    indexReader: indexEngine.asReader(),
    store: libStore,
    scraper,
    initialPolicy: policy,
    clock,
    autoSyncOnChanges: false,
    ...(args.maxConcurrency !== undefined ? { maxBackgroundConcurrency: args.maxConcurrency } : {}),
    ...(args.backgroundTickDelayMs !== undefined ? { backgroundTickDelayMs: args.backgroundTickDelayMs } : {}),
  }
  const library = mediaLibrary.createMediaLibraryEngine(engineOptions)

  const startMs = Date.now()
  await library.enable()
  await library.syncFromIndex(sourceId)

  let processedAt = -1
  let timedOut = false
  const deadline = startMs + args.timeoutMs
  while (Date.now() < deadline) {
    const counts = await libStore.getCounts()
    if (counts.totalFiles === entries.length && counts.processed >= counts.totalFiles && counts.pending === 0) {
      processedAt = Date.now()
      break
    }
    await sleep(args.pollMs)
  }
  if (processedAt < 0) {
    timedOut = true
    processedAt = Date.now()
  }
  // 给结算落盘一个短暂稳定窗口，观察是否出现尾部延迟更新
  await sleep(300)
  const endMs = Date.now()

  const bindings = await libStore.listAllBindings()
  const counts = await libStore.getCounts()
  const matchedBySource = {}
  const failedReasons = {}
  const bindingElapsed = []
  let cooldownFailures = 0
  let queueTimeouts = 0
  let fakeTimeouts = 0
  let retryCountSum = 0
  let matchedBindings = 0
  let unmatchedBindings = 0
  let failedBindings = 0
  for (const binding of bindings) {
    if (binding.status === 'matched') {
      matchedBindings += 1
      const source = binding.matchedSource ?? 'unknown'
      matchedBySource[source] = (matchedBySource[source] ?? 0) + 1
    }
    else if (binding.status === 'unmatched') {
      unmatchedBindings += 1
    }
    else if (binding.status === 'failed') {
      failedBindings += 1
      const reason = binding.failureReason ?? 'unknown'
      failedReasons[reason] = (failedReasons[reason] ?? 0) + 1
      if (reason.includes('冷却') || reason.includes('限流'))
        cooldownFailures += 1
      if (reason.includes('排队等待超时') || reason.includes('queue_timeout'))
        queueTimeouts += 1
      if (/^超时 \d+s$/.test(reason) && (binding.elapsedMs ?? 0) <= 3)
        fakeTimeouts += 1
    }
    if (binding.elapsedMs !== undefined)
      bindingElapsed.push(binding.elapsedMs)
    retryCountSum += binding.retryCount ?? 0
  }
  bindingElapsed.sort((a, b) => a - b)

  const bySource = summarizeRequests(requestLog)
  const lookupElapsed = lookupLog.map(item => item.elapsedMs).sort((a, b) => a - b)
  const riskStatuses = {}
  let riskEventsTotal = 0
  for (const req of requestLog) {
    if (typeof req.status === 'number' && (RISK_STATUSES.has(req.status) || (req.status >= 300 && req.status < 400))) {
      riskEventsTotal += 1
      riskStatuses[req.status] = (riskStatuses[req.status] ?? 0) + 1
    }
  }
  const wallMs = processedAt - startMs
  const uniqueKeys = fixture.keys.length
  const summary = {
    tool: 'scrape-throughput-live',
    version: 1,
    label: args.label,
    startedAt: new Date(startMs).toISOString(),
    completed: !timedOut,
    timeoutMs: args.timeoutMs,
    repo: args.repo,
    gitSha,
    node: process.version,
    fixture: {
      path: args.fixture,
      sha256: hashText(fixtureRaw),
      uniqueKeys,
      entries: entries.length,
    },
    config: {
      maxBackgroundConcurrency: args.maxConcurrency ?? null,
      backgroundTickDelayMs: args.backgroundTickDelayMs ?? null,
      enabledSources: policy.enabledSources,
      flowPolicies: Object.fromEntries(
        policy.enabledSources.map(sourceId => [sourceId, rateLimiter.getFlowPolicy(sourceId)]),
      ),
    },
    wallMs,
    wallMsToProcessed: wallMs,
    settleMs: Math.max(0, endMs - processedAt),
    keysPerSec: wallMs > 0 ? Math.round((uniqueKeys / wallMs) * 1000 * 100) / 100 : null,
    entriesPerSec: wallMs > 0 ? Math.round((entries.length / wallMs) * 1000 * 100) / 100 : null,
    counts,
    bindings: {
      total: bindings.length,
      matched: matchedBindings,
      unmatched: unmatchedBindings,
      failed: failedBindings,
    },
    matchedBySource,
    failedReasons,
    requests: {
      total: requestLog.length,
      riskEventsTotal,
      riskStatuses,
      bySource,
    },
    failures: {
      cooldownFailures,
      queueTimeouts,
      fakeTimeouts,
      retryCountSum,
    },
    latencies: {
      lookupElapsedMs: {
        count: lookupElapsed.length,
        p50: percentile(lookupElapsed, 0.5),
        p90: percentile(lookupElapsed, 0.9),
        max: lookupElapsed[lookupElapsed.length - 1] ?? 0,
      },
      bindingElapsedMs: {
        count: bindingElapsed.length,
        p50: percentile(bindingElapsed, 0.5),
        p90: percentile(bindingElapsed, 0.9),
        max: bindingElapsed[bindingElapsed.length - 1] ?? 0,
      },
    },
    lookups: lookupLog,
    ...(args.rawRequests ? { requestLog } : {}),
  }
  summary.outputSha256 = hashText(JSON.stringify(summary))

  const serialized = `${JSON.stringify(summary, null, 2)}\n`
  if (args.out) {
    fs.mkdirSync(path.dirname(args.out), { recursive: true })
    fs.writeFileSync(args.out, serialized)
    console.log(JSON.stringify({
      out: args.out,
      sha256: summary.outputSha256,
      wallMs,
      completed: !timedOut,
      requests: requestLog.length,
      keysPerSec: summary.keysPerSec,
      bindings: summary.bindings,
      matchedBySource,
      failedReasons,
      riskStatuses,
      failures: summary.failures,
    }, null, 2))
  }
  else {
    process.stdout.write(serialized)
  }

  library.dispose()
  scraper.dispose()
  rateLimiter.dispose()
  circuitBreaker.reset()
  process.exitCode = timedOut ? 2 : 0
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error)
  process.exitCode = 1
})
