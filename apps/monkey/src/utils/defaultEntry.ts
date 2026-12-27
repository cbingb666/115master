import { MASTER_BASE_URL } from '@/constants'
import { is115MobileEntry } from '@/magnet/origin'

export const USER_SETTINGS_STORAGE_KEY = '115Master_user_settings'
export const OFFICIAL_INTENT_PARAM = '__115master_official'
export const STAY_OFFICIAL_SESSION_KEY = '115Master_stay_official'
export const REDIRECT_GUARD_SESSION_KEY = '115Master_auto_enter_ts'
export const LAST_OFFICIAL_ENTRY_STORAGE_KEY = '115Master_last_official_entry'
export const REDIRECT_LOOP_WINDOW_MS = 5000
export const MASTER_LOGIN_URL = `${MASTER_BASE_URL}/#/login?redirect=/drive`

const OFFICIAL_ORIGIN = 'https://115.com'
const VALID_CID_PATTERN = /^[1-9]\d*$/
const CLASSIC_EXCLUDED_PARAMS = ['aid', 'ct', 'ac', 'nav', 'child', 'open'] as const

export type OfficialEntryKind = 'classic' | 'modern'
type DefaultEntryKind = OfficialEntryKind | 'home' | 'mobile'

export type DefaultEntryDecision
  = | { kind: 'ignore' }
    | { kind: 'stay-official', entryKind: DefaultEntryKind, cleanUrl?: string }
    | { kind: 'redirect', entryKind: DefaultEntryKind, targetUrl: string }

export interface DefaultEntryContext {
  href: string
  isTopWindow: boolean
  enabled: boolean
  stayOfficial: boolean
  lastRedirectAt: number | null
  now: number
}

export interface ParsedOfficialDriveEntry {
  entryKind: OfficialEntryKind
  cid?: string
  hasOfficialIntent: boolean
  cleanUrl?: string
}

export interface OfficialDriveUrlOptions {
  cid?: string
  entryKind?: OfficialEntryKind
  stayOfficial?: boolean
}

export interface DefaultEntryRuntime {
  href?: string
  isTopWindow?: boolean
  enabled?: boolean
  now?: number
  stop?: () => void
  replaceLocation?: (url: string) => void
  replaceHistoryState?: (url: string) => void
}

function normalizeCid(cid: string | null | undefined): string | undefined {
  return typeof cid === 'string' && VALID_CID_PATTERN.test(cid) ? cid : undefined
}

function hasEmptyOrAbsentTab(searchParams: URLSearchParams): boolean {
  return searchParams.getAll('tab').every(value => value === '')
}

function getSafeStorage(kind: 'localStorage' | 'sessionStorage'): Storage | undefined {
  if (typeof window === 'undefined')
    return undefined

  try {
    const storage = window[kind]
    if (
      storage
      && typeof storage.getItem === 'function'
      && typeof storage.setItem === 'function'
      && typeof storage.removeItem === 'function'
    ) {
      return storage
    }
  }
  catch {
    return undefined
  }

  return undefined
}

export function parseOfficialDriveEntry(href: string): ParsedOfficialDriveEntry | null {
  let url: URL
  try {
    url = new URL(href)
  }
  catch {
    return null
  }

  if (url.origin !== OFFICIAL_ORIGIN)
    return null

  const { searchParams } = url
  if (!hasEmptyOrAbsentTab(searchParams))
    return null

  let entryKind: OfficialEntryKind | undefined
  if (url.pathname === '/') {
    const modes = searchParams.getAll('mode')
    const isClassicHome = modes.length > 0
      && modes.every(value => value === 'wangpan')
      && !CLASSIC_EXCLUDED_PARAMS.some(param => searchParams.has(param))
    if (isClassicHome)
      entryKind = 'classic'
  }
  else {
    const normalizedPathname = url.pathname.replace(/\/+$/, '')
    const isModernPath = normalizedPathname === '/storage' || normalizedPathname === '/storage/allfiles'
    const hasValidMode = searchParams.getAll('mode').every(value => value === '' || value === 'wangpan')
    if (isModernPath && hasValidMode)
      entryKind = 'modern'
  }

  if (!entryKind)
    return null

  const hasOfficialIntent = searchParams.get(OFFICIAL_INTENT_PARAM) === '1'
  let cleanUrl: string | undefined
  if (searchParams.has(OFFICIAL_INTENT_PARAM)) {
    const cleaned = new URL(url.href)
    cleaned.searchParams.delete(OFFICIAL_INTENT_PARAM)
    cleanUrl = cleaned.href
  }

  return {
    entryKind,
    cid: normalizeCid(searchParams.get('cid')),
    hasOfficialIntent,
    cleanUrl,
  }
}

export function buildMasterDriveUrl(cid?: string): string {
  const validCid = normalizeCid(cid)
  return validCid ? `${MASTER_BASE_URL}/#/drive/all/${validCid}` : `${MASTER_BASE_URL}/#/drive`
}

export function extractOfficialCid(href: string): string | undefined {
  return parseOfficialDriveEntry(href)?.cid
}

export function detectOfficialEntryKind(href: string): OfficialEntryKind | undefined {
  return parseOfficialDriveEntry(href)?.entryKind
}

export function evaluateDefaultEntry(ctx: DefaultEntryContext): DefaultEntryDecision {
  if (!ctx.isTopWindow)
    return { kind: 'ignore' }

  const entry = parseOfficialDriveEntry(ctx.href)
  const mobileUrl = ctx.href.startsWith('https://m.115.com/') ? new URL(ctx.href) : undefined
  const mobile = mobileUrl !== undefined && is115MobileEntry(mobileUrl)
  if (!entry && !mobile && ctx.href !== `${OFFICIAL_ORIGIN}/`)
    return { kind: 'ignore' }

  const entryKind = entry?.entryKind ?? (mobile ? 'mobile' : 'home')

  if (mobile && mobileUrl.searchParams.get(OFFICIAL_INTENT_PARAM) === '1') {
    mobileUrl.searchParams.delete(OFFICIAL_INTENT_PARAM)
    return { kind: 'stay-official', entryKind, cleanUrl: mobileUrl.href }
  }

  if (entry?.hasOfficialIntent) {
    return {
      kind: 'stay-official',
      entryKind,
      cleanUrl: entry.cleanUrl,
    }
  }

  if (!ctx.enabled)
    return { kind: 'ignore' }

  if (ctx.stayOfficial) {
    return {
      kind: 'stay-official',
      entryKind,
    }
  }

  if (
    ctx.lastRedirectAt !== null
    && Number.isFinite(ctx.lastRedirectAt)
    && ctx.now - ctx.lastRedirectAt >= 0
    && ctx.now - ctx.lastRedirectAt < REDIRECT_LOOP_WINDOW_MS
  ) {
    return {
      kind: 'stay-official',
      entryKind,
    }
  }

  return {
    kind: 'redirect',
    entryKind,
    // 官网首页也可能是未登录的落地页，由 Space 登录守卫判断是否直接进入网盘。
    targetUrl: entry ? buildMasterDriveUrl(entry.cid) : MASTER_LOGIN_URL,
  }
}

export function readDefaultOpenMasterSetting(): boolean {
  const storage = getSafeStorage('localStorage')
  if (!storage)
    return false

  try {
    const raw = storage.getItem(USER_SETTINGS_STORAGE_KEY)
    if (raw === null)
      return false
    const parsed: unknown = JSON.parse(raw)
    return typeof parsed === 'object'
      && parsed !== null
      && 'defaultOpenMaster' in parsed
      && parsed.defaultOpenMaster === true
  }
  catch {
    return false
  }
}

export function isStayingOfficial(): boolean {
  const storage = getSafeStorage('sessionStorage')
  if (!storage)
    return false

  try {
    return storage.getItem(STAY_OFFICIAL_SESSION_KEY) === '1'
  }
  catch {
    return false
  }
}

export function markStayOfficial(): void {
  const storage = getSafeStorage('sessionStorage')
  if (!storage)
    return

  try {
    storage.setItem(STAY_OFFICIAL_SESSION_KEY, '1')
  }
  catch {}
}

export function clearStayOfficial(): void {
  const storage = getSafeStorage('sessionStorage')
  if (!storage)
    return

  try {
    storage.removeItem(STAY_OFFICIAL_SESSION_KEY)
  }
  catch {}
}

export function getLastOfficialEntry(): OfficialEntryKind {
  const storage = getSafeStorage('localStorage')
  if (!storage)
    return 'classic'

  try {
    return storage.getItem(LAST_OFFICIAL_ENTRY_STORAGE_KEY) === 'modern' ? 'modern' : 'classic'
  }
  catch {
    return 'classic'
  }
}

export function setLastOfficialEntry(kind: OfficialEntryKind): void {
  const storage = getSafeStorage('localStorage')
  if (!storage)
    return

  try {
    storage.setItem(LAST_OFFICIAL_ENTRY_STORAGE_KEY, kind)
  }
  catch {}
}

function readLastRedirectAt(): number | null {
  const storage = getSafeStorage('sessionStorage')
  if (!storage)
    return null

  try {
    const raw = storage.getItem(REDIRECT_GUARD_SESSION_KEY)
    if (raw === null || raw === '')
      return null
    const parsed = Number(raw)
    return Number.isFinite(parsed) ? parsed : null
  }
  catch {
    return null
  }
}

export function markEntryNavigation(timestamp = Date.now()): boolean {
  const storage = getSafeStorage('sessionStorage')
  if (!storage)
    return false

  try {
    storage.setItem(REDIRECT_GUARD_SESSION_KEY, String(timestamp))
    return true
  }
  catch {
    return false
  }
}

export function buildOfficialDriveUrl(options?: OfficialDriveUrlOptions): string {
  const entryKind = options?.entryKind ?? getLastOfficialEntry()
  const cid = normalizeCid(options?.cid) ?? '0'
  const stayOfficial = options?.stayOfficial ?? true
  const url = new URL(
    entryKind === 'modern'
      ? `${OFFICIAL_ORIGIN}/storage/allfiles`
      : `${OFFICIAL_ORIGIN}/`,
  )
  url.searchParams.set('cid', cid)
  if (entryKind === 'classic')
    url.searchParams.set('offset', '0')
  url.searchParams.set('mode', 'wangpan')
  if (stayOfficial)
    url.searchParams.set(OFFICIAL_INTENT_PARAM, '1')
  return url.href
}

function detectTopWindow(): boolean {
  if (typeof window === 'undefined')
    return false

  try {
    return window === window.top
  }
  catch {
    return false
  }
}

function stopWindowLoad(runtime?: DefaultEntryRuntime): void {
  try {
    if (runtime?.stop)
      runtime.stop()
    else
      window.stop?.()
  }
  catch {}
}

export function runDefaultEntryRedirect(runtime?: DefaultEntryRuntime): boolean {
  if (typeof window === 'undefined')
    return false

  const href = runtime?.href ?? window.location.href
  const isTopWindow = runtime?.isTopWindow ?? detectTopWindow()
  const now = runtime?.now ?? Date.now()

  const detectedKind = isTopWindow ? detectOfficialEntryKind(href) : undefined
  if (detectedKind)
    setLastOfficialEntry(detectedKind)

  const decision = evaluateDefaultEntry({
    href,
    isTopWindow,
    enabled: runtime?.enabled ?? readDefaultOpenMasterSetting(),
    stayOfficial: isStayingOfficial(),
    lastRedirectAt: readLastRedirectAt(),
    now,
  })

  switch (decision.kind) {
    case 'ignore':
      return false
    case 'stay-official': {
      if (decision.cleanUrl) {
        markStayOfficial()
        try {
          if (runtime?.replaceHistoryState)
            runtime.replaceHistoryState(decision.cleanUrl)
          else
            window.history.replaceState(window.history.state, '', decision.cleanUrl)
        }
        catch {
          return false
        }
      }
      return false
    }
    case 'redirect': {
      if (!markEntryNavigation(now) && decision.entryKind === 'mobile')
        return false
      stopWindowLoad(runtime)
      if (runtime?.replaceLocation)
        runtime.replaceLocation(decision.targetUrl)
      else
        window.location.replace(decision.targetUrl)
      return true
    }
    default: {
      const _exhaustive: never = decision
      return _exhaustive
    }
  }
}
