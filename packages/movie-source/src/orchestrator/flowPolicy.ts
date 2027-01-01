import type { MovieSourceId } from '../model/types.ts'

export type Drive115ChannelId
  = | 'drive115:list'
    | 'drive115:meta'
    | 'drive115:sidecar'
    | 'drive115:oshash'
    | 'drive115:playback'

export type IdentityFlowId = 'identity:wikidata' | 'identity:bangumi-data' | 'identity:anime-offline-database'

export type FlowMemberId = MovieSourceId | Drive115ChannelId | IdentityFlowId

export type FlowMemberKind = 'movie-source' | 'drive115-channel' | 'identity-source'

export type FlowIsolationGroup = MovieSourceId | 'drive115:playback' | 'drive115:background' | (string & {})

export interface MemberFlowAdaptivePacing {
  readonly maxIntervalMs: number
  readonly backoffFactor: number
  readonly recoverStepRatio: number
  readonly recoverAfterSuccesses: number
}

/**
 * 软限流让行退避：当源连续返回「快速空结果」（如软限流时仍 200 但始终无命中）时，
 * 暂时跳过该源并让其他源先服务，冷却到期后允许探测恢复；真实匹配成功即清零。
 */
export interface MemberFlowYieldBackoff {
  /** 仅当真实网络耗时不超过该值时才计入快速空结果 */
  readonly maxElapsedMs: number
  /** 连续快速空结果达到该次数后让行 */
  readonly threshold: number
  /** 首次让行冷却时长（毫秒） */
  readonly cooldownMs: number
  /** 指数退避后的冷却上限（毫秒） */
  readonly maxCooldownMs: number
}

export interface MemberFlowPolicy<Id extends FlowMemberId = FlowMemberId> {
  readonly id: Id
  readonly kind: FlowMemberKind
  readonly isolationGroup: FlowIsolationGroup
  readonly concurrency: {
    readonly max: number
    readonly foregroundReserve?: number
  }
  readonly pacing: {
    readonly scope: 'lookup' | 'http'
    readonly foregroundMinIntervalMs: number
    readonly backgroundMinIntervalMs: number
    readonly adaptive?: MemberFlowAdaptivePacing
  }
  readonly timeout: {
    readonly queueBudgetMs: number
    readonly requestBudgetMs: number
  }
  readonly circuitBreaker: {
    readonly failureThreshold: number
    readonly degradedLatencyMs: number
    readonly baseCooldownMs: number
    readonly maxCooldownMs: number
    readonly retryAfterClampMs: readonly [number, number]
    readonly jitterRatio: number
  }
  readonly errorSignals: {
    readonly rateLimitStatuses: readonly number[]
    readonly rateLimitCodes?: readonly (number | string)[]
    readonly challengeStatuses?: readonly number[]
    readonly challengeCodes?: readonly (number | string)[]
    readonly allowRedirect?: boolean
  }
  readonly cache: {
    readonly bypassLimiterOnHit: boolean
  }
  /**
   * 队列溢出让行阈值：当此源预计排队等待超过阈值时，本次查询允许先尝试下一候选源，
   * 避免慢节拍主源把其他键堵在队列里；此源仍保留在剩余候选中，其他源未命中时继续按顺序回退。
   */
  readonly queueOverflow?: {
    readonly thresholdMs: number
  }
  readonly yieldBackoff?: MemberFlowYieldBackoff
}

export interface MemberFlowPolicyOverride {
  readonly isolationGroup?: FlowIsolationGroup
  readonly concurrency?: Partial<MemberFlowPolicy['concurrency']>
  readonly pacing?: Partial<Omit<MemberFlowPolicy['pacing'], 'adaptive'>> & {
    readonly adaptive?: Partial<MemberFlowAdaptivePacing>
  }
  readonly timeout?: Partial<MemberFlowPolicy['timeout']>
  readonly circuitBreaker?: Partial<MemberFlowPolicy['circuitBreaker']>
  readonly errorSignals?: Partial<MemberFlowPolicy['errorSignals']>
  readonly cache?: Partial<MemberFlowPolicy['cache']>
  readonly queueOverflow?: MemberFlowPolicy['queueOverflow']
  readonly yieldBackoff?: MemberFlowYieldBackoff
}

export interface FlowPolicyRegistry {
  get: <Id extends FlowMemberId>(id: Id) => MemberFlowPolicy<Id>
  getAll: () => Readonly<Record<FlowMemberId, MemberFlowPolicy>>
  setOverride: <Id extends FlowMemberId>(id: Id, override: MemberFlowPolicyOverride) => MemberFlowPolicy<Id>
  clearOverride: (id?: FlowMemberId) => void
}

export const DRIVE115_CHANNEL_IDS: readonly Drive115ChannelId[] = Object.freeze([
  'drive115:list',
  'drive115:meta',
  'drive115:sidecar',
  'drive115:oshash',
  'drive115:playback',
] as const)

const RATE_LIMIT_429 = Object.freeze([429] as const)
const CHALLENGE_DEFAULT = Object.freeze([418] as const)
const CHALLENGE_STRICT = Object.freeze([403, 418] as const)
const CHALLENGE_REDIRECT = Object.freeze([403, 418, 302] as const)

const DRIVE115_RATE_LIMIT_STATUSES = Object.freeze([429, 405] as const)
const DRIVE115_RATE_LIMIT_CODES = Object.freeze([590075, 'RATE_LIMITED'] as const)
const DRIVE115_CHALLENGE_CODES = Object.freeze([911, 'CAPTCHA_REQUIRED'] as const)

function freezePolicy<Id extends FlowMemberId>(policy: MemberFlowPolicy<Id>): MemberFlowPolicy<Id> {
  return Object.freeze({
    ...policy,
    concurrency: Object.freeze({ ...policy.concurrency }),
    pacing: Object.freeze({
      ...policy.pacing,
      ...(policy.pacing.adaptive ? { adaptive: Object.freeze({ ...policy.pacing.adaptive }) } : {}),
    }),
    timeout: Object.freeze({ ...policy.timeout }),
    circuitBreaker: Object.freeze({
      ...policy.circuitBreaker,
      retryAfterClampMs: Object.freeze([
        policy.circuitBreaker.retryAfterClampMs[0],
        policy.circuitBreaker.retryAfterClampMs[1],
      ] as const),
    }),
    errorSignals: Object.freeze({
      ...policy.errorSignals,
      rateLimitStatuses: Object.freeze([...policy.errorSignals.rateLimitStatuses]),
      ...(policy.errorSignals.rateLimitCodes ? { rateLimitCodes: Object.freeze([...policy.errorSignals.rateLimitCodes]) } : {}),
      ...(policy.errorSignals.challengeStatuses ? { challengeStatuses: Object.freeze([...policy.errorSignals.challengeStatuses]) } : {}),
      ...(policy.errorSignals.challengeCodes ? { challengeCodes: Object.freeze([...policy.errorSignals.challengeCodes]) } : {}),
    }),
    cache: Object.freeze({ ...policy.cache }),
    ...(policy.queueOverflow ? { queueOverflow: Object.freeze({ ...policy.queueOverflow }) } : {}),
    ...(policy.yieldBackoff ? { yieldBackoff: Object.freeze({ ...policy.yieldBackoff }) } : {}),
  })
}

function identityFlowPolicy(id: IdentityFlowId, intervalMs: number, requestBudgetMs: number) {
  return freezePolicy({
    id,
    kind: 'identity-source',
    isolationGroup: id,
    concurrency: { max: 1 },
    pacing: { scope: 'http', foregroundMinIntervalMs: intervalMs, backgroundMinIntervalMs: intervalMs },
    timeout: { queueBudgetMs: 0, requestBudgetMs },
    circuitBreaker: {
      failureThreshold: 2,
      degradedLatencyMs: requestBudgetMs,
      baseCooldownMs: 60_000,
      maxCooldownMs: 15 * 60_000,
      retryAfterClampMs: [60_000, 15 * 60_000],
      jitterRatio: 0,
    },
    errorSignals: { rateLimitStatuses: [429, 503], challengeStatuses: [403, 418] },
    cache: { bypassLimiterOnHit: true },
  })
}

function javLookupPolicy(id: 'JavDB' | 'AVBase') {
  return freezePolicy({
    id,
    kind: 'movie-source',
    isolationGroup: id,
    concurrency: { max: 1 },
    pacing: {
      scope: 'lookup',
      foregroundMinIntervalMs: 1_000,
      backgroundMinIntervalMs: 1_500,
      adaptive: {
        maxIntervalMs: 6_000,
        backoffFactor: 2,
        recoverStepRatio: 0.15,
        recoverAfterSuccesses: 4,
      },
    },
    timeout: { queueBudgetMs: 3_500, requestBudgetMs: 3_500 },
    circuitBreaker: {
      failureThreshold: 3,
      degradedLatencyMs: 2_500,
      baseCooldownMs: 60_000,
      maxCooldownMs: 5 * 60_000,
      retryAfterClampMs: [15_000, 5 * 60_000],
      jitterRatio: 0.1,
    },
    errorSignals: {
      rateLimitStatuses: RATE_LIMIT_429,
      challengeStatuses: CHALLENGE_STRICT,
      allowRedirect: false,
    },
    cache: { bypassLimiterOnHit: true },
  })
}

export const DEFAULT_MEMBER_FLOW_POLICIES: Readonly<Record<FlowMemberId, MemberFlowPolicy>> = Object.freeze({
  'identity:wikidata': identityFlowPolicy('identity:wikidata', 650, 3_500),
  'identity:bangumi-data': identityFlowPolicy('identity:bangumi-data', 1_000, 15_000),
  'identity:anime-offline-database': identityFlowPolicy('identity:anime-offline-database', 1_000, 20_000),
  'JavDB': javLookupPolicy('JavDB'),
  'AVBase': javLookupPolicy('AVBase'),
  'LibreDMM': freezePolicy({
    ...javLookupPolicy('AVBase'),
    id: 'LibreDMM',
    isolationGroup: 'LibreDMM',
    pacing: { scope: 'lookup', foregroundMinIntervalMs: 5_000, backgroundMinIntervalMs: 5_000 },
    timeout: { queueBudgetMs: 12_000, requestBudgetMs: 6_000 },
  }),
  'JavBus': freezePolicy({
    id: 'JavBus',
    kind: 'movie-source',
    isolationGroup: 'JavBus',
    concurrency: { max: 1 },
    pacing: { scope: 'lookup', foregroundMinIntervalMs: 600, backgroundMinIntervalMs: 1_200 },
    timeout: { queueBudgetMs: 2_500, requestBudgetMs: 2_500 },
    circuitBreaker: {
      failureThreshold: 3,
      degradedLatencyMs: 2_500,
      baseCooldownMs: 15 * 60_000,
      maxCooldownMs: 30 * 60_000,
      retryAfterClampMs: [60_000, 30 * 60_000],
      jitterRatio: 0.1,
    },
    errorSignals: {
      rateLimitStatuses: RATE_LIMIT_429,
      challengeStatuses: CHALLENGE_REDIRECT,
      allowRedirect: false,
    },
    cache: { bypassLimiterOnHit: true },
  }),
  'Douban': freezePolicy({
    id: 'Douban',
    kind: 'movie-source',
    isolationGroup: 'Douban',
    concurrency: { max: 1 },
    pacing: {
      scope: 'http',
      foregroundMinIntervalMs: 400,
      backgroundMinIntervalMs: 800,
      adaptive: {
        maxIntervalMs: 1_600,
        backoffFactor: 1.5,
        recoverStepRatio: 0.15,
        recoverAfterSuccesses: 3,
      },
    },
    timeout: { queueBudgetMs: 3_500, requestBudgetMs: 4_000 },
    circuitBreaker: {
      failureThreshold: 3,
      degradedLatencyMs: 2_500,
      baseCooldownMs: 5 * 60_000,
      maxCooldownMs: 10 * 60_000,
      retryAfterClampMs: [30_000, 10 * 60_000],
      jitterRatio: 0.1,
    },
    errorSignals: {
      rateLimitStatuses: RATE_LIMIT_429,
      challengeStatuses: CHALLENGE_REDIRECT,
    },
    cache: { bypassLimiterOnHit: true },
    queueOverflow: { thresholdMs: 600 },
    yieldBackoff: {
      maxElapsedMs: 350,
      threshold: 4,
      cooldownMs: 15_000,
      maxCooldownMs: 120_000,
    },
  }),
  'JustWatch': freezePolicy({
    id: 'JustWatch',
    kind: 'movie-source',
    isolationGroup: 'JustWatch',
    /** 保守单并发：403 challenge 立即熔断期间避免并发第二路请求放大风控计数 */
    concurrency: { max: 1 },
    pacing: { scope: 'lookup', foregroundMinIntervalMs: 300, backgroundMinIntervalMs: 300 },
    timeout: { queueBudgetMs: 2_500, requestBudgetMs: 2_500 },
    circuitBreaker: {
      failureThreshold: 3,
      degradedLatencyMs: 2_500,
      baseCooldownMs: 60_000,
      maxCooldownMs: 5 * 60_000,
      retryAfterClampMs: [10_000, 5 * 60_000],
      jitterRatio: 0.1,
    },
    errorSignals: {
      rateLimitStatuses: RATE_LIMIT_429,
      challengeStatuses: CHALLENGE_STRICT,
    },
    cache: { bypassLimiterOnHit: true },
  }),
  'Cinemeta': freezePolicy({
    id: 'Cinemeta',
    kind: 'movie-source',
    isolationGroup: 'Cinemeta',
    concurrency: { max: 24 },
    pacing: {
      scope: 'http',
      foregroundMinIntervalMs: 25,
      backgroundMinIntervalMs: 25,
      adaptive: {
        maxIntervalMs: 3_000,
        backoffFactor: 1.5,
        recoverStepRatio: 0.15,
        recoverAfterSuccesses: 3,
      },
    },
    timeout: { queueBudgetMs: 3_000, requestBudgetMs: 3_500 },
    circuitBreaker: {
      failureThreshold: 3,
      degradedLatencyMs: 2_500,
      baseCooldownMs: 60_000,
      maxCooldownMs: 5 * 60_000,
      retryAfterClampMs: [10_000, 5 * 60_000],
      jitterRatio: 0.1,
    },
    errorSignals: {
      rateLimitStatuses: RATE_LIMIT_429,
      challengeStatuses: CHALLENGE_STRICT,
    },
    cache: { bypassLimiterOnHit: true },
  }),
  'Bangumi': freezePolicy({
    id: 'Bangumi',
    kind: 'movie-source',
    isolationGroup: 'Bangumi',
    concurrency: { max: 8 },
    pacing: {
      scope: 'lookup',
      foregroundMinIntervalMs: 100,
      backgroundMinIntervalMs: 100,
      adaptive: {
        maxIntervalMs: 2_000,
        backoffFactor: 1.5,
        recoverStepRatio: 0.2,
        recoverAfterSuccesses: 3,
      },
    },
    timeout: { queueBudgetMs: 3_000, requestBudgetMs: 2_800 },
    circuitBreaker: {
      failureThreshold: 3,
      degradedLatencyMs: 2_000,
      baseCooldownMs: 60_000,
      maxCooldownMs: 5 * 60_000,
      retryAfterClampMs: [10_000, 5 * 60_000],
      jitterRatio: 0.1,
    },
    errorSignals: {
      rateLimitStatuses: RATE_LIMIT_429,
      challengeStatuses: CHALLENGE_DEFAULT,
    },
    cache: { bypassLimiterOnHit: true },
  }),
  'IMDb': freezePolicy({
    id: 'IMDb',
    kind: 'movie-source',
    isolationGroup: 'IMDb',
    concurrency: { max: 12 },
    pacing: { scope: 'lookup', foregroundMinIntervalMs: 30, backgroundMinIntervalMs: 30 },
    timeout: { queueBudgetMs: 2_000, requestBudgetMs: 2_000 },
    circuitBreaker: {
      failureThreshold: 3,
      degradedLatencyMs: 2_500,
      baseCooldownMs: 60_000,
      maxCooldownMs: 5 * 60_000,
      retryAfterClampMs: [10_000, 5 * 60_000],
      jitterRatio: 0.1,
    },
    errorSignals: {
      rateLimitStatuses: RATE_LIMIT_429,
      challengeStatuses: CHALLENGE_DEFAULT,
    },
    cache: { bypassLimiterOnHit: true },
  }),
  'TVmaze': freezePolicy({
    id: 'TVmaze',
    kind: 'movie-source',
    isolationGroup: 'TVmaze',
    concurrency: { max: 3 },
    pacing: { scope: 'lookup', foregroundMinIntervalMs: 200, backgroundMinIntervalMs: 200 },
    timeout: { queueBudgetMs: 2_500, requestBudgetMs: 2_500 },
    circuitBreaker: {
      failureThreshold: 3,
      degradedLatencyMs: 2_500,
      baseCooldownMs: 30_000,
      maxCooldownMs: 5 * 60_000,
      retryAfterClampMs: [10_000, 5 * 60_000],
      jitterRatio: 0.1,
    },
    errorSignals: {
      rateLimitStatuses: RATE_LIMIT_429,
      challengeStatuses: CHALLENGE_DEFAULT,
    },
    cache: { bypassLimiterOnHit: true },
  }),
  'AniList': freezePolicy({
    id: 'AniList',
    kind: 'movie-source',
    isolationGroup: 'AniList',
    concurrency: { max: 2 },
    pacing: { scope: 'lookup', foregroundMinIntervalMs: 700, backgroundMinIntervalMs: 700 },
    timeout: { queueBudgetMs: 2_500, requestBudgetMs: 2_500 },
    circuitBreaker: {
      failureThreshold: 3,
      degradedLatencyMs: 2_500,
      baseCooldownMs: 60_000,
      maxCooldownMs: 5 * 60_000,
      retryAfterClampMs: [15_000, 5 * 60_000],
      jitterRatio: 0.1,
    },
    errorSignals: {
      rateLimitStatuses: RATE_LIMIT_429,
      challengeStatuses: CHALLENGE_DEFAULT,
    },
    cache: { bypassLimiterOnHit: true },
  }),
  'TMDB': freezePolicy({
    id: 'TMDB',
    kind: 'movie-source',
    isolationGroup: 'TMDB',
    concurrency: { max: 3, foregroundReserve: 1 },
    pacing: { scope: 'lookup', foregroundMinIntervalMs: 150, backgroundMinIntervalMs: 150 },
    timeout: { queueBudgetMs: 3_500, requestBudgetMs: 3_500 },
    circuitBreaker: {
      failureThreshold: 3,
      degradedLatencyMs: 2_500,
      baseCooldownMs: 30_000,
      maxCooldownMs: 5 * 60_000,
      retryAfterClampMs: [10_000, 5 * 60_000],
      jitterRatio: 0.1,
    },
    errorSignals: {
      rateLimitStatuses: RATE_LIMIT_429,
      challengeStatuses: CHALLENGE_DEFAULT,
    },
    cache: { bypassLimiterOnHit: true },
  }),
  'StashDB': freezePolicy({
    id: 'StashDB',
    kind: 'movie-source',
    isolationGroup: 'StashDB',
    concurrency: { max: 2 },
    pacing: { scope: 'lookup', foregroundMinIntervalMs: 300, backgroundMinIntervalMs: 300 },
    timeout: { queueBudgetMs: 4_000, requestBudgetMs: 4_000 },
    circuitBreaker: {
      failureThreshold: 3,
      degradedLatencyMs: 2_500,
      baseCooldownMs: 30_000,
      maxCooldownMs: 5 * 60_000,
      retryAfterClampMs: [10_000, 5 * 60_000],
      jitterRatio: 0.1,
    },
    errorSignals: {
      rateLimitStatuses: RATE_LIMIT_429,
      challengeStatuses: CHALLENGE_DEFAULT,
    },
    cache: { bypassLimiterOnHit: true },
  }),
  'ThePornDB': freezePolicy({
    id: 'ThePornDB',
    kind: 'movie-source',
    isolationGroup: 'ThePornDB',
    concurrency: { max: 2 },
    pacing: { scope: 'lookup', foregroundMinIntervalMs: 300, backgroundMinIntervalMs: 300 },
    timeout: { queueBudgetMs: 4_000, requestBudgetMs: 4_000 },
    circuitBreaker: {
      failureThreshold: 3,
      degradedLatencyMs: 2_500,
      baseCooldownMs: 30_000,
      maxCooldownMs: 5 * 60_000,
      retryAfterClampMs: [10_000, 5 * 60_000],
      jitterRatio: 0.1,
    },
    errorSignals: {
      rateLimitStatuses: RATE_LIMIT_429,
      challengeStatuses: CHALLENGE_DEFAULT,
    },
    cache: { bypassLimiterOnHit: true },
  }),
  'drive115:list': freezePolicy({
    id: 'drive115:list',
    kind: 'drive115-channel',
    isolationGroup: 'drive115:background',
    concurrency: { max: 2 },
    pacing: { scope: 'http', foregroundMinIntervalMs: 150, backgroundMinIntervalMs: 200 },
    timeout: { queueBudgetMs: 10_000, requestBudgetMs: 15_000 },
    circuitBreaker: {
      failureThreshold: 3,
      degradedLatencyMs: 3_000,
      baseCooldownMs: 30_000,
      maxCooldownMs: 5 * 60_000,
      retryAfterClampMs: [5_000, 5 * 60_000],
      jitterRatio: 0.1,
    },
    errorSignals: {
      rateLimitStatuses: DRIVE115_RATE_LIMIT_STATUSES,
      rateLimitCodes: DRIVE115_RATE_LIMIT_CODES,
      challengeCodes: DRIVE115_CHALLENGE_CODES,
    },
    cache: { bypassLimiterOnHit: true },
  }),
  'drive115:meta': freezePolicy({
    id: 'drive115:meta',
    kind: 'drive115-channel',
    isolationGroup: 'drive115:background',
    concurrency: { max: 2 },
    pacing: { scope: 'http', foregroundMinIntervalMs: 150, backgroundMinIntervalMs: 200 },
    timeout: { queueBudgetMs: 10_000, requestBudgetMs: 15_000 },
    circuitBreaker: {
      failureThreshold: 3,
      degradedLatencyMs: 3_000,
      baseCooldownMs: 30_000,
      maxCooldownMs: 5 * 60_000,
      retryAfterClampMs: [5_000, 5 * 60_000],
      jitterRatio: 0.1,
    },
    errorSignals: {
      rateLimitStatuses: DRIVE115_RATE_LIMIT_STATUSES,
      rateLimitCodes: DRIVE115_RATE_LIMIT_CODES,
      challengeCodes: DRIVE115_CHALLENGE_CODES,
    },
    cache: { bypassLimiterOnHit: true },
  }),
  'drive115:sidecar': freezePolicy({
    id: 'drive115:sidecar',
    kind: 'drive115-channel',
    isolationGroup: 'drive115:background',
    concurrency: { max: 1 },
    pacing: { scope: 'http', foregroundMinIntervalMs: 300, backgroundMinIntervalMs: 500 },
    timeout: { queueBudgetMs: 10_000, requestBudgetMs: 15_000 },
    circuitBreaker: {
      failureThreshold: 3,
      degradedLatencyMs: 3_000,
      baseCooldownMs: 30_000,
      maxCooldownMs: 5 * 60_000,
      retryAfterClampMs: [5_000, 5 * 60_000],
      jitterRatio: 0.1,
    },
    errorSignals: {
      rateLimitStatuses: DRIVE115_RATE_LIMIT_STATUSES,
      rateLimitCodes: DRIVE115_RATE_LIMIT_CODES,
      challengeCodes: DRIVE115_CHALLENGE_CODES,
    },
    cache: { bypassLimiterOnHit: true },
  }),
  'drive115:oshash': freezePolicy({
    id: 'drive115:oshash',
    kind: 'drive115-channel',
    isolationGroup: 'drive115:background',
    concurrency: { max: 1 },
    pacing: { scope: 'http', foregroundMinIntervalMs: 500, backgroundMinIntervalMs: 1_000 },
    timeout: { queueBudgetMs: 10_000, requestBudgetMs: 15_000 },
    circuitBreaker: {
      failureThreshold: 3,
      degradedLatencyMs: 3_000,
      baseCooldownMs: 30_000,
      maxCooldownMs: 5 * 60_000,
      retryAfterClampMs: [5_000, 5 * 60_000],
      jitterRatio: 0.1,
    },
    errorSignals: {
      rateLimitStatuses: DRIVE115_RATE_LIMIT_STATUSES,
      rateLimitCodes: DRIVE115_RATE_LIMIT_CODES,
      challengeCodes: DRIVE115_CHALLENGE_CODES,
    },
    cache: { bypassLimiterOnHit: true },
  }),
  'drive115:playback': freezePolicy({
    id: 'drive115:playback',
    kind: 'drive115-channel',
    isolationGroup: 'drive115:playback',
    concurrency: { max: 2, foregroundReserve: 2 },
    pacing: { scope: 'http', foregroundMinIntervalMs: 0, backgroundMinIntervalMs: 0 },
    timeout: { queueBudgetMs: 5_000, requestBudgetMs: 12_000 },
    circuitBreaker: {
      failureThreshold: 3,
      degradedLatencyMs: 3_000,
      baseCooldownMs: 60_000,
      maxCooldownMs: 5 * 60_000,
      retryAfterClampMs: [15_000, 5 * 60_000],
      jitterRatio: 0.1,
    },
    errorSignals: {
      rateLimitStatuses: DRIVE115_RATE_LIMIT_STATUSES,
      rateLimitCodes: DRIVE115_RATE_LIMIT_CODES,
      challengeCodes: DRIVE115_CHALLENGE_CODES,
    },
    cache: { bypassLimiterOnHit: true },
  }),
})

export const FLOW_MEMBER_IDS: readonly FlowMemberId[] = Object.freeze(
  Object.keys(DEFAULT_MEMBER_FLOW_POLICIES) as FlowMemberId[],
)

const FLOW_MEMBER_ID_SET = new Set<string>(FLOW_MEMBER_IDS)
const DRIVE115_CHANNEL_ID_SET = new Set<string>(DRIVE115_CHANNEL_IDS)

export function isDrive115ChannelId(value: unknown): value is Drive115ChannelId {
  return typeof value === 'string' && DRIVE115_CHANNEL_ID_SET.has(value)
}

export function isFlowMemberId(value: unknown): value is FlowMemberId {
  return typeof value === 'string' && FLOW_MEMBER_ID_SET.has(value)
}

export function mergeMemberFlowPolicy<Id extends FlowMemberId>(
  base: MemberFlowPolicy<Id>,
  override?: MemberFlowPolicyOverride,
): MemberFlowPolicy<Id> {
  if (!override)
    return base
  const { adaptive: adaptiveOverride, ...pacingRest } = override.pacing ?? {}
  const adaptive = adaptiveOverride
    ? {
        maxIntervalMs: adaptiveOverride.maxIntervalMs ?? base.pacing.adaptive?.maxIntervalMs ?? base.pacing.backgroundMinIntervalMs * 4,
        backoffFactor: adaptiveOverride.backoffFactor ?? base.pacing.adaptive?.backoffFactor ?? 2,
        recoverStepRatio: adaptiveOverride.recoverStepRatio ?? base.pacing.adaptive?.recoverStepRatio ?? 0.15,
        recoverAfterSuccesses: adaptiveOverride.recoverAfterSuccesses ?? base.pacing.adaptive?.recoverAfterSuccesses ?? 3,
      }
    : base.pacing.adaptive

  return freezePolicy<Id>({
    ...base,
    ...(override.isolationGroup !== undefined ? { isolationGroup: override.isolationGroup } : {}),
    concurrency: {
      ...base.concurrency,
      ...override.concurrency,
    },
    pacing: {
      ...base.pacing,
      ...pacingRest,
      ...(adaptive ? { adaptive } : {}),
    },
    timeout: {
      ...base.timeout,
      ...override.timeout,
    },
    circuitBreaker: {
      ...base.circuitBreaker,
      ...override.circuitBreaker,
    },
    errorSignals: {
      ...base.errorSignals,
      ...override.errorSignals,
    },
    cache: {
      ...base.cache,
      ...override.cache,
    },
    ...(override.queueOverflow !== undefined || base.queueOverflow !== undefined
      ? { queueOverflow: override.queueOverflow ?? base.queueOverflow }
      : {}),
    ...(override.yieldBackoff !== undefined || base.yieldBackoff !== undefined
      ? {
          yieldBackoff: {
            ...(base.yieldBackoff ?? { maxElapsedMs: 500, threshold: 4, cooldownMs: 15_000, maxCooldownMs: 120_000 }),
            ...override.yieldBackoff,
          },
        }
      : {}),
  })
}

export function getMemberFlowPolicy<Id extends FlowMemberId>(
  id: Id,
  overrides?: Partial<Record<FlowMemberId, MemberFlowPolicyOverride>>,
): MemberFlowPolicy<Id> {
  const base = DEFAULT_MEMBER_FLOW_POLICIES[id] as MemberFlowPolicy<Id>
  return mergeMemberFlowPolicy(base, overrides?.[id])
}

export function createFlowPolicyRegistry(
  initialOverrides?: Partial<Record<FlowMemberId, MemberFlowPolicyOverride>>,
): FlowPolicyRegistry {
  const overrides = new Map<FlowMemberId, MemberFlowPolicyOverride>()
  if (initialOverrides) {
    for (const [id, override] of Object.entries(initialOverrides)) {
      if (isFlowMemberId(id) && override)
        overrides.set(id, override)
    }
  }

  function get<Id extends FlowMemberId>(id: Id): MemberFlowPolicy<Id> {
    const base = DEFAULT_MEMBER_FLOW_POLICIES[id] as MemberFlowPolicy<Id>
    return mergeMemberFlowPolicy(base, overrides.get(id))
  }

  function getAll(): Readonly<Record<FlowMemberId, MemberFlowPolicy>> {
    const entries = FLOW_MEMBER_IDS.map(id => [id, get(id)] as const)
    return Object.freeze(Object.fromEntries(entries) as Record<FlowMemberId, MemberFlowPolicy>)
  }

  function setOverride<Id extends FlowMemberId>(
    id: Id,
    override: MemberFlowPolicyOverride,
  ): MemberFlowPolicy<Id> {
    const existing = overrides.get(id)
    const mergedBase = mergeMemberFlowPolicy(DEFAULT_MEMBER_FLOW_POLICIES[id] as MemberFlowPolicy<Id>, existing)
    const next = mergeMemberFlowPolicy(mergedBase, override)
    overrides.set(id, {
      isolationGroup: next.isolationGroup,
      concurrency: next.concurrency,
      pacing: next.pacing,
      timeout: next.timeout,
      circuitBreaker: next.circuitBreaker,
      errorSignals: next.errorSignals,
      cache: next.cache,
      ...(next.queueOverflow ? { queueOverflow: next.queueOverflow } : {}),
      ...(next.yieldBackoff ? { yieldBackoff: next.yieldBackoff } : {}),
    })
    return next
  }

  function clearOverride(id?: FlowMemberId): void {
    if (id)
      overrides.delete(id)
    else
      overrides.clear()
  }

  return {
    get,
    getAll,
    setOverride,
    clearOverride,
  }
}
