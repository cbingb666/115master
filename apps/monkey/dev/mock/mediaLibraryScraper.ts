import type {
  MovieSourceId,
  MovieTransport,
  ScrapableMediaCategory,
  ScrapeOneRequest,
  ScrapeOutcome,
  ScraperEngine,
} from '@115master/movie-source'
import type { MovieSourceClientFactory, MovieSourceClientMap } from '@115master/movie-source/service'
import {
  createScraperEngine,
  decodeNfoDocument,
  DEFAULT_JAV_ORIGINS,
  DEFAULT_MOVIE_SOURCE_ORDER,
  getEffectiveCategorySources,
  getMovieSourceMeta,
  parseNfo,
} from '@115master/movie-source'
import { createMovieSourceClient, DEFAULT_STASHDB_CONFIG, DEFAULT_THEPORNDB_CONFIG } from '@115master/movie-source/service'
import { createHostLibreDmmClient } from '@/adapters/movieSource/libreDmm'
import { hostCircuitBreaker } from '@/adapters/movieSource/service'
import { lookupOffline } from '@/offline'
import { mockActorAliasCredits } from './actorAliases'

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

interface MockFixedFilm {
  key: string
  title: string
  originalTitle: string
  year: number
  rating: number
  runtimeMin: number
  genres: string[]
  plot: string
  directors: string[]
  actors: Array<{ name: string, role: string }>
  poster: string
  backdrop: string
  stills?: (string | { url: string, preview: string })[]
  code?: string
}

type MockFixedOutcome
  = | { kind: 'matched', film: MockFixedFilm }
    | { kind: 'unmatched' }
    | { kind: 'failed' }

const FIXED_FILMS: Record<string, MockFixedFilm> = {
  '星际远航': {
    key: 'interstellar',
    title: '星际远航',
    originalTitle: 'Voyage Beyond',
    year: 2026,
    rating: 9.1,
    runtimeMin: 128,
    genres: ['科幻', '冒险'],
    plot: '一支深空勘测队在返航途中收到来自未知星域的旧信标，他们必须在燃料耗尽前找到信标的源头。领航员在杂音中听出了母亲的声音。三十年前，她驾驶的飞船在同一片星域失踪。随着两艘船的距离越来越近，信标里传来的却是勘测队刚刚发出的返航指令。',
    directors: ['林野'],
    actors: [
      { name: '周野', role: '舰长' },
      { name: '林栖', role: '领航员' },
      { name: '顾遥', role: '通信官' },
    ],
    poster: '/mock-assets/films/orbit.jpg',
    backdrop: '/mock-assets/films/planet4.jpg',
    stills: ['/mock-assets/films/planet5.jpg'],
  },
  '环星纪': {
    key: 'orbital_chronicle',
    title: '环星纪',
    originalTitle: 'Orbital Chronicle',
    year: 2025,
    rating: 8.9,
    runtimeMin: 116,
    genres: ['科幻', '剧情'],
    plot: '空间站值守员在日复一日的轨道观测中，发现了一段被所有人忽略的城市灯光记录。',
    directors: ['许澄'],
    actors: [
      { name: '沈芦', role: '值守员' },
      { name: '陆青屿', role: '调度员' },
    ],
    poster: '/mock-assets/films/planet4.jpg',
    backdrop: '/mock-assets/films/planet6.jpg',
  },
  '多格式演示': {
    key: 'multi_format',
    title: '多格式演示',
    originalTitle: 'Multi Format Demo',
    year: 2024,
    rating: 8.5,
    runtimeMin: 102,
    genres: ['剧情', '实验'],
    plot: '同一部影片保存为 MKV、MOV 与 WEBM 三种格式，用于验证影库的版本聚合与切换能力。',
    directors: ['陈知远', '许澄'],
    actors: [
      { name: '周野', role: '档案员' },
      { name: '林栖', role: '放映员' },
    ],
    poster: '/mock-assets/films/planet6.jpg',
    backdrop: '/mock-assets/films/planet3.jpg',
    stills: [
      '/mock-assets/films/dawn.jpg',
      '/mock-assets/films/tide.jpg',
      '/mock-assets/films/dawn.jpg',
      { url: 'https://untrusted.example.test/still.jpg', preview: '/mock-assets/films/orbit.jpg' },
      '/mock-assets/films/planet4.jpg',
      '/mock-assets/films/planet5.jpg',
      '/mock-assets/sample.png',
      '/mock-assets/sample.webp',
    ],
  },
  '液态频谱': {
    key: 'liquid_spectrum',
    title: '液态频谱',
    originalTitle: 'Liquid Spectrum',
    year: 2025,
    rating: 8.4,
    runtimeMin: 94,
    genres: ['科幻', '纪录'],
    plot: '用高帧率镜头记录光在液体中的流动，把一段无声的物理实验拍成了一场视觉旅程。',
    directors: ['顾遥'],
    actors: [
      { name: '林栖', role: '旁白' },
      { name: '许澄', role: '实验设计' },
    ],
    poster: '/mock-assets/films/planet3.jpg',
    backdrop: '/mock-assets/films/planet5.jpg',
  },
  '本地演示': {
    key: 'local_demo',
    title: '本地演示',
    originalTitle: 'Local Demo',
    year: 2024,
    rating: 7.9,
    runtimeMin: 88,
    genres: ['剧情', '家庭'],
    plot: '一段发生在港口的短篇故事，用来演示本地影库的影片详情、文件版本与播放流程。',
    directors: ['陈知远'],
    actors: [
      { name: '周野', role: '摄影师' },
      { name: '林栖', role: '来访者' },
    ],
    poster: '/mock-assets/films/dawn.jpg',
    backdrop: '/mock-assets/films/planet6.jpg',
  },
  'demo-001 影片信息演示': {
    key: 'demo_001',
    title: '夜色信号',
    originalTitle: 'DEMO-001',
    year: 2024,
    rating: 8.2,
    runtimeMin: 110,
    genres: ['悬疑', '剧情'],
    plot: '深夜电台主持人收到一段来自明天的求救电话，她必须在节目结束前找出声音的主人。',
    directors: ['余汐'],
    actors: [
      { name: '沈芦', role: '主持人' },
      { name: '顾遥', role: '听众' },
    ],
    poster: '/mock-assets/films/planet5.jpg',
    backdrop: '/mock-assets/films/planet4.jpg',
    code: 'DEMO-001',
  },
  '雪夜列车': {
    key: 'snow_train',
    title: '雪夜列车',
    originalTitle: 'Snowbound Express',
    year: 2024,
    rating: 8.0,
    runtimeMin: 108,
    genres: ['剧情', '悬疑'],
    plot: '一列因暴雪停驶的夜班列车，让七位素不相识的乘客在车厢里等到天亮，也等来了各自想说却没说出口的话。',
    directors: ['陆声'],
    actors: [
      { name: '顾遥', role: '列车员' },
      { name: '沈芦', role: '乘客' },
    ],
    poster: '/mock-assets/films/tide.jpg',
    backdrop: '/mock-assets/films/planet6.jpg',
  },
}

function mockScrapeDelay(): number | undefined {
  if (typeof location === 'undefined')
    return undefined
  const raw = new URLSearchParams(location.search).get('mlDelay')
  if (!raw)
    return undefined
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 && value <= 5000 ? value : undefined
}

function fixedOutcomeFor(fileName: string, priority: number): MockFixedOutcome | undefined {
  const base = fileName.replace(/\.[^.]+$/, '').trim().toLowerCase()
  if (base === '家庭录像 2024')
    return { kind: 'unmatched' }
  if (base === '雪夜列车') {
    /** 首次后台匹配失败，手动重试（priority 2）时成功，用来验证失败重试流程 */
    const film = FIXED_FILMS[base]
    return priority <= 2 && film ? { kind: 'matched', film } : { kind: 'failed' }
  }
  const film = FIXED_FILMS[base]
  return film ? { kind: 'matched', film } : undefined
}

export function createMockScraperEngine(): ScraperEngine {
  const localNfoHelpers = {
    parseNfo: (raw: string) => parseNfo(raw),
    decodeNfoDocument: (bytes: Uint8Array, contentType?: string) => decodeNfoDocument(bytes, contentType),
  }

  const transport: MovieTransport = (url, init) => {
    const source = new URL(url)
    const localUrl = `/mock-film-refresh/${source.host}${source.pathname}${source.search}`
    return fetch(localUrl, {
      method: init?.method,
      body: init?.body,
      signal: init?.signal,
      cache: 'no-store',
    }).then((response) => {
      if (source.hostname === 'www.libredmm.com')
        Object.defineProperty(response, 'url', { value: source.href })
      return response
    })
  }
  let refreshScraper: ScraperEngine | undefined

  return {
    getSourceHealth() {
      return hostCircuitBreaker.getAllHealth(DEFAULT_MOVIE_SOURCE_ORDER)
    },

    parseNfo: (raw: string) => parseNfo(raw),

    dispose() { refreshScraper?.dispose() },

    async scrapeOne(req: ScrapeOneRequest): Promise<ScrapeOutcome> {
      const scenario = new URLSearchParams(location.search)
      if ((req.refresh && scenario.has('filmRefetch'))
        || (scenario.has('offlineCatalog') && req.input.fileName.startsWith('DEMO-001 '))
        || ((scenario.get('libreDmm') === 'cold' && req.input.fileName.startsWith('DEMO-001 '))
          || (scenario.get('libreDmm') === 'public' && req.input.fileName.startsWith('YJNS-002 ')))) {
        refreshScraper ??= createScraperEngine({
          lookupOffline,
          config: {
            getSnapshot: () => ({ javOrigins: DEFAULT_JAV_ORIGINS, stashDB: DEFAULT_STASHDB_CONFIG, thePornDB: DEFAULT_THEPORNDB_CONFIG }),
          },
          transports: { anonymous: transport, credential: transport, bounded: transport },
          createClient: (<Id extends MovieSourceId>(...args: Parameters<typeof createMovieSourceClient<Id>>) => {
            const [id, , send] = args
            return id === 'LibreDMM'
              ? createHostLibreDmmClient(send) as MovieSourceClientMap[Id]
              : createMovieSourceClient(...args)
          }) as MovieSourceClientFactory,
        })
        return refreshScraper.scrapeOne(req)
      }
      const startedAt = Date.now()
      const { input, policy, priority, signal } = req
      signal.throwIfAborted()

      if (scenario.get('mlMatch') === 'waiting' && priority > 1) {
        return {
          status: 'failed',
          failureReason: '演示资料源暂不可用',
          retryAfterMs: 300_000,
          elapsedMs: 1,
        }
      }

      if (policy.nfoEnabled && input.loadLocalNfo) {
        const localMovie = await input.loadLocalNfo(signal, localNfoHelpers)
        signal.throwIfAborted()
        if (localMovie?.title) {
          const movie = localMovie.title === '潮汐来信'
            ? {
                ...localMovie,
                art: {
                  ...localMovie.art,
                  poster: { url: localUrl('/mock-assets/tide-poster.svg') },
                  landscape: { url: localUrl('/mock-assets/tide-fanart.svg') },
                  fanart: [
                    { url: localUrl('/mock-assets/tide-fanart.svg'), preview: localUrl('/mock-assets/tide-fanart.svg') },
                  ],
                },
              }
            : localMovie
          return {
            status: 'matched',
            matchedSource: 'NFO',
            elapsedMs: Math.max(0, Date.now() - startedAt),
            result: {
              movie,
              provider: { id: 'NFO', name: 'NFO' },
              sources: ['NFO'],
            },
          }
        }
      }

      const delayMs = mockScrapeDelay() ?? (priority <= 1 ? 80 : 120)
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

      const fixed = fixedOutcomeFor(input.fileName, priority)
      if (fixed?.kind === 'unmatched') {
        return {
          status: 'unmatched',
          failureReason: '未识别出影片名称或番号',
          elapsedMs: Math.max(0, Date.now() - startedAt),
        }
      }

      const id = input.identity.parsed
      const detectedCategory = input.identity.code || id.category === 'jav_code'
        ? 'jav_code'
        : isScrapableCategory(id.category)
          ? id.category
          : undefined
      const category = detectedCategory ?? (fixed ? 'movie' : undefined)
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

      if (fixed?.kind === 'failed') {
        return {
          status: 'failed',
          matchedSource: firstSource,
          failureReason: '示例来源返回了无法解析的数据',
          errorCode: 'invalid_data',
          elapsedMs: Math.max(0, Date.now() - startedAt),
        }
      }

      if (fixed?.kind === 'matched') {
        const film = fixed.film
        const sameScore = film.key === 'orbital_chronicle' && typeof location !== 'undefined'
          && new URLSearchParams(location.search).has('filmRatings')
        const provider = sameScore ? 'JustWatch' : firstSource
        const genres = film.code && typeof location !== 'undefined' && new URLSearchParams(location.search).get('mlGenres') === 'long'
          ? [...film.genres, ...Array.from({ length: 200 }, (_, index) => `演示题材 ${index + 1}`)]
          : film.genres
        const uniqueIds = film.code
          ? [{ type: 'jav', value: film.code, default: true }]
          : [{ type: 'douban', value: `mock_${film.key}`, default: true }]
        return {
          status: 'matched',
          matchedSource: provider,
          elapsedMs: Math.max(0, Date.now() - startedAt),
          result: {
            provider: {
              id: provider,
              name: sameScore ? provider : sourceName,
              baseUrl: typeof location === 'undefined' ? 'http://localhost' : location.origin,
            },
            sources: [sameScore ? provider : sourceName],
            movie: {
              title: film.title,
              originalTitle: film.originalTitle,
              year: String(film.year),
              premiered: `${film.year}-06-15`,
              runtime: film.runtimeMin,
              plot: film.plot,
              genres: genres.map(name => ({ name })),
              directors: film.directors.map(name => ({ name })),
              actors: mockActorAliasCredits(film.code) ?? film.actors.map((actor, order) => ({
                name: actor.name,
                role: actor.role,
                order,
                thumb: localUrl('/mock-assets/avatar.svg'),
              })),
              ratings: sameScore
                ? [{ name: 'IMDb', value: film.rating, max: 10, default: true }, { name: 'TMDB', value: film.rating, max: 10 }]
                : [{ name: sourceName, value: film.rating, max: 10, votes: 18420, default: true }],
              uniqueIds,
              art: {
                poster: { url: localUrl(film.poster) },
                landscape: { url: localUrl(film.backdrop) },
                fanart: [
                  { url: localUrl(film.backdrop), preview: localUrl(film.backdrop) },
                  { url: localUrl(film.poster), preview: localUrl(film.poster) },
                  ...(film.stills ?? []).map(still => typeof still === 'string'
                    ? { url: localUrl(still) }
                    : { url: still.url, preview: localUrl(still.preview) }),
                ],
              },
            },
          },
        }
      }

      if (lower.includes('180p') || lower.includes('test-clip') || lower.endsWith('.mov')) {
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
      const uniqueIds = category === 'jav_code'
        ? [{ type: 'jav', value: javCode || 'DEMO-001', default: true }]
        : [{ type: 'douban', value: `mock_${hash}`, default: true }]

      return {
        status: 'matched',
        matchedSource: firstSource,
        elapsedMs: Math.max(0, Date.now() - startedAt),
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
            runtime: Math.max(1, Math.round((input.durationSec ?? 5400) / 60)),
            plot: `${title} 是一部用于验证本地影库与播放页零网络即时复用的虚构示例影片，包含海报、剧照、评分与演职员元数据。`,
            genres: [{ name: category === 'tv_episode' ? '剧集' : '剧情' }, { name: '科幻' }],
            directors: [{ name: '林野' }],
            actors: mockActorAliasCredits(javCode) ?? [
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

export const hostScraperEngine = createMockScraperEngine()
