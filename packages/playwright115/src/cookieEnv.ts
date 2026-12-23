import type { LiveCookieName, PlaywrightLiveCookie } from '@115master/node-runtime/credentials'
import { resolve } from 'node:path'
import process from 'node:process'
import {
  CookieParseError,
  defaultCredentialsFilePath,
  formatLiveCookieEnvLine,
  formatLiveCookieHeader,
  MASTER_115_COOKIE_ENV,
  MASTER_115_CREDENTIALS_FILE_ENV,
  parseLiveCookies,
  parseLiveCookiesWithMeta,
  readCredentialsFile,
  resolveCredentialsFilePath,
} from '@115master/node-runtime/credentials'

export type { LiveCookieName, PlaywrightLiveCookie }
export {
  defaultCredentialsFilePath,
  formatLiveCookieEnvLine,
  formatLiveCookieHeader,
  MASTER_115_COOKIE_ENV,
  MASTER_115_CREDENTIALS_FILE_ENV,
  parseLiveCookies,
  parseLiveCookiesWithMeta,
  resolveCredentialsFilePath,
}

export type CookieEnvErrorCode
  = | 'COOKIE_FILE_MISSING'
    | 'COOKIE_FILE_INSECURE'
    | 'COOKIE_FILE_UNREADABLE'
    | 'COOKIE_MISSING'
    | 'COOKIE_EXPIRED'
    | 'COOKIE_INVALID'

export type CookieLoadResult
  = | { ok: true, cookies: PlaywrightLiveCookie[], sourcePath: string, source: 'env' | 'file' }
    | { ok: false, code: CookieEnvErrorCode, message: string }

export interface ResolveCookieFileOptions {
  credentialsFile?: string
  env?: NodeJS.ProcessEnv
}

export interface LoadCookieFileOptions {
  nowSeconds?: number
  checkPermissions?: boolean
}

export interface LoadLiveCookiesOptions extends ResolveCookieFileOptions, LoadCookieFileOptions {}

export class CookieEnvError extends Error {
  readonly code: CookieEnvErrorCode

  constructor(code: CookieEnvErrorCode, message: string) {
    super(message)
    this.name = 'CookieEnvError'
    this.code = code
  }
}

function parseRawCookies(raw: string, nowSeconds?: number): { ok: true, cookies: PlaywrightLiveCookie[] } | { ok: false, code: CookieEnvErrorCode, message: string } {
  try {
    const cookies = parseLiveCookies(raw, nowSeconds)
    return { ok: true, cookies }
  }
  catch (error) {
    if (error instanceof CookieParseError)
      return { ok: false, code: error.code, message: error.message }
    return { ok: false, code: 'COOKIE_INVALID', message: 'Failed to parse 115 auth cookies' }
  }
}

/** Load and validate 115 auth cookies from a 0600 credentials.env file without ever echoing cookie values. */
export async function loadLiveCookiesFromFile(
  filePath: string,
  options: LoadCookieFileOptions = {},
): Promise<CookieLoadResult> {
  const sourcePath = resolve(filePath)
  const fileResult = await readCredentialsFile(sourcePath, {
    checkPermissions: options.checkPermissions,
  })
  if (!fileResult.ok) {
    const code: CookieEnvErrorCode = fileResult.code === 'CREDENTIALS_FILE_INSECURE'
      ? 'COOKIE_FILE_INSECURE'
      : 'COOKIE_FILE_UNREADABLE'
    return { ok: false, code, message: fileResult.message }
  }

  if (!fileResult.exists) {
    return {
      ok: false,
      code: 'COOKIE_FILE_MISSING',
      message: 'Credentials file does not exist (run pnpm dev:setup cookie to configure ~/.config/115master/credentials.env)',
    }
  }

  const raw = fileResult.values[MASTER_115_COOKIE_ENV]?.trim()
  if (!raw) {
    return {
      ok: false,
      code: 'COOKIE_MISSING',
      message: `${MASTER_115_COOKIE_ENV} is missing or empty in the credentials file (run pnpm dev:setup cookie)`,
    }
  }

  const parsed = parseRawCookies(raw, options.nowSeconds)
  if (!parsed.ok)
    return parsed
  return { ok: true, cookies: parsed.cookies, sourcePath, source: 'file' }
}

/**
 * Load 115 auth cookies with precedence:
 * 1. `MASTER_115_COOKIE` process environment variable (unless `credentialsFile` is explicitly passed)
 * 2. `credentialsFile` > `MASTER_115_CREDENTIALS_FILE` > `~/.config/115master/credentials.env` (respecting `XDG_CONFIG_HOME`).
 */
export async function loadLiveCookies(options: LoadLiveCookiesOptions = {}): Promise<CookieLoadResult> {
  const env = options.env ?? process.env
  if (!options.credentialsFile && env[MASTER_115_COOKIE_ENV] !== undefined) {
    const raw = env[MASTER_115_COOKIE_ENV]
    const parsed = parseRawCookies(raw, options.nowSeconds)
    if (!parsed.ok)
      return parsed
    return { ok: true, cookies: parsed.cookies, sourcePath: 'env', source: 'env' }
  }

  const filePath = resolveCredentialsFilePath({
    filePath: options.credentialsFile,
    env,
  })
  return loadLiveCookiesFromFile(filePath, {
    nowSeconds: options.nowSeconds,
    checkPermissions: options.checkPermissions,
  })
}
