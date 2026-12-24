/**
 * 离线确定性吞吐基准（不访问外网）：用假时钟 + 合成传输层驱动真实的
 * MediaLibrary 调度器 + ScraperEngine，复现 143 文件回归样本的尾延迟与源请求数。
 *
 * 仅在 BENCH_SCRAPE=1 时运行；CI 默认跳过。
 * 用法：
 *   BENCH_SCRAPE=1 BENCH_MODE=soft pnpm --filter @115master/media-library exec vitest run src/__bench__/scrape-throughput.bench.test.ts
 */
import type { FileSourcePort, SourceEntryInput } from '@115master/file-index'
import type { MovieTransport } from '@115master/movie-source'
import type { MediaLibraryStore } from '../types.ts'
import fs from 'node:fs'
import process from 'node:process'
import { createFileIndexEngine, createMemoryFileIndexStore, createSourceId } from '@115master/file-index'
import { identifyMedia } from '@115master/movie-code'
import {
  createDefaultCategorySourceOrders,
  createScraperEngine,
  createSourceCircuitBreaker,
  createSourceRateLimiterPool,
  DEFAULT_JAV_ORIGINS,
  DEFAULT_KEY_FREE_MOVIE_SOURCES,
} from '@115master/movie-source'
import { DEFAULT_STASHDB_CONFIG, DEFAULT_THEPORNDB_CONFIG } from '@115master/movie-source/service'
import { JSDOM } from 'jsdom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMediaLibraryEngine } from '../engine.ts'
import { createMemoryMediaLibraryStore } from '../memoryStore.ts'
import { extractPathParentNames } from '../utils.ts'

const ENABLED = process.env.BENCH_SCRAPE === '1'
const MODE = process.env.BENCH_MODE === 'soft' ? 'soft' : 'healthy'
const SAMPLE_PATH = process.env.BENCH_SAMPLE ?? '/home/bing/.local/state/115master-blind/public/sample-regression.json'
const STEP_MS = Number(process.env.BENCH_STEP_MS ?? 25)
const HORIZON_MS = Number(process.env.BENCH_HORIZON_MS ?? 180_000)

interface SampleFile {
  scopeKey: string
  fid: string
  pickcode: string
  cid: string
  path: string
  name: string
  sizeBytes: number
  index: number
}

interface Descriptor {
  category: 'movie' | 'tv_episode' | 'anime' | 'jav_code' | 'unknown'
  title: string
  altTitle?: string
  year?: number
  javCode?: string
}

const IMDb_MISS_TITLES = new Set([
  '爱情与灵药',
  'Histoire dO',
  '情事',
  '禁止的爱:善良的小姨子',
  '골라먹는 원나잇 섹스 노삭제',
  'Fanta G Spot',
  '纯真时代',
  'Malèna',
  '娜塔莉的情人',
])

const JAV_ROWS: Array<{ code: string, title: string, year: string }> = [
  { code: 'MXGS-909', title: 'MXGS-909 Test Movie', year: '2018' },
  { code: '200GANA-1986', title: 'GANA-1986 Test Movie', year: '2019' },
  { code: 'MXSPS-562', title: 'MXSPS-562 Test Movie', year: '2020' },
  { code: 'ABP-627', title: 'ABP-627 Test Movie', year: '2017' },
  { code: '259LUXU-990', title: 'LUXU-990 Test Movie', year: '2018' },
  { code: 'STARS-013', title: 'STARS-013 Test Movie', year: '2020' },
  { code: 'IPX-217', title: 'IPX-217 Test Movie', year: '2019' },
  { code: '259LUXU-1017', title: 'LUXU-1017 Test Movie', year: '2018' },
  { code: '261ARA-331', title: 'ARA-331 Test Movie', year: '2021' },
  { code: '261ARA-340', title: 'ARA-340 Test Movie', year: '2021' },
  { code: '332NAMA-034', title: 'NAMA-034 Test Movie', year: '2022' },
  { code: 'AVZG-024', title: 'AVZG-024 Test Movie', year: '2021' },
  { code: 'IPX-219', title: 'IPX-219 Test Movie', year: '2019' },
  { code: 'SIRO-3098', title: 'SIRO-3098 Test Movie', year: '2017' },
  { code: 'XRW-602', title: 'XRW-602 Test Movie', year: '2016' },
]

const nodeXmlParser = (raw: string) => new JSDOM(raw, { contentType: 'application/xml' }).window.document
const nodeHtmlParser = (html: string) => new JSDOM(html, { contentType: 'text/html' }).window.document

function normalizeKey(text: string | undefined): string {
  return (text ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
}

function hashCode(text: string): number {
  let hash = 0
  for (let i = 0; i < text.length; i += 1)
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0
  return hash
}

interface RequestLogEntry {
  source: string
  method: string
  url: string
  status: number | 'aborted' | 'error'
  startMs: number
  endMs: number
  durationMs: number
}

class BenchTransport {
  readonly requests: RequestLogEntry[] = []
  readonly startedAt: number
  private clockNow: () => number
  private javDbHttpCount = 0
  private justWatchCount = 0
  private readonly descriptors: Descriptor[]
  private readonly byTitle = new Map<string, Descriptor[]>()
  private readonly javByCode = new Map<string, { code: string, title: string, year: string }>()
  private readonly javByPath = new Map<string, { code: string, title: string, year: string }>()

  constructor(descriptors: Descriptor[], now: () => number) {
    this.descriptors = descriptors
    this.clockNow = now
    this.startedAt = now()
    for (const descriptor of descriptors) {
      const keys = new Set<string>()
      if (descriptor.title)
        keys.add(normalizeKey(descriptor.title))
      if (descriptor.altTitle)
        keys.add(normalizeKey(descriptor.altTitle))
      for (const key of keys) {
        const list = this.byTitle.get(key) ?? []
        list.push(descriptor)
        this.byTitle.set(key, list)
      }
      if (descriptor.javCode) {
        const row = JAV_ROWS.find(item => item.code.toUpperCase() === descriptor.javCode!.toUpperCase())
        if (row) {
          this.javByCode.set(row.code.toUpperCase(), row)
          this.javByPath.set(row.code.toLowerCase(), row)
        }
      }
    }
  }

  private sleep(ms: number, signal: AbortSignal | null | undefined): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason)
        return
      }
      let timer: ReturnType<typeof setTimeout> | undefined
      const onAbort = () => {
        if (timer !== undefined)
          clearTimeout(timer)
        reject(signal?.reason)
      }
      timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort)
        resolve()
      }, Math.max(0, Math.round(ms)))
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }

  private lookupDescriptors(keyword: string): Descriptor[] {
    return this.byTitle.get(normalizeKey(keyword)) ?? []
  }

  private jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', ...headers },
    })
  }

  // eslint-disable-next-line ts/member-ordering -- 合成传输函数依赖构造期建立的私有查询索引
  readonly transport: MovieTransport = async (url, init) => {
    const method = init?.method ?? 'GET'
    const signal = init?.signal ?? undefined
    const parsed = new URL(url)
    const host = parsed.hostname
    const startMs = this.clockNow()
    const source = host.includes('douban')
      ? 'Douban'
      : host.includes('media-imdb')
        ? 'IMDb'
        : host.includes('bgm.tv')
          ? 'Bangumi'
          : host.includes('justwatch')
            ? 'JustWatch'
            : host.includes('tvmaze')
              ? 'TVmaze'
              : host.includes('anilist')
                ? 'AniList'
                : host.includes('javdb')
                  ? 'JavDB'
                  : host.includes('javbus')
                    ? 'JavBus'
                    : host.includes('media-amazon')
                      ? 'IMDbImage'
                      : host
    let status: number | 'aborted' | 'error' = 'aborted'
    const finish = (r: Response): Response => {
      status = r.status
      this.requests.push({
        source,
        method,
        url,
        status,
        startMs,
        endMs: this.clockNow(),
        durationMs: this.clockNow() - startMs,
      })
      return r
    }
    try {
      const response = await this.route(url, method, init, signal, source)
      return finish(response)
    }
    catch (error) {
      this.requests.push({
        source,
        method,
        url,
        status: 'error',
        startMs,
        endMs: this.clockNow(),
        durationMs: this.clockNow() - startMs,
      })
      throw error
    }
  }

  private async route(
    url: string,
    method: string,
    init: RequestInit | undefined,
    signal: AbortSignal | undefined,
    source: string,
  ): Promise<Response> {
    const parsed = new URL(url)
    const host = parsed.hostname
    const bodyText = typeof init?.body === 'string' ? init.body : undefined

    if (host === 'movie.douban.com' && parsed.pathname === '/j/subject_suggest') {
      const keyword = parsed.searchParams.get('q') ?? ''
      await this.sleep(55 + (hashCode(keyword) % 70), signal)
      if (MODE === 'soft')
        return this.jsonResponse([])
      const descriptors = this.lookupDescriptors(keyword)
      return this.jsonResponse(descriptors.map((descriptor) => {
        const id = String(100000 + (hashCode(`${descriptor.title}:${descriptor.year ?? ''}`) % 900000))
        return {
          id,
          title: descriptor.title,
          sub_title: descriptor.altTitle ?? '',
          year: descriptor.year ? String(descriptor.year) : '',
          type: 'movie',
          episode: descriptor.category === 'tv_episode' ? '1' : '',
        }
      }))
    }

    if (host === 'm.douban.com' && parsed.pathname.startsWith('/rexxar/api/v2/search/weixin')) {
      await this.sleep(57, signal)
      return this.jsonResponse({ error: 'forbidden' }, 403)
    }

    if (host === 'm.douban.com' && parsed.pathname.includes('/rexxar/api/v2/') && parsed.pathname.endsWith('/photos')) {
      await this.sleep(170, signal)
      return this.jsonResponse({ photos: [] })
    }

    if (host === 'm.douban.com' && parsed.pathname.includes('/rexxar/api/v2/')) {
      await this.sleep(360, signal)
      const match = parsed.pathname.match(/\/rexxar\/api\/v2\/(movie|tv)\/(\d+)$/)
      const id = match?.[2]
      const descriptor = this.descriptors.find(item => String(100000 + (hashCode(`${item.title}:${item.year ?? ''}`) % 900000)) === id)
      if (!descriptor)
        return this.jsonResponse({ error: 'not found' }, 404)
      return this.jsonResponse({
        id,
        title: descriptor.title,
        original_title: descriptor.altTitle ?? descriptor.title,
        year: descriptor.year ? String(descriptor.year) : '2005',
        pubdate: [`${descriptor.year ?? 2005}-01-01`],
        durations: ['120分钟'],
        intro: '离线基准合成简介',
        genres: ['剧情'],
        countries: ['中国'],
        episodes_count: descriptor.category === 'tv_episode' ? 12 : 1,
        type: match?.[1] === 'tv' ? 'tv' : 'movie',
        rating: { value: 7.5, max: 10, count: 1000 },
        pic: { large: 'https://img1.doubanio.com/view/photo/l/public/p1.jpg', normal: 'https://img1.doubanio.com/view/photo/s/public/p1.jpg' },
        directors: [{ name: '导演甲' }],
        actors: [{ name: '演员甲', character: '角色甲', avatar: { normal: 'https://img1.doubanio.com/icon/u1.jpg' } }],
      })
    }

    if (host === 'v3.sg.media-imdb.com' && parsed.pathname.startsWith('/suggestion/')) {
      const segment = parsed.pathname.split('/')[3] ?? ''
      const keyword = decodeURIComponent(segment).replace(/\.json$/i, '')
      await this.sleep(240 + (hashCode(keyword) % 620), signal)
      if (IMDb_MISS_TITLES.has(keyword) || IMDb_MISS_TITLES.has(keyword.trim()))
        return this.jsonResponse({ d: [] })
      const descriptors = this.lookupDescriptors(keyword)
      if (!descriptors.length)
        return this.jsonResponse({ d: [] })
      return this.jsonResponse({
        d: descriptors.map((descriptor) => {
          const tv = descriptor.category === 'tv_episode'
          const id = `tt${String(1000000 + (hashCode(`${descriptor.title}:${descriptor.year ?? ''}`) % 9000000))}`
          return {
            id,
            l: descriptor.title,
            y: descriptor.year ?? 2005,
            q: tv ? 'tvSeries' : 'feature',
            qid: tv ? 'tvSeries' : 'movie',
            s: '演员甲, 演员乙',
            i: { imageUrl: `https://m.media-amazon.com/images/M/${id}._V1_.jpg` },
          }
        }),
      })
    }

    if (host === 'api.bgm.tv' && parsed.pathname === '/v0/search/subjects') {
      const payload = JSON.parse(bodyText ?? '{}') as { keyword?: string, filter?: { type?: number[] } }
      const keyword = payload.keyword ?? ''
      const wantAnime = payload.filter?.type?.length === 1
      await this.sleep(wantAnime ? 800 : 1200 + (hashCode(keyword) % 1500), signal)
      if (!wantAnime)
        return this.jsonResponse({ data: [] })
      const descriptors = this.lookupDescriptors(keyword)
        .filter(descriptor => descriptor.category === 'anime')
      if (!descriptors.length)
        return this.jsonResponse({ data: [] })
      return this.jsonResponse({
        data: descriptors.map((descriptor, index) => ({
          id: 400000 + index,
          type: descriptor.category === 'anime' ? 2 : 6,
          name: descriptor.altTitle ?? descriptor.title,
          name_cn: descriptor.title,
          date: `${descriptor.year ?? 2005}-01-01`,
          rating: { score: 7.8, total: 1000 },
          images: { large: 'https://lain.bgm.tv/pic/cover/l/1.jpg' },
          tags: [{ name: '标签' }],
        })),
      })
    }

    if (host === 'apis.justwatch.com' && parsed.pathname === '/graphql') {
      const payload = JSON.parse(bodyText ?? '{}') as { variables?: { filter?: { searchQuery?: string } } }
      const keyword = payload.variables?.filter?.searchQuery ?? ''
      await this.sleep(420, signal)
      this.justWatchCount += 1
      if (this.justWatchCount <= 2)
        return this.jsonResponse({ error: 'forbidden' }, 403)
      const descriptors = this.lookupDescriptors(keyword)
      if (!descriptors.length)
        return this.jsonResponse({ data: { popularTitles: { edges: [] } } })
      return this.jsonResponse({
        data: {
          popularTitles: {
            edges: descriptors.map((descriptor, index) => ({
              node: {
                id: `jw${index}`,
                objectId: 1000 + index,
                objectType: descriptor.category === 'tv_episode' ? 'SHOW' : 'MOVIE',
                content: {
                  title: descriptor.title,
                  originalTitle: descriptor.altTitle ?? descriptor.title,
                  originalReleaseYear: descriptor.year ?? 2005,
                  runtime: 120,
                  shortDescription: '离线基准简介',
                  fullPath: `/movie/${index}`,
                  posterUrl: '/poster/{profile}/.{format}',
                  backdrops: [],
                  scoring: { imdbScore: 7, imdbVotes: 20000, tmdbScore: 7, tmdbPopularity: 40 },
                  externalIds: { imdbId: `tt${1000000 + index}`, tmdbId: 1000 + index },
                  genres: [{ translation: '剧情' }],
                  credits: [{ name: '演员甲', role: 'ACTOR', characterName: '角色甲' }],
                },
              },
            })),
          },
        },
      })
    }

    if (host === 'api.tvmaze.com' && parsed.pathname === '/search/shows') {
      const keyword = parsed.searchParams.get('q') ?? ''
      await this.sleep(885, signal)
      const descriptors = this.lookupDescriptors(keyword)
        .filter(descriptor => descriptor.category === 'tv_episode')
      if (!descriptors.length)
        return this.jsonResponse([])
      return this.jsonResponse(descriptors.map((descriptor, index) => ({
        score: 1,
        show: {
          id: 5000 + index,
          name: descriptor.title,
          premiered: `${descriptor.year ?? 2005}-01-01`,
          runtime: 60,
          averageRuntime: 60,
          genres: ['Drama'],
          summary: '<p>离线基准简介</p>',
          rating: { average: 7.2 },
          externals: {},
          image: { original: 'https://static.tvmaze.com/uploads/1.jpg', medium: 'https://static.tvmaze.com/uploads/1m.jpg' },
        },
      })))
    }

    if (host === 'graphql.anilist.co') {
      const payload = JSON.parse(bodyText ?? '{}') as { variables?: { search?: string } }
      const keyword = payload.variables?.search ?? ''
      await this.sleep(493, signal)
      const descriptors = this.lookupDescriptors(keyword)
        .filter(descriptor => descriptor.category === 'anime')
      if (!descriptors.length)
        return this.jsonResponse({ data: { Page: { media: [] } } })
      return this.jsonResponse({
        data: {
          Page: {
            media: descriptors.map(descriptor => ({
              id: 6000,
              format: 'TV',
              title: { romaji: descriptor.altTitle ?? descriptor.title, english: descriptor.altTitle ?? descriptor.title, native: descriptor.title },
              startDate: { year: descriptor.year ?? 2017, month: 1, day: 1 },
              episodes: 12,
              duration: 24,
              averageScore: 80,
              description: '离线基准简介',
              genres: ['Drama'],
              coverImage: { extraLarge: 'https://s4.anilist.co/file/anilistcdn/1.jpg', large: 'https://s4.anilist.co/file/anilistcdn/1.jpg' },
              bannerImage: null,
              siteUrl: 'https://anilist.co/anime/6000',
            })),
          },
        },
      })
    }

    if (host === 'javdb.com' && parsed.pathname === '/search') {
      const code = parsed.searchParams.get('q') ?? ''
      await this.sleep(250, signal)
      this.javDbHttpCount += 1
      if (this.javDbHttpCount > 10)
        return this.jsonResponse({ error: 'forbidden' }, 403)
      const row = this.javByCode.get(code.toUpperCase())
      const items = row
        ? `<div class="item"><a href="/v/${row.code.toLowerCase()}"><span class="uid">${row.code}</span></a></div>`
        : ''
      return new Response(`<div class="movie-list">${items}</div>`, { status: 200, headers: { 'content-type': 'text/html' } })
    }

    if (host === 'javdb.com' && parsed.pathname.startsWith('/v/')) {
      await this.sleep(250, signal)
      this.javDbHttpCount += 1
      if (this.javDbHttpCount > 10)
        return this.jsonResponse({ error: 'forbidden' }, 403)
      const key = parsed.pathname.slice(3).toLowerCase()
      const row = this.javByPath.get(key)
      if (!row)
        return new Response('not found', { status: 404 })
      const html = `
        <div class="container">
          <strong class="current-title">${row.title}</strong>
          <nav class="panel movie-panel-info">
            <div class="panel-block"><strong>番號:</strong><span class="value"><a href="/video_codes/X">${row.code}</a></span></div>
            <div class="panel-block"><strong>日期:</strong><span class="value">${row.year}-01-01</span></div>
            <div class="panel-block"><strong>時長:</strong><span class="value">120 min</span></div>
          </nav>
          <img src="https://c0.jdbstatic.com/covers/${key}.jpg">
        </div>
      `
      return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } })
    }

    if (host === 'www.javbus.com') {
      await this.sleep(600, signal)
      return new Response(null, {
        status: 302,
        headers: { location: 'https://www.javbus.com/doc/driver-verify' },
      })
    }

    if (host === 'm.media-amazon.com') {
      await this.sleep(740, signal)
      return new Response('img', { status: 200, headers: { 'content-type': 'image/jpeg' } })
    }

    await this.sleep(200, signal)
    return this.jsonResponse({ error: `unmocked ${source}` }, 500)
  }
}

function createClock() {
  return {
    now: () => Date.now(),
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle),
  }
}

async function flushMicrotasks(rounds = 60) {
  for (let i = 0; i < rounds; i += 1)
    await Promise.resolve()
}

interface RunSummary {
  mode: string
  wallMs: number
  processedAtMs: number
  counts: Record<string, number>
  requests: Record<string, { n: number, statuses: Record<string, number>, maxConcurrency: number, sumDurMs: number }>
  totalRequests: number
  matchedBySource: Record<string, number>
  failedReasons: Record<string, number>
  elapsedP50: number
  elapsedP90: number
}

async function runBench(): Promise<RunSummary> {
  expect(fs.existsSync(SAMPLE_PATH), `sample not found: ${SAMPLE_PATH}`).toBe(true)
  const sample = JSON.parse(fs.readFileSync(SAMPLE_PATH, 'utf8')) as { files: SampleFile[] }
  const entries: SourceEntryInput[] = sample.files.map((file, index) => ({
    nativeId: file.fid,
    parentNativeId: file.cid,
    name: file.name,
    path: `${file.path}/${file.name}`,
    kind: 'video',
    sizeBytes: file.sizeBytes,
    modifiedAtMs: 1_760_000_000_000,
    contentHash: { algo: 'sha1', value: `sha_${file.fid}_${index}` },
  }))

  const descriptors: Descriptor[] = []
  const seen = new Set<string>()
  for (const entry of entries) {
    const parents = extractPathParentNames(entry.path) ?? []
    const identity = identifyMedia({
      filename: entry.name,
      parentDirName: parents[0],
      parentDirNames: parents,
    })
    const parsed = identity.parsed
    const key = `${parsed.category}|${parsed.title ?? ''}|${parsed.year ?? ''}|${parsed.altTitle ?? ''}|${identity.code ?? parsed.javCode ?? ''}`
    if (seen.has(key))
      continue
    seen.add(key)
    descriptors.push({
      category: parsed.category as Descriptor['category'],
      title: parsed.title ?? '',
      ...(parsed.altTitle ? { altTitle: parsed.altTitle } : {}),
      ...(parsed.year !== undefined ? { year: parsed.year } : {}),
      ...((identity.code ?? parsed.javCode) ? { javCode: identity.code ?? parsed.javCode } : {}),
    })
  }

  const sourceId = createSourceId('bisync', 'bench')
  const fileSource: FileSourcePort = {
    sourceId,
    provider: 'webdav',
    capabilities: { incrementalDelta: false, recursiveListing: true, stableNativeId: true },
    async listEntries() {
      return { items: entries }
    },
  }
  const indexStore = createMemoryFileIndexStore()
  const indexEngine = createFileIndexEngine({ source: fileSource, store: indexStore, now: () => Date.now() })
  await indexEngine.syncFull({ id: 'root', sourceId, rootNativeId: entries[0]!.parentNativeId })

  const transport = new BenchTransport(descriptors, () => Date.now())
  const policy = {
    version: 1,
    nfoEnabled: true,
    enabledSources: [...DEFAULT_KEY_FREE_MOVIE_SOURCES],
    categoryOrders: createDefaultCategorySourceOrders(),
  }
  const flowOverrides = process.env.BENCH_FLOW_POLICIES ? JSON.parse(process.env.BENCH_FLOW_POLICIES) : undefined
  const rateLimiter = createSourceRateLimiterPool({
    ...(flowOverrides ? { flowPolicies: flowOverrides } : {}),
    now: () => Date.now(),
  })
  const debugEvents: unknown[] = []
  if (process.env.BENCH_DEBUG === '1') {
    const origEmpty = rateLimiter.recordEmptyResult
    rateLimiter.recordEmptyResult = (id, ms) => {
      origEmpty(id, ms)
      debugEvents.push({ t: Date.now(), type: 'empty', id, ms, yielding: rateLimiter.isYielding(id) })
    }
    const origOutcome = rateLimiter.recordOutcome
    rateLimiter.recordOutcome = (id, signal, opts) => {
      debugEvents.push({ t: Date.now(), type: 'outcome', id, signal, matched: opts?.matched, ms: opts?.elapsedMs })
      return origOutcome(id, signal, opts)
    }
    const origIsYielding = rateLimiter.isYielding
    rateLimiter.isYielding = (id) => {
      const result = origIsYielding(id)
      if (id === 'Douban')
        debugEvents.push({ t: Date.now(), type: 'checkYield', result })
      return result
    }
  }
  const circuitBreaker = createSourceCircuitBreaker({
    ...(flowOverrides ? { flowPolicies: flowOverrides } : {}),
    now: () => Date.now(),
  })
  const scraper = createScraperEngine({
    config: {
      getSnapshot: () => ({
        javOrigins: DEFAULT_JAV_ORIGINS,
        stashDB: DEFAULT_STASHDB_CONFIG,
        thePornDB: DEFAULT_THEPORNDB_CONFIG,
      }),
    },
    transports: { anonymous: transport.transport, credential: transport.transport, bounded: transport.transport },
    createClient: undefined,
    parseHtml: nodeHtmlParser,
    parseXml: nodeXmlParser,
    userAgent: 'BenchScraper/1.0',
    now: () => Date.now(),
    rateLimiter,
    circuitBreaker,
  })

  const libStore = createMemoryMediaLibraryStore()
  const clock = createClock()
  const maxBackgroundConcurrency = Number(process.env.BENCH_MAX_BG_CONC ?? 8)
  let benchStart = 0
  if (process.env.BENCH_DEBUG === '1') {
    const origScrapeOne = scraper.scrapeOne
    scraper.scrapeOne = async (request) => {
      const startedAt = Date.now()
      const outcome = await origScrapeOne(request)
      debugEvents.push({
        t: startedAt - benchStart,
        endT: Date.now() - benchStart,
        type: 'scrapeOne',
        title: request.input.identity.parsed.title,
        cat: request.input.identity.parsed.category,
        status: outcome.status,
        matchedSource: outcome.status === 'matched' ? outcome.matchedSource : undefined,
        failureReason: outcome.status !== 'matched' ? outcome.failureReason : undefined,
      })
      return outcome
    }
  }
  const library = createMediaLibraryEngine({
    indexReader: indexEngine.asReader(),
    store: libStore as MediaLibraryStore,
    scraper,
    initialPolicy: policy,
    clock,
    backgroundTickDelayMs: Number(process.env.BENCH_BG_TICK ?? 50),
    maxBackgroundConcurrency,
    autoSyncOnChanges: false,
  })

  const startMs = Date.now()
  benchStart = startMs
  await library.enable()
  await library.syncFromIndex(sourceId)

  let processedAtMs = -1
  let lastMatched = -1
  const maxSteps = Math.ceil(HORIZON_MS / STEP_MS)
  for (let step = 0; step < maxSteps; step += 1) {
    const counts = await libStore.getCounts()
    if (counts.totalFiles === sample.files.length && counts.processed >= counts.totalFiles && counts.pending === 0) {
      if (processedAtMs < 0)
        processedAtMs = Date.now() - startMs
      if (counts.matched === lastMatched && step > 0) {
        // 稳定窗口无需再等，直接收尾
        break
      }
    }
    lastMatched = counts.matched
    await vi.advanceTimersByTimeAsync(STEP_MS)
  }
  await flushMicrotasks()
  const endMs = Date.now()
  const wallMs = processedAtMs >= 0 ? processedAtMs : endMs - startMs

  const bindings = await libStore.listAllBindings()
  const matchedBySource: Record<string, number> = {}
  const failedReasons: Record<string, number> = {}
  const elapsedList: number[] = []
  for (const binding of bindings) {
    if (binding.status === 'matched')
      matchedBySource[binding.matchedSource ?? 'unknown'] = (matchedBySource[binding.matchedSource ?? 'unknown'] ?? 0) + 1
    if (binding.status === 'failed')
      failedReasons[binding.failureReason ?? 'unknown'] = (failedReasons[binding.failureReason ?? 'unknown'] ?? 0) + 1
    if (binding.elapsedMs !== undefined)
      elapsedList.push(binding.elapsedMs)
  }
  elapsedList.sort((a, b) => a - b)
  const counts = await libStore.getCounts() as unknown as Record<string, number>

  const requests: RunSummary['requests'] = {}
  const spansBySource = new Map<string, Array<[number, number]>>()
  for (const req of transport.requests) {
    const bucket = requests[req.source] ?? { n: 0, statuses: {}, maxConcurrency: 0, sumDurMs: 0 }
    bucket.n += 1
    const statusKey = String(req.status)
    bucket.statuses[statusKey] = (bucket.statuses[statusKey] ?? 0) + 1
    bucket.sumDurMs += req.durationMs
    requests[req.source] = bucket
    const spans = spansBySource.get(req.source) ?? []
    spans.push([req.startMs, req.endMs])
    spansBySource.set(req.source, spans)
  }
  for (const [source, spans] of spansBySource) {
    const events: Array<[number, number]> = []
    for (const [start, end] of spans) {
      events.push([start, 1])
      events.push([Math.max(start, end), -1])
    }
    events.sort((a, b) => a[0] - b[0] || a[1] - b[1])
    let active = 0
    let maxActive = 0
    for (const [, delta] of events) {
      active += delta
      maxActive = Math.max(maxActive, active)
    }
    requests[source]!.maxConcurrency = maxActive
  }

  library.dispose()
  scraper.dispose()
  rateLimiter.dispose()

  const summary = {
    mode: MODE,
    wallMs,
    processedAtMs,
    counts,
    requests,
    totalRequests: transport.requests.length,
    matchedBySource,
    failedReasons,
    elapsedP50: elapsedList[Math.floor(elapsedList.length * 0.5)] ?? 0,
    elapsedP90: elapsedList[Math.floor(elapsedList.length * 0.9)] ?? 0,
    ...(debugEvents.length
      ? {
          debugEvents,
          debugRequests: transport.requests.map(req => ({
            source: req.source,
            method: req.method,
            status: req.status,
            t: req.startMs - benchStart,
            endT: req.endMs - benchStart,
            url: req.url,
          })),
        }
      : {}),
  }
  return summary as RunSummary
}

describe.skipIf(!ENABLED)('scrape throughput bench (offline, fake clock)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('runs the regression sample through scheduler + engine', async () => {
    vi.useFakeTimers({ now: 1_800_000_000_000 })
    const summary = await runBench()
    const outPath = process.env.BENCH_OUT ?? '/tmp/bench-scrape-throughput.json'
    fs.writeFileSync(outPath, `${JSON.stringify(summary, null, 2)}\n`)
    expect(summary.totalRequests).toBeGreaterThan(0)
  })
})
