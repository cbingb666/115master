import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import process from 'node:process'
import { parseEnv } from 'node:util'

export type LiveCookieName = 'UID' | 'CID' | 'SEID' | 'KID'

export interface PlaywrightLiveCookie {
  name: LiveCookieName
  value: string
  domain: '.115.com'
  path: '/'
  secure: true
  httpOnly: true
  sameSite: 'Lax'
  expires?: number
}

export type CookieEnvErrorCode
  = | 'COOKIE_FILE_MISSING'
    | 'COOKIE_FILE_INSECURE'
    | 'COOKIE_FILE_UNREADABLE'
    | 'COOKIE_MISSING'
    | 'COOKIE_INVALID'

export type CookieLoadResult
  = | { ok: true, cookies: PlaywrightLiveCookie[], sourcePath: string }
    | { ok: false, code: CookieEnvErrorCode, message: string }

export interface ResolveCookieFileOptions {
  cookieFile?: string
  env?: NodeJS.ProcessEnv
}

export interface LoadCookieFileOptions {
  nowSeconds?: number
  checkPermissions?: boolean
}

export interface LoadLiveCookiesOptions extends ResolveCookieFileOptions, LoadCookieFileOptions {}

export const MASTER_115_COOKIE_ENV = 'MASTER_115_COOKIE'
export const MASTER_115_COOKIE_FILE_ENV = 'MASTER_115_COOKIE_FILE'

const CANONICAL_COOKIE_ORDER: readonly LiveCookieName[] = ['UID', 'CID', 'SEID', 'KID']
const LIVE_COOKIE_NAMES = new Set<string>(CANONICAL_COOKIE_ORDER)
const MAX_COOKIE_FILE_BYTES = 256 * 1024
const MAX_COOKIE_VALUE_LENGTH = 4096

export class CookieEnvError extends Error {
  readonly code: CookieEnvErrorCode

  constructor(code: CookieEnvErrorCode, message: string) {
    super(message)
    this.name = 'CookieEnvError'
    this.code = code
  }
}

function isLiveCookieName(name: unknown): name is LiveCookieName {
  return typeof name === 'string' && LIVE_COOKIE_NAMES.has(name)
}

function isValidCookieValue(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MAX_COOKIE_VALUE_LENGTH
    && !/[\r\n;\0]/.test(value)
}

function normalize115Domain(domain: unknown): { ok: true, isApex: boolean } | { ok: false } {
  if (domain === undefined)
    return { ok: true, isApex: true }
  if (typeof domain !== 'string')
    return { ok: false }
  const normalized = domain.trim().replace(/^\./, '').toLowerCase()
  if (normalized === '115.com')
    return { ok: true, isApex: true }
  if (normalized.endsWith('.115.com') && normalized.length > '.115.com'.length)
    return { ok: true, isApex: false }
  return { ok: false }
}

function normalizeExpiry(item: Record<string, unknown>, nowSeconds: number): { valid: boolean, expires?: number } {
  const raw = item.expirationDate ?? item.expires
  if (raw === undefined || raw === null || raw === -1)
    return { valid: true }
  if (typeof raw !== 'number' || !Number.isFinite(raw))
    return { valid: false }
  if (raw <= nowSeconds)
    return { valid: false }
  return { valid: true, expires: raw }
}

function buildCookie(name: LiveCookieName, value: string, expires?: number): PlaywrightLiveCookie {
  return {
    name,
    value,
    domain: '.115.com',
    path: '/',
    secure: true,
    httpOnly: true,
    sameSite: 'Lax',
    ...(expires !== undefined ? { expires } : {}),
  }
}

function sortCanonical(entries: Map<LiveCookieName, { cookie: PlaywrightLiveCookie, isApex: boolean }>): PlaywrightLiveCookie[] {
  const result: PlaywrightLiveCookie[] = []
  for (const name of CANONICAL_COOKIE_ORDER) {
    const entry = entries.get(name)
    if (entry)
      result.push(entry.cookie)
  }
  return result
}

function parseJsonCookies(trimmed: string, nowSeconds: number): PlaywrightLiveCookie[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  }
  catch {
    throw new CookieEnvError('COOKIE_INVALID', 'Invalid JSON cookie payload')
  }

  let items: unknown[]
  if (Array.isArray(parsed)) {
    items = parsed
  }
  else if (parsed && typeof parsed === 'object' && 'cookies' in parsed && Array.isArray((parsed as { cookies?: unknown }).cookies)) {
    items = (parsed as { cookies: unknown[] }).cookies
  }
  else {
    throw new CookieEnvError('COOKIE_INVALID', 'Cookie JSON must be an array or an object with a cookies array')
  }

  const collected = new Map<LiveCookieName, { cookie: PlaywrightLiveCookie, isApex: boolean }>()
  for (const rawItem of items) {
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem))
      continue
    const item = rawItem as Record<string, unknown>
    const rawName = item.name ?? item.key
    if (!isLiveCookieName(rawName) || !isValidCookieValue(item.value))
      continue
    const domain = normalize115Domain(item.domain)
    if (!domain.ok)
      continue
    const expiry = normalizeExpiry(item, nowSeconds)
    if (!expiry.valid)
      continue
    const existing = collected.get(rawName)
    if (!existing || domain.isApex || !existing.isApex)
      collected.set(rawName, { cookie: buildCookie(rawName, item.value, expiry.expires), isApex: domain.isApex })
  }

  const cookies = sortCanonical(collected)
  if (!cookies.length)
    throw new CookieEnvError('COOKIE_INVALID', 'No valid 115 auth cookies (UID/CID/SEID/KID) found')
  return cookies
}

function parseHeaderCookies(trimmed: string): PlaywrightLiveCookie[] {
  const header = trimmed.replace(/^cookie\s*:\s*/i, '')
  const collected = new Map<LiveCookieName, { cookie: PlaywrightLiveCookie, isApex: boolean }>()

  for (const segment of header.split(';')) {
    const part = segment.trim()
    if (!part)
      continue
    const eq = part.indexOf('=')
    if (eq <= 0)
      continue
    const name = part.slice(0, eq).trim()
    const value = part.slice(eq + 1).trim()
    if (!isLiveCookieName(name) || !isValidCookieValue(value))
      continue
    collected.set(name, { cookie: buildCookie(name, value), isApex: true })
  }

  const cookies = sortCanonical(collected)
  if (!cookies.length)
    throw new CookieEnvError('COOKIE_INVALID', 'No valid 115 auth cookies (UID/CID/SEID/KID) found')
  return cookies
}

/** Parse MASTER_115_COOKIE from a Cookie header string or Cookie-Editor / storageState JSON. */
export function parseLiveCookies(raw: string, nowSeconds = Date.now() / 1000): PlaywrightLiveCookie[] {
  const trimmed = raw.trim()
  if (!trimmed)
    throw new CookieEnvError('COOKIE_MISSING', `${MASTER_115_COOKIE_ENV} is empty`)
  if (trimmed.startsWith('[') || trimmed.startsWith('{'))
    return parseJsonCookies(trimmed, nowSeconds)
  return parseHeaderCookies(trimmed)
}

/** Format whitelisted 115 auth cookies into a single normalized env line. */
export function formatLiveCookieEnvLine(cookies: readonly PlaywrightLiveCookie[]): string {
  const header = cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; ')
  const encoded = header.includes('\'') ? JSON.stringify(header) : `'${header}'`
  return `${MASTER_115_COOKIE_ENV}=${encoded}\n`
}

/** User-level global cookie file path (~/.config/115master/live-cookie.env, respecting XDG_CONFIG_HOME). */
export function defaultSharedCookieFilePath(env: NodeJS.ProcessEnv = process.env): string {
  const configHome = env.XDG_CONFIG_HOME?.trim()
  const base = configHome && isAbsolute(configHome) ? configHome : join(homedir(), '.config')
  return join(base, '115master', 'live-cookie.env')
}

export function resolveCookieFilePath(options: ResolveCookieFileOptions = {}): string {
  const env = options.env ?? process.env
  const explicit = options.cookieFile?.trim() || env[MASTER_115_COOKIE_FILE_ENV]?.trim()
  if (explicit)
    return resolve(explicit)
  return defaultSharedCookieFilePath(env)
}

function extractRawCookieValue(content: string): string | undefined {
  const trimmed = content.trim()
  if (!trimmed)
    return undefined
  if (trimmed.startsWith('[') || trimmed.startsWith('{'))
    return trimmed

  const parsed = parseEnv(content)
  if (Object.hasOwn(parsed, MASTER_115_COOKIE_ENV)) {
    const value = parsed[MASTER_115_COOKIE_ENV]?.trim()
    return value || undefined
  }

  if (!/[\r\n]/.test(trimmed) && /^(?:cookie\s*:\s*)?(?:UID|CID|SEID|KID)=/i.test(trimmed))
    return trimmed

  return undefined
}

function hasErrnoCode(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code
}

/** Load and validate 115 auth cookies from a local 0600 file without ever echoing cookie values. */
export async function loadLiveCookiesFromFile(
  filePath: string,
  options: LoadCookieFileOptions = {},
): Promise<CookieLoadResult> {
  const sourcePath = resolve(filePath)
  const checkPermissions = options.checkPermissions ?? process.platform !== 'win32'
  let content: string

  try {
    const flags = process.platform === 'win32'
      ? constants.O_RDONLY
      : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    const handle = await open(sourcePath, flags)
    try {
      const stat = await handle.stat()
      if (!stat.isFile()) {
        return { ok: false, code: 'COOKIE_FILE_UNREADABLE', message: 'Cookie source path is not a regular file' }
      }
      if (checkPermissions && (stat.mode & 0o077) !== 0) {
        return {
          ok: false,
          code: 'COOKIE_FILE_INSECURE',
          message: 'Cookie file must have 0600 permissions (run chmod 600 on the file)',
        }
      }
      if (stat.size > MAX_COOKIE_FILE_BYTES) {
        return { ok: false, code: 'COOKIE_FILE_UNREADABLE', message: 'Cookie file exceeds maximum allowed size' }
      }
      content = await handle.readFile('utf8')
    }
    finally {
      await handle.close()
    }
  }
  catch (error) {
    if (hasErrnoCode(error, 'ENOENT')) {
      return {
        ok: false,
        code: 'COOKIE_FILE_MISSING',
        message: 'Cookie file does not exist (run pnpm playwright:115-debug:cookie to configure ~/.config/115master/live-cookie.env)',
      }
    }
    return { ok: false, code: 'COOKIE_FILE_UNREADABLE', message: 'Cannot read cookie file' }
  }

  try {
    const raw = extractRawCookieValue(content)
    if (!raw) {
      return {
        ok: false,
        code: 'COOKIE_MISSING',
        message: `${MASTER_115_COOKIE_ENV} is missing or empty in the cookie file`,
      }
    }
    const cookies = parseLiveCookies(raw, options.nowSeconds)
    return { ok: true, cookies, sourcePath }
  }
  catch (error) {
    if (error instanceof CookieEnvError)
      return { ok: false, code: error.code, message: error.message }
    return { ok: false, code: 'COOKIE_INVALID', message: 'Failed to parse 115 auth cookies' }
  }
}

/**
 * Load 115 auth cookies from MASTER_115_COOKIE_FILE (if set) or the global
 * user cookie file (~/.config/115master/live-cookie.env, respecting XDG_CONFIG_HOME).
 */
export async function loadLiveCookies(options: LoadLiveCookiesOptions = {}): Promise<CookieLoadResult> {
  const filePath = resolveCookieFilePath(options)
  return loadLiveCookiesFromFile(filePath, {
    nowSeconds: options.nowSeconds,
    checkPermissions: options.checkPermissions,
  })
}
