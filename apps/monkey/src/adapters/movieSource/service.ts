import type { MovieSourceId, StashDBClientConfig } from '@115master/movie-source'
import type {
  JavBusProviderConfig,
  JavDBProviderConfig,
  MovieSourceClientConfigMap,
  MovieSourceClientFactory,
  MovieSourceClientMap,
  MovieSourceConfigPort,
  MovieSourceConfigSnapshot,
  ThePornDBConfig,
  TmdbProviderConfig,
} from '@115master/movie-source/service'
import {
  createMovieScraperService,
  createMovieSourceClient,
  DEFAULT_THEPORNDB_CONFIG,
} from '@115master/movie-source/service'
import { computed } from 'vue'
import {
  createHostJavBusClient,
  createHostJavDBClient,
  createHostStashDBClient,
  createHostThePornDBClient,
  createHostTmdbClient,
} from '@/adapters/movieSource/clients'
import {
  defaultCategoryOrders,
  defaultOrder,
  hasSavedSelection,
  normalizeOrder,
  readSelection,
  resolveStoredCategoryOrders,
} from '@/gallery/preferences/order'
import { historySessionSignal, readUid } from '@/pages/video/data/historyAccount'
import { getEffectiveStashDBConfig } from '@/preferences/stashDB'
import { getEffectiveThePornDBConfig, readThePornDB } from '@/preferences/thePornDB'
import { tmdbConfigId, tmdbToken } from '@/preferences/tmdb'
import { dataCache, MOVIE_CACHE_TTL_MS, MOVIE_NEGATIVE_TTL_MS } from '@/utils/cache'
import { userSettings } from '@/utils/userSettings'
import { calculateDriveOshash } from './oshash'
import { gmAnonymousTransport, gmBoundedTransport, gmRequestTransport } from './transport'

/** 同一登录会话内的官方旧列表预览共享一次账号核验。 */
const sessionAccountUid = computed(() => readUid(historySessionSignal.value).catch(() => undefined))

async function readAccountSourceOrder(): Promise<MovieSourceId[]> {
  try {
    if (!hasSavedSelection())
      return defaultOrder
    const uid = await sessionAccountUid.value
    const stored = uid && readSelection(uid)
    if (stored)
      return normalizeOrder(stored.order)
  }
  catch {}
  return defaultOrder
}

async function readAccountCategoryOrders() {
  try {
    if (!hasSavedSelection())
      return defaultCategoryOrders
    const uid = await sessionAccountUid.value
    const stored = uid && readSelection(uid)
    if (stored)
      return resolveStoredCategoryOrders(stored)
  }
  catch {}
  return defaultCategoryOrders
}

/** 宿主配置端口：桥接 userSettings / GM_getValue，100% 保持既有存储键名与格式不变。 */
export const monkeyMovieConfigPort: MovieSourceConfigPort = {
  getSnapshot(): MovieSourceConfigSnapshot {
    return {
      javOrigins: userSettings.value.javOrigins,
      stashDB: userSettings.value.stashDB,
      thePornDB: readThePornDB() ?? DEFAULT_THEPORNDB_CONFIG,
      tmdb: {
        configId: tmdbConfigId(),
        getToken: tmdbToken,
      },
    }
  },
  getSourceOrder: readAccountSourceOrder,
  getCategoryOrders: readAccountCategoryOrders,
}

/** 播放页生效配置快照（含开发环境环境变量预填）。 */
export function getEffectiveHostMovieConfigSnapshot(overrides: {
  javOrigins?: MovieSourceConfigSnapshot['javOrigins']
  stashDB?: MovieSourceConfigSnapshot['stashDB']
  thePornDB?: MovieSourceConfigSnapshot['thePornDB']
  tmdbConfigId?: string
} = {}): MovieSourceConfigSnapshot {
  return {
    javOrigins: overrides.javOrigins ?? userSettings.value.javOrigins,
    stashDB: overrides.stashDB ?? getEffectiveStashDBConfig(userSettings.value.stashDB),
    thePornDB: overrides.thePornDB ?? getEffectiveThePornDBConfig(readThePornDB()),
    tmdb: {
      configId: overrides.tmdbConfigId ?? tmdbConfigId(),
      getToken: tmdbToken,
    },
  }
}

export function watchHostJavOrigins(onChange: () => void) {
  return userSettings.watch('javOrigins', () => onChange())
}

/**
 * 经由 `@/adapters/movieSource/clients` 路由单文件 / 旧列表 / 连接测试客户端创建，
 * 保证 `vite.mock.config.ts` 的 mock alias 与现有测试替身继续无缝生效。
 */
const hostClientFactory: MovieSourceClientFactory = <Id extends MovieSourceId>(
  sourceId: Id,
  config: MovieSourceClientConfigMap[Id],
  transport: Parameters<MovieSourceClientFactory>[2],
  cacheOptions?: Parameters<MovieSourceClientFactory>[3],
): MovieSourceClientMap[Id] => {
  switch (sourceId) {
    case 'JavBus': {
      const options = config as JavBusProviderConfig
      return createHostJavBusClient(
        options.baseUrl,
        options.challengeGuard || options.allowRedirect !== undefined
          ? { allowRedirect: options.allowRedirect, challengeGuard: options.challengeGuard }
          : undefined,
      ) as MovieSourceClientMap[Id]
    }
    case 'JavDB':
      return createHostJavDBClient((config as JavDBProviderConfig).baseUrl) as MovieSourceClientMap[Id]
    case 'StashDB':
      return createHostStashDBClient(config as Readonly<StashDBClientConfig>) as MovieSourceClientMap[Id]
    case 'ThePornDB':
      return createHostThePornDBClient(config as Readonly<ThePornDBConfig>) as MovieSourceClientMap[Id]
    case 'TMDB': {
      const options = config as TmdbProviderConfig
      if (options.configId)
        return createHostTmdbClient(options.configId) as MovieSourceClientMap[Id]
      return createMovieSourceClient('TMDB', options, transport, cacheOptions) as MovieSourceClientMap[Id]
    }
    case 'Douban':
    case 'JustWatch':
    case 'IMDb':
    case 'TVmaze':
    case 'Bangumi':
    case 'AniList':
      return createMovieSourceClient(sourceId, config, transport, cacheOptions)
    default: {
      const _exhaustive: never = sourceId
      return _exhaustive
    }
  }
}

/** 宿主统一影片服务门面单例。 */
export const hostMovieService = createMovieScraperService({
  config: monkeyMovieConfigPort,
  transports: {
    anonymous: gmAnonymousTransport,
    credential: gmRequestTransport,
    bounded: gmBoundedTransport,
  },
  cache: {
    cache: dataCache,
    ttlMs: MOVIE_CACHE_TTL_MS,
    negativeTtlMs: MOVIE_NEGATIVE_TTL_MS,
  },
  oshash: {
    compute: ({ fileKey, size }, signal) => calculateDriveOshash({ pickCode: fileKey, size }, signal),
  },
  createClient: hostClientFactory,
  userAgent: '115Master/1.0 (https://github.com/cbingb666/115master)',
})
