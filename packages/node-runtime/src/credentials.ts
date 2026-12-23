import { randomUUID } from 'node:crypto'
import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs'
import { chmod, mkdir, open, rename, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import process from 'node:process'
import { parseEnv } from 'node:util'

export const MASTER_115_CREDENTIALS_FILE_ENV = 'MASTER_115_CREDENTIALS_FILE'
export const MASTER_115_COOKIE_ENV = 'MASTER_115_COOKIE'
export const STASHDB_ENDPOINT_ENV = 'STASHDB_ENDPOINT'
export const STASHDB_API_KEY_ENV = 'STASHDB_API_KEY'
export const THEPORNDB_API_KEY_ENV = 'THEPORNDB_API_KEY'
export const TMDB_API_KEY_ENV = 'TMDB_API_KEY'

export const DEFAULT_STASHDB_ENDPOINT = 'https://stashdb.org/graphql'
export const MAX_CREDENTIALS_FILE_BYTES = 256 * 1024

export const CREDENTIAL_KEYS = [
  MASTER_115_COOKIE_ENV,
  STASHDB_ENDPOINT_ENV,
  STASHDB_API_KEY_ENV,
  THEPORNDB_API_KEY_ENV,
  TMDB_API_KEY_ENV,
] as const

export type CredentialKey = (typeof CREDENTIAL_KEYS)[number]

export type CredentialsFileErrorCode
  = | 'CREDENTIALS_FILE_INSECURE'
    | 'CREDENTIALS_FILE_UNREADABLE'

export type StashDBCredentialsErrorCode
  = | CredentialsFileErrorCode
    | 'STASHDB_ENDPOINT_OVERRIDE_REQUIRES_KEY'

export type CredentialSource = 'env' | 'file' | 'none'

export interface ResolveCredentialsFileOptions {
  filePath?: string
  env?: NodeJS.ProcessEnv
}

export interface ReadCredentialsFileOptions {
  checkPermissions?: boolean
}

export interface ResolveCredentialsOptions extends ResolveCredentialsFileOptions, ReadCredentialsFileOptions {
  forceReadFile?: boolean
}

export interface UpdateCredentialsFileOptions extends ResolveCredentialsFileOptions, ReadCredentialsFileOptions {}

export type CredentialsFileReadResult
  = | { ok: true, exists: boolean, filePath: string, values: Record<string, string> }
    | { ok: false, code: CredentialsFileErrorCode, filePath: string, message: string }

export type ResolveCredentialsResult<K extends string>
  = | {
    ok: true
    filePath: string
    fileExists: boolean
    values: Record<K, string | undefined>
    sources: Record<K, CredentialSource>
  }
  | {
    ok: false
    code: CredentialsFileErrorCode
    filePath: string
    message: string
  }

export type ResolveStashDBCredentialsResult
  = | {
    ok: true
    filePath: string
    fileExists: boolean
    endpoint: string | undefined
    apiKey: string | undefined
    sources: {
      STASHDB_ENDPOINT: CredentialSource
      STASHDB_API_KEY: CredentialSource
    }
  }
  | {
    ok: false
    code: StashDBCredentialsErrorCode
    filePath: string
    message: string
  }

export interface UpdateCredentialsFileResult {
  filePath: string
  updatedKeys: string[]
}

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

export type CookieParseErrorCode = 'COOKIE_MISSING' | 'COOKIE_INVALID' | 'COOKIE_EXPIRED'

export interface ParsedLiveCookiesResult {
  cookies: PlaywrightLiveCookie[]
  expiredNames: LiveCookieName[]
}

export class CredentialsFileError extends Error {
  readonly code: CredentialsFileErrorCode

  constructor(code: CredentialsFileErrorCode, message: string) {
    super(message)
    this.name = 'CredentialsFileError'
    this.code = code
  }
}

export class CookieParseError extends Error {
  readonly code: CookieParseErrorCode

  constructor(code: CookieParseErrorCode, message: string) {
    super(message)
    this.name = 'CookieParseError'
    this.code = code
  }
}

const CANONICAL_COOKIE_ORDER: readonly LiveCookieName[] = ['UID', 'CID', 'SEID', 'KID']
const LIVE_COOKIE_NAMES = new Set<string>(CANONICAL_COOKIE_ORDER)
const MAX_COOKIE_VALUE_LENGTH = 4096
const VALID_ENV_KEY_RE = /^[A-Z_][A-Z0-9_]*$/

function hasErrnoCode(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code
}

function resolveHomeDir(env: NodeJS.ProcessEnv): string {
  if (process.platform === 'win32') {
    const winHome = env.USERPROFILE?.trim()
    if (winHome && isAbsolute(winHome))
      return winHome
  }
  else {
    const posixHome = env.HOME?.trim()
    if (posixHome && isAbsolute(posixHome))
      return posixHome
  }
  return homedir()
}

/** User-level global credentials file path (~/.config/115master/credentials.env, respecting XDG_CONFIG_HOME). */
export function defaultCredentialsFilePath(env: NodeJS.ProcessEnv = process.env): string {
  const configHome = env.XDG_CONFIG_HOME?.trim()
  const base = configHome && isAbsolute(configHome) ? configHome : join(resolveHomeDir(env), '.config')
  return join(base, '115master', 'credentials.env')
}

/** Resolve credentials file path: explicit filePath > MASTER_115_CREDENTIALS_FILE > ~/.config/115master/credentials.env. */
export function resolveCredentialsFilePath(options: ResolveCredentialsFileOptions = {}): string {
  const env = options.env ?? process.env
  const explicit = options.filePath?.trim() || env[MASTER_115_CREDENTIALS_FILE_ENV]?.trim()
  if (explicit)
    return resolve(explicit)
  return defaultCredentialsFilePath(env)
}

function normalizeParsedEnv(raw: ReturnType<typeof parseEnv>): Record<string, string> {
  const values: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string')
      values[key] = value
  }
  return values
}

function openReadFlags(): number {
  return process.platform === 'win32'
    ? constants.O_RDONLY
    : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
}

function mapOpenError(error: unknown, filePath: string): CredentialsFileReadResult {
  if (hasErrnoCode(error, 'ENOENT')) {
    return { ok: true, exists: false, filePath, values: {} }
  }
  if (hasErrnoCode(error, 'ELOOP')) {
    return {
      ok: false,
      code: 'CREDENTIALS_FILE_UNREADABLE',
      filePath,
      message: 'Credentials path must not be a symbolic link',
    }
  }
  return {
    ok: false,
    code: 'CREDENTIALS_FILE_UNREADABLE',
    filePath,
    message: 'Cannot read credentials file',
  }
}

function validateFileStat(
  stat: { isFile: () => boolean, mode: number, size: number },
  filePath: string,
  checkPermissions: boolean,
): { ok: false, code: CredentialsFileErrorCode, filePath: string, message: string } | undefined {
  if (!stat.isFile()) {
    return {
      ok: false,
      code: 'CREDENTIALS_FILE_UNREADABLE',
      filePath,
      message: 'Credentials path is not a regular file',
    }
  }
  if (checkPermissions && (stat.mode & 0o077) !== 0) {
    return {
      ok: false,
      code: 'CREDENTIALS_FILE_INSECURE',
      filePath,
      message: 'Credentials file must have 0600 permissions (run chmod 600 on the file)',
    }
  }
  if (stat.size > MAX_CREDENTIALS_FILE_BYTES) {
    return {
      ok: false,
      code: 'CREDENTIALS_FILE_UNREADABLE',
      filePath,
      message: 'Credentials file exceeds maximum allowed size',
    }
  }
  return undefined
}

/** Securely read a credentials env file without ever echoing secret values. */
export async function readCredentialsFile(
  filePath: string,
  options: ReadCredentialsFileOptions = {},
): Promise<CredentialsFileReadResult> {
  const sourcePath = resolve(filePath)
  const checkPermissions = options.checkPermissions ?? process.platform !== 'win32'
  try {
    const handle = await open(sourcePath, openReadFlags())
    try {
      const stat = await handle.stat()
      const invalid = validateFileStat(stat, sourcePath, checkPermissions)
      if (invalid)
        return invalid
      const content = await handle.readFile('utf8')
      return { ok: true, exists: true, filePath: sourcePath, values: normalizeParsedEnv(parseEnv(content)) }
    }
    finally {
      await handle.close()
    }
  }
  catch (error) {
    return mapOpenError(error, sourcePath)
  }
}

/** Synchronously read a credentials env file without ever echoing secret values. */
export function readCredentialsFileSync(
  filePath: string,
  options: ReadCredentialsFileOptions = {},
): CredentialsFileReadResult {
  const sourcePath = resolve(filePath)
  const checkPermissions = options.checkPermissions ?? process.platform !== 'win32'
  let fd: number | undefined
  try {
    fd = openSync(sourcePath, openReadFlags())
    const stat = fstatSync(fd)
    const invalid = validateFileStat(stat, sourcePath, checkPermissions)
    if (invalid)
      return invalid
    const content = readFileSync(fd, 'utf8')
    return { ok: true, exists: true, filePath: sourcePath, values: normalizeParsedEnv(parseEnv(content)) }
  }
  catch (error) {
    return mapOpenError(error, sourcePath)
  }
  finally {
    if (fd !== undefined) {
      try {
        closeSync(fd)
      }
      catch {}
    }
  }
}

function formatEnvValue(value: string): string {
  return value.includes('\'') ? JSON.stringify(value) : `'${value}'`
}

/** Serialize credential key/value pairs deterministically for credentials.env. */
export function formatCredentialsEnv(entries: Readonly<Record<string, string>>): string {
  const orderedKeys: string[] = []
  const seen = new Set<string>()

  for (const key of CREDENTIAL_KEYS) {
    if (Object.hasOwn(entries, key) && entries[key] !== undefined) {
      orderedKeys.push(key)
      seen.add(key)
    }
  }

  const remaining = Object.keys(entries)
    .filter(key => !seen.has(key) && entries[key] !== undefined)
    .sort()
  orderedKeys.push(...remaining)

  return orderedKeys.map(key => `${key}=${formatEnvValue(entries[key]!)}\n`).join('')
}

/** Atomically merge updates into credentials.env (0700 dir, 0600 file), preserving untouched keys. */
export async function updateCredentialsFile(
  updates: Readonly<Record<string, string | null | undefined>>,
  options: UpdateCredentialsFileOptions = {},
): Promise<UpdateCredentialsFileResult> {
  const target = resolveCredentialsFilePath(options)
  const updatedKeys = Object.keys(updates)

  for (const [key, value] of Object.entries(updates)) {
    if (!VALID_ENV_KEY_RE.test(key))
      throw new CredentialsFileError('CREDENTIALS_FILE_UNREADABLE', `Invalid credential key name: ${key}`)
    if (typeof value === 'string' && /[\r\n\0]/.test(value))
      throw new CredentialsFileError('CREDENTIALS_FILE_UNREADABLE', `Credential value for ${key} contains forbidden control characters`)
  }

  const existing = await readCredentialsFile(target, { checkPermissions: options.checkPermissions })
  if (!existing.ok)
    throw new CredentialsFileError(existing.code, existing.message)

  const merged: Record<string, string> = { ...existing.values }
  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined || value === null || value === '')
      delete merged[key]
    else
      merged[key] = value
  }

  const content = formatCredentialsEnv(merged)
  const dir = dirname(target)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  if (process.platform !== 'win32')
    await chmod(dir, 0o700).catch(() => undefined)

  const staging = `${target}.${randomUUID()}.tmp`
  try {
    const file = await open(staging, 'wx', 0o600)
    try {
      await file.writeFile(content, 'utf8')
      await file.sync()
    }
    finally {
      await file.close()
    }
    if (process.platform !== 'win32')
      await chmod(staging, 0o600)
    await rename(staging, target)
  }
  finally {
    await rm(staging, { force: true })
  }

  return { filePath: target, updatedKeys }
}

function buildResolvedResult<K extends string>(
  keys: readonly K[],
  env: NodeJS.ProcessEnv,
  filePath: string,
  fileExists: boolean,
  fileValues: Readonly<Record<string, string>>,
): ResolveCredentialsResult<K> {
  const values = {} as Record<K, string | undefined>
  const sources = {} as Record<K, CredentialSource>

  for (const key of keys) {
    if (env[key] !== undefined) {
      values[key] = env[key].trim()
      sources[key] = 'env'
    }
    else if (Object.hasOwn(fileValues, key)) {
      values[key] = fileValues[key]!.trim()
      sources[key] = 'file'
    }
    else {
      values[key] = undefined
      sources[key] = 'none'
    }
  }

  return {
    ok: true,
    filePath,
    fileExists,
    values,
    sources,
  }
}

/** Resolve credential keys with precedence: process environment > user credentials file. */
export async function resolveCredentials<K extends string>(
  keys: readonly K[],
  options: ResolveCredentialsOptions = {},
): Promise<ResolveCredentialsResult<K>> {
  const env = options.env ?? process.env
  const filePath = resolveCredentialsFilePath({ filePath: options.filePath, env })
  const needsFile = options.forceReadFile || keys.some(key => env[key] === undefined)

  if (!needsFile)
    return buildResolvedResult(keys, env, filePath, false, {})

  const fileResult = await readCredentialsFile(filePath, { checkPermissions: options.checkPermissions })
  if (!fileResult.ok)
    return fileResult

  return buildResolvedResult(keys, env, filePath, fileResult.exists, fileResult.values)
}

/** Synchronously resolve credential keys with precedence: process environment > user credentials file. */
export function resolveCredentialsSync<K extends string>(
  keys: readonly K[],
  options: ResolveCredentialsOptions = {},
): ResolveCredentialsResult<K> {
  const env = options.env ?? process.env
  const filePath = resolveCredentialsFilePath({ filePath: options.filePath, env })
  const needsFile = options.forceReadFile || keys.some(key => env[key] === undefined)

  if (!needsFile)
    return buildResolvedResult(keys, env, filePath, false, {})

  const fileResult = readCredentialsFileSync(filePath, { checkPermissions: options.checkPermissions })
  if (!fileResult.ok)
    return fileResult

  return buildResolvedResult(keys, env, filePath, fileResult.exists, fileResult.values)
}

/** Validate StashDB GraphQL endpoint (HTTPS or local 127.0.0.1 HTTP, no embedded credentials). */
export function validateStashDBEndpoint(raw?: string): { ok: true, url: URL } | { ok: false, message: string } {
  const endpoint = raw?.trim() || DEFAULT_STASHDB_ENDPOINT
  const authority = /^https?:\/\/([^/?#\\\s]+)/i.exec(endpoint)?.[1]
  if (!authority || authority.includes('@'))
    return { ok: false, message: 'Invalid StashDB endpoint URL' }

  let url: URL
  try {
    url = new URL(endpoint)
  }
  catch {
    return { ok: false, message: 'Invalid StashDB endpoint URL' }
  }

  const localHttp = url.protocol === 'http:' && url.hostname === '127.0.0.1'
  if ((url.protocol !== 'https:' && !localHttp) || url.username || url.password)
    return { ok: false, message: 'StashDB endpoint must be HTTPS (or http://127.0.0.1 for local mock) without credentials' }

  return { ok: true, url }
}

/**
 * Resolve StashDB credentials while enforcing same-origin safety:
 * if STASHDB_ENDPOINT is set in process env, STASHDB_API_KEY must also be set in process env
 * so a file-stored API key is never sent to a different endpoint.
 */
export async function resolveStashDBCredentials(
  options: ResolveCredentialsOptions = {},
): Promise<ResolveStashDBCredentialsResult> {
  const env = options.env ?? process.env
  const filePath = resolveCredentialsFilePath({ filePath: options.filePath, env })
  if (env[STASHDB_ENDPOINT_ENV] !== undefined && env[STASHDB_API_KEY_ENV] === undefined) {
    return {
      ok: false,
      code: 'STASHDB_ENDPOINT_OVERRIDE_REQUIRES_KEY',
      filePath,
      message: 'Endpoint override in process environment requires STASHDB_API_KEY in process environment',
    }
  }

  const resolved = await resolveCredentials([STASHDB_ENDPOINT_ENV, STASHDB_API_KEY_ENV] as const, options)
  if (!resolved.ok)
    return resolved

  return {
    ok: true,
    filePath: resolved.filePath,
    fileExists: resolved.fileExists,
    endpoint: resolved.values[STASHDB_ENDPOINT_ENV],
    apiKey: resolved.values[STASHDB_API_KEY_ENV],
    sources: resolved.sources,
  }
}

/** Synchronous variant of resolveStashDBCredentials. */
export function resolveStashDBCredentialsSync(
  options: ResolveCredentialsOptions = {},
): ResolveStashDBCredentialsResult {
  const env = options.env ?? process.env
  const filePath = resolveCredentialsFilePath({ filePath: options.filePath, env })
  if (env[STASHDB_ENDPOINT_ENV] !== undefined && env[STASHDB_API_KEY_ENV] === undefined) {
    return {
      ok: false,
      code: 'STASHDB_ENDPOINT_OVERRIDE_REQUIRES_KEY',
      filePath,
      message: 'Endpoint override in process environment requires STASHDB_API_KEY in process environment',
    }
  }

  const resolved = resolveCredentialsSync([STASHDB_ENDPOINT_ENV, STASHDB_API_KEY_ENV] as const, options)
  if (!resolved.ok)
    return resolved

  return {
    ok: true,
    filePath: resolved.filePath,
    fileExists: resolved.fileExists,
    endpoint: resolved.values[STASHDB_ENDPOINT_ENV],
    apiKey: resolved.values[STASHDB_API_KEY_ENV],
    sources: resolved.sources,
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

function normalizeExpiry(
  item: Record<string, unknown>,
  nowSeconds: number,
): { status: 'valid', expires?: number } | { status: 'expired' } | { status: 'invalid' } {
  const raw = item.expirationDate ?? item.expires
  if (raw === undefined || raw === null || raw === -1)
    return { status: 'valid' }
  if (typeof raw !== 'number' || !Number.isFinite(raw))
    return { status: 'invalid' }
  if (raw <= nowSeconds)
    return { status: 'expired' }
  return { status: 'valid', expires: raw }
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

function sortCanonicalCookies(entries: Map<LiveCookieName, { cookie: PlaywrightLiveCookie, isApex: boolean }>): PlaywrightLiveCookie[] {
  const result: PlaywrightLiveCookie[] = []
  for (const name of CANONICAL_COOKIE_ORDER) {
    const entry = entries.get(name)
    if (entry)
      result.push(entry.cookie)
  }
  return result
}

function parseJsonCookies(trimmed: string, nowSeconds: number): ParsedLiveCookiesResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  }
  catch {
    throw new CookieParseError('COOKIE_INVALID', 'Invalid JSON cookie payload')
  }

  let items: unknown[]
  if (Array.isArray(parsed)) {
    items = parsed
  }
  else if (parsed && typeof parsed === 'object' && 'cookies' in parsed && Array.isArray((parsed as { cookies?: unknown }).cookies)) {
    items = (parsed as { cookies: unknown[] }).cookies
  }
  else {
    throw new CookieParseError('COOKIE_INVALID', 'Cookie JSON must be an array or an object with a cookies array')
  }

  const collected = new Map<LiveCookieName, { cookie: PlaywrightLiveCookie, isApex: boolean }>()
  const expiredSet = new Set<LiveCookieName>()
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
    if (expiry.status === 'expired') {
      expiredSet.add(rawName)
      continue
    }
    if (expiry.status !== 'valid')
      continue
    const existing = collected.get(rawName)
    if (!existing || domain.isApex || !existing.isApex)
      collected.set(rawName, { cookie: buildCookie(rawName, item.value, expiry.expires), isApex: domain.isApex })
  }

  const cookies = sortCanonicalCookies(collected)
  const expiredNames = CANONICAL_COOKIE_ORDER.filter(name => expiredSet.has(name) && !collected.has(name))
  if (!cookies.length) {
    if (expiredNames.length)
      throw new CookieParseError('COOKIE_EXPIRED', `115 auth cookies have expired (${expiredNames.join(', ')})`)
    throw new CookieParseError('COOKIE_INVALID', 'No valid 115 auth cookies (UID/CID/SEID/KID) found')
  }
  return { cookies, expiredNames }
}

function parseHeaderCookies(trimmed: string): ParsedLiveCookiesResult {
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

  const cookies = sortCanonicalCookies(collected)
  if (!cookies.length)
    throw new CookieParseError('COOKIE_INVALID', 'No valid 115 auth cookies (UID/CID/SEID/KID) found')
  return { cookies, expiredNames: [] }
}

/** Parse MASTER_115_COOKIE from a Cookie header string or Cookie-Editor / storageState JSON with expiry metadata. */
export function parseLiveCookiesWithMeta(raw: string, nowSeconds = Date.now() / 1000): ParsedLiveCookiesResult {
  const trimmed = raw.trim()
  if (!trimmed)
    throw new CookieParseError('COOKIE_MISSING', `${MASTER_115_COOKIE_ENV} is empty`)
  if (trimmed.startsWith('[') || trimmed.startsWith('{'))
    return parseJsonCookies(trimmed, nowSeconds)
  return parseHeaderCookies(trimmed)
}

/** Parse MASTER_115_COOKIE from a Cookie header string or Cookie-Editor / storageState JSON. */
export function parseLiveCookies(raw: string, nowSeconds = Date.now() / 1000): PlaywrightLiveCookie[] {
  return parseLiveCookiesWithMeta(raw, nowSeconds).cookies
}

/** Format whitelisted 115 auth cookies into a normalized header value (`UID=...; CID=...`). */
export function formatLiveCookieHeader(cookies: readonly PlaywrightLiveCookie[]): string {
  return cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; ')
}

/** Format whitelisted 115 auth cookies into a single normalized env line. */
export function formatLiveCookieEnvLine(cookies: readonly PlaywrightLiveCookie[]): string {
  const header = formatLiveCookieHeader(cookies)
  return `${MASTER_115_COOKIE_ENV}=${formatEnvValue(header)}\n`
}
