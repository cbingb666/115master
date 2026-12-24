/**
 * Account-level 115 request safety limits shared by MCP and Monkey.
 *
 * These are client-side conservative limits, not documented 115 server quotas.
 * The same constants feed the TLA+ verification model. Changing them requires
 * updating `.agents/skills/verify-115-request-limits` and its conformance tests.
 */
export const REQUEST_LIMITS = {
  /** Default account-wide request spacing: one request per second. */
  baseIntervalMs: 1_000,
  /** Configurable upper bound for request rate (requests per second). */
  maxConfiguredRatePerSecond: 2,
  /** Absolute ceiling the configuration may never exceed. */
  hardMaxRatePerSecond: 5,
  /** Hard floor for any configured interval: never faster than 5 requests/second. */
  hardMinIntervalMs: 200,
  /** Global in-flight request cap across business/auth/oss/media (burst = 1). */
  maxConcurrent: 1,
  /** 429 / 770004 / 405-account global quiet period. */
  breakerMs: 45 * 60 * 1_000,
  /** Minimum stop for HTTP 405 / WAF block. */
  wafMinStopMs: 60 * 1_000,
  /** After the quiet period, first half of the recovery hour runs at 4x spacing. */
  recoveryPhaseAMs: 30 * 60 * 1_000,
  /** Second half of the recovery hour runs at 2x spacing. */
  recoveryPhaseBMs: 30 * 60 * 1_000,
  /** Total recovery window; afterwards spacing returns to base. */
  recoveryTotalMs: 60 * 60 * 1_000,
  /** Default daily request budget for ordinary accounts. */
  dailyBudgetDefault: 10_000,
  /** Highest configurable daily budget (permanent VIP reference). */
  dailyBudgetMax: 15_000,
  /** MCP request queue wait ceiling. */
  queueWaitMs: 30_000,
} as const

export const REQUEST_RECOVERY_MULTIPLIERS = {
  phaseA: 4,
  phaseB: 2,
  normal: 1,
} as const

export type RequestLimitLane = 'business' | 'auth' | 'oss' | 'media'
export type RequestLimitOutcome = 'success' | 'failure' | 'rate' | 'waf' | 'verify' | 'relogin'

export const REQUEST_LIMIT_LANES: readonly RequestLimitLane[] = ['business', 'auth', 'oss', 'media']

const API_HOSTS = new Set([
  '115.com',
  'webapi.115.com',
  'proapi.115.com',
  'passportapi.115.com',
  'qrcodeapi.115.com',
  'captchaapi.115.com',
  'my.115.com',
  'aps.115.com',
  'uplb.115.com',
  'clouddownload.115.com',
  'anxia.com',
  'v.anxia.com',
  '115vod.com',
  'dl.115vod.com',
  'dl.115cdn.net',
  'cdnfhnfile.115cdn.net',
])

const MEDIA_SUFFIXES = ['.115cdn.net', '.115vod.com', '.anxia.com']
const OSS_BUCKET_HOST = /^[a-z0-9][a-z0-9-]{1,61}\.oss-[a-z0-9-]+\.aliyuncs\.com$/

export function is115Hostname(hostname: string): boolean {
  return API_HOSTS.has(hostname) || hostname.endsWith('.115.com') || MEDIA_SUFFIXES.some(suffix => hostname.endsWith(suffix))
}

export function is115OssHostname(hostname: string): boolean {
  return OSS_BUCKET_HOST.test(hostname)
}

/** True for every host a 115Master request must route through the account gate. */
export function is115RequestHostname(hostname: string): boolean {
  return is115Hostname(hostname) || is115OssHostname(hostname)
}

export function is115RequestUrl(input: string | URL): boolean {
  try {
    const url = typeof input === 'string' ? new URL(input) : input
    if (url.protocol !== 'https:' && url.protocol !== 'http:')
      return false
    return is115RequestHostname(url.hostname)
  }
  catch {
    return false
  }
}

/** Conservative lane classification used by browser-side gates and status output. */
export function classifyRequestLane(input: string | URL, method = 'GET'): { lane: RequestLimitLane, write: boolean } {
  const url = typeof input === 'string' ? new URL(input) : input
  const upper = method.toUpperCase()
  const get = upper === 'GET' || upper === 'HEAD'
  const write = !get
  if (is115OssHostname(url.hostname))
    return { lane: 'oss', write }
  if (/(?:^|\.)passportapi\.115\.com$|(?:^|\.)qrcodeapi\.115\.com$|(?:^|\.)captchaapi\.115\.com$/.test(url.hostname)
    || (url.hostname === 'webapi.115.com' && url.pathname === '/user/captcha')
    || (url.hostname === 'my.115.com' && (url.searchParams.get('ac') === 'get_user_aq' || url.searchParams.get('ct') === 'ajax'))) {
    return { lane: 'auth', write }
  }
  if (get && (MEDIA_SUFFIXES.some(suffix => url.hostname.endsWith(suffix))
    || /^\/api\/video\/m3u8\/[^/]+\.m3u8$/.test(url.pathname))) {
    return { lane: 'media', write }
  }
  return { lane: 'business', write }
}

export function recoveryMultiplier(now: number, recoveredAt: number | undefined): number {
  if (recoveredAt === undefined)
    return REQUEST_RECOVERY_MULTIPLIERS.normal
  const age = now - recoveredAt
  if (age < 0)
    return REQUEST_RECOVERY_MULTIPLIERS.phaseA
  if (age < REQUEST_LIMITS.recoveryPhaseAMs)
    return REQUEST_RECOVERY_MULTIPLIERS.phaseA
  if (age < REQUEST_LIMITS.recoveryPhaseAMs + REQUEST_LIMITS.recoveryPhaseBMs)
    return REQUEST_RECOVERY_MULTIPLIERS.phaseB
  return REQUEST_RECOVERY_MULTIPLIERS.normal
}

export function normalizeRatePerSecond(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed) || parsed < 1)
    return 1
  return Math.min(Math.floor(parsed), REQUEST_LIMITS.maxConfiguredRatePerSecond)
}

export function minIntervalMsForRate(ratePerSecond: unknown): number {
  const rate = normalizeRatePerSecond(ratePerSecond)
  return Math.max(REQUEST_LIMITS.hardMinIntervalMs, Math.ceil(1_000 / rate))
}

export function normalizeDailyBudget(value: unknown): number {
  if (value === undefined || value === null || value === '')
    return REQUEST_LIMITS.dailyBudgetDefault
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed) || parsed < 1)
    return REQUEST_LIMITS.dailyBudgetDefault
  return Math.min(Math.floor(parsed), REQUEST_LIMITS.dailyBudgetMax)
}

const WAF_MESSAGE_PATTERN = /访问过于频繁|请求被拦截|访问被阻断|安全威胁|安全防护/
const HTML_PAGE_PATTERN = /^\s*<(?:!doctype\s+html\b|html\b|head\b|title\b|body\b)/i
const WAF_PAGE_PATTERN = /\b(?:waf|web application firewall|request blocked)\b/i
const FREQUENT_MESSAGE_PATTERN = /操作(?:太|过于)频繁/

export function isWafPageText(text: string): boolean {
  const prefix = text.trimStart().slice(0, 8192)
  return (WAF_MESSAGE_PATTERN.test(prefix) && !prefix.startsWith('{'))
    || (HTML_PAGE_PATTERN.test(prefix) && WAF_PAGE_PATTERN.test(prefix))
}

/**
 * Classify a JSON 115 payload without side effects.
 * 770004 and 590075+frequent are account-level rate limits; 911 verification;
 * 99 / 990001 session expiry; HTTP 405 / WAF HTML is a block.
 */
export function classify115Payload(payload: unknown): RequestLimitOutcome | undefined {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload))
    return undefined
  const data = payload as Record<string, unknown>
  const rawCodes = [data.errNo, data.errno, data.errcode, data.code, data.msg_code, data.statuscode]
  const codes = rawCodes.flatMap((value) => {
    if (typeof value === 'number')
      return [value]
    if (typeof value === 'string' && /^\d+$/.test(value.trim()))
      return [Number(value)]
    return []
  })
  if (codes.includes(911))
    return 'verify'
  if (codes.includes(990001) || (data.state === false && codes.includes(99)))
    return 'relogin'
  if (codes.includes(770004))
    return 'rate'
  const frequent = data.state === false
    && [data.error, data.error_msg, data.message, data.msg].some(value => typeof value === 'string' && FREQUENT_MESSAGE_PATTERN.test(value))
  if (codes.includes(590075) && (frequent || data.state === false || data.state === 0 || data.state === '0'))
    return 'rate'
  if (data.state === true && codes.includes(590075))
    return 'rate'
  return undefined
}

/** UTC calendar day key used for the persisted daily request budget. */
export function budgetDayKey(now: number): string {
  return new Date(now).toISOString().slice(0, 10)
}

/** Next UTC midnight after `now`; used for retry hints when the budget is exhausted. */
export function nextBudgetResetAt(now: number): number {
  const date = new Date(now)
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1)
}
