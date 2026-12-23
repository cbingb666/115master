import type { CredentialKey, CredentialSource } from '#credentials'
import type { Readable, Writable } from 'node:stream'
import { Buffer } from 'node:buffer'
import { resolve } from 'node:path'
import process from 'node:process'
import { createInterface } from 'node:readline'
import { Writable as NodeWritable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { parseArgs, parseEnv } from 'node:util'
import {
  CookieParseError,
  CREDENTIAL_KEYS,
  CredentialsFileError,
  DEFAULT_STASHDB_ENDPOINT,
  formatLiveCookieHeader,
  MASTER_115_COOKIE_ENV,
  MASTER_115_CREDENTIALS_FILE_ENV,
  MAX_CREDENTIALS_FILE_BYTES,
  parseLiveCookiesWithMeta,
  readCredentialsFile,
  resolveCredentialsFilePath,
  STASHDB_API_KEY_ENV,
  STASHDB_ENDPOINT_ENV,
  THEPORNDB_API_KEY_ENV,
  TMDB_API_KEY_ENV,
  updateCredentialsFile,
  validateStashDBEndpoint,
} from '#credentials'

export type CredentialItemId = 'cookie' | 'stashdb' | 'theporndb' | 'tmdb'
export type CredentialItemState = 'configured' | 'missing' | 'invalid'
export type CredentialValueSource = CredentialSource | 'mixed'

export interface CredentialStatusInfo {
  id: CredentialItemId
  title: string
  envKeys: readonly CredentialKey[]
  status: CredentialItemState
  source: CredentialValueSource
  purpose: string
  errorCode?: string
  detail?: string
}

export interface CredentialVerifyResult {
  ok: boolean
  code: string
  message: string
  nextStep?: string
}

export interface CredentialCheckItemResult {
  id: CredentialItemId
  title: string
  status: 'passed' | 'failed' | 'skipped'
  source: CredentialValueSource
  code: string
  message: string
  nextStep?: string
}

export type CredentialParseResult
  = | {
    ok: true
    updates: Partial<Record<CredentialKey, string | undefined>>
    verifyValues: Partial<Record<CredentialKey, string>>
    summary: string
  }
  | {
    ok: false
    code: string
    message: string
    nextStep: string
  }

export interface InspectContext {
  env: NodeJS.ProcessEnv
  fileValues: Readonly<Record<string, string>>
  fileError?: { code: string, message: string }
  nowSeconds: number
}

export interface ParseContext {
  nowSeconds: number
}

export interface VerifyContext {
  signal: AbortSignal
  nowSeconds: number
  fetchImpl: typeof fetch
  thePornDBOrigin?: string
  tmdbOrigin?: string
}

export interface CredentialItemSpec {
  readonly id: CredentialItemId
  readonly title: string
  readonly envKeys: readonly CredentialKey[]
  readonly purpose: string
  readonly capabilities: readonly string[]
  readonly obtainGuide: readonly string[]
  readonly inputMode: 'cookie' | 'stashdb' | 'secret'
  readonly inputGuide: string
  readonly afterSaveHints: readonly string[]
  readonly inspectStatus: (ctx: InspectContext) => {
    status: CredentialItemState
    source: CredentialValueSource
    errorCode?: string
    detail?: string
  }
  readonly parseInput: (raw: string, ctx: ParseContext) => CredentialParseResult
  readonly verify: (values: Partial<Record<CredentialKey, string>>, ctx: VerifyContext) => Promise<CredentialVerifyResult>
}

export interface RunDevSetupOptions {
  args?: string[]
  env?: NodeJS.ProcessEnv
  input?: Readable & { isTTY?: boolean }
  output?: Writable
  errorOutput?: Writable
  nowSeconds?: number
  checkPermissions?: boolean
  fetchImpl?: typeof fetch
  thePornDBOrigin?: string
  tmdbOrigin?: string
}

const DEFAULT_THEPORNDB_API_ORIGIN = 'https://api.theporndb.net'
const DEFAULT_TMDB_API_ORIGIN = 'https://api.themoviedb.org'
const REQUEST_TIMEOUT_MS = 10_000
const MAX_RESPONSE_BYTES = 256 * 1024

class CancelledError extends Error {
  constructor() {
    super('Cancelled')
    this.name = 'CancelledError'
  }
}

class InputTooLargeError extends Error {
  constructor() {
    super('Input exceeds maximum allowed size')
    this.name = 'InputTooLargeError'
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function hasForbiddenHeaderChars(value: string): boolean {
  return /[\r\n\0]/.test(value)
}

function stripBearerPrefix(raw: string): string {
  return raw.trim().replace(/^bearer\s+/i, '').trim()
}

function resolveKeyFromContext(
  key: CredentialKey,
  ctx: InspectContext,
): { value: string | undefined, source: CredentialSource, fileBlocked: boolean } {
  if (ctx.env[key] !== undefined)
    return { value: ctx.env[key].trim(), source: 'env', fileBlocked: false }
  if (ctx.fileError)
    return { value: undefined, source: 'file', fileBlocked: true }
  if (Object.hasOwn(ctx.fileValues, key))
    return { value: ctx.fileValues[key]!.trim(), source: 'file', fileBlocked: false }
  return { value: undefined, source: 'none', fileBlocked: false }
}

function parseSingleSecretInput(raw: string, envKey: CredentialKey, jsonAliases: readonly string[], stripBearer = false): string {
  const trimmed = raw.trim()
  if (!trimmed)
    return ''

  if (trimmed.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (isPlainObject(parsed)) {
        for (const alias of [envKey, ...jsonAliases]) {
          const candidate = parsed[alias]
          if (typeof candidate === 'string')
            return stripBearer ? stripBearerPrefix(candidate) : candidate.trim()
        }
      }
    }
    catch {
      return ''
    }
    return ''
  }

  if (trimmed.includes('=') && new RegExp(`^\\s*${envKey}\\s*=`, 'm').test(trimmed)) {
    const parsed = parseEnv(trimmed)
    const value = parsed[envKey]
    if (typeof value === 'string')
      return stripBearer ? stripBearerPrefix(value) : value.trim()
  }

  return stripBearer ? stripBearerPrefix(trimmed) : trimmed
}

function parseStashDBInput(raw: string): { endpoint: string, apiKey: string } | undefined {
  const trimmed = raw.trim()
  if (!trimmed)
    return undefined

  if (trimmed.startsWith('{')) {
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    }
    catch {
      return undefined
    }
    if (!isPlainObject(parsed))
      return undefined
    const apiKey = typeof parsed.STASHDB_API_KEY === 'string'
      ? parsed.STASHDB_API_KEY.trim()
      : typeof parsed.apiKey === 'string'
        ? parsed.apiKey.trim()
        : ''
    const endpoint = typeof parsed.STASHDB_ENDPOINT === 'string'
      ? parsed.STASHDB_ENDPOINT.trim()
      : typeof parsed.endpoint === 'string'
        ? parsed.endpoint.trim()
        : ''
    return { endpoint, apiKey }
  }

  if (/^\s*STASHDB_(?:API_KEY|ENDPOINT)\s*=/m.test(trimmed)) {
    const parsed = parseEnv(trimmed)
    return {
      endpoint: parsed[STASHDB_ENDPOINT_ENV]?.trim() ?? '',
      apiKey: parsed[STASHDB_API_KEY_ENV]?.trim() ?? '',
    }
  }

  const lines = trimmed.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  if (lines.length === 1)
    return { endpoint: '', apiKey: lines[0]! }
  if (lines.length === 2 && /^https?:\/\//i.test(lines[0]!))
    return { endpoint: lines[0]!, apiKey: lines[1]! }

  return undefined
}

async function readBoundedJson(response: Response): Promise<unknown> {
  if (!response.body)
    return undefined
  let size = 0
  const chunks: Uint8Array[] = []
  for await (const chunk of response.body) {
    const buf = chunk instanceof Uint8Array ? chunk : Buffer.from(chunk)
    size += buf.byteLength
    if (size > MAX_RESPONSE_BYTES)
      throw new Error('Response too large')
    chunks.push(buf)
  }
  const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
  return JSON.parse(text)
}

async function verifyStashDBConnection(
  values: Partial<Record<CredentialKey, string>>,
  ctx: VerifyContext,
): Promise<CredentialVerifyResult> {
  const apiKey = values[STASHDB_API_KEY_ENV]?.trim() ?? ''
  if (!apiKey || hasForbiddenHeaderChars(apiKey)) {
    return {
      ok: false,
      code: 'INVALID_CONFIG',
      message: 'StashDB API Key 缺失或格式无效',
      nextStep: '请确认输入了有效的 StashDB API Key（不含换行符）。',
    }
  }

  const validated = validateStashDBEndpoint(values[STASHDB_ENDPOINT_ENV])
  if (!validated.ok) {
    return {
      ok: false,
      code: 'INVALID_CONFIG',
      message: 'StashDB Endpoint 格式无效（须为 HTTPS 地址，或本机 http://127.0.0.1，且不含用户名密码）',
      nextStep: '请留空使用默认端点 https://stashdb.org/graphql，或输入有效的 HTTPS GraphQL 地址。',
    }
  }

  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)])
  let response: Response
  try {
    response = await ctx.fetchImpl(validated.url.href, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'ApiKey': apiKey,
      },
      body: JSON.stringify({ query: 'query { me { id __typename } }' }),
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-cache',
      signal,
    })
  }
  catch {
    return {
      ok: false,
      code: 'UPSTREAM_UNREACHABLE',
      message: '无法连接到 StashDB 端点',
      nextStep: '请检查网络连接、代理设置或自定义端点地址后重试。',
    }
  }

  if (response.redirected) {
    return {
      ok: false,
      code: 'UPSTREAM_UNREACHABLE',
      message: 'StashDB 端点发生了重定向，已拒绝请求',
      nextStep: '请填写最终的 HTTPS GraphQL 地址（如 https://stashdb.org/graphql）。',
    }
  }

  if (response.status === 401 || response.status === 403) {
    await response.body?.cancel().catch(() => undefined)
    return {
      ok: false,
      code: 'UNAUTHORIZED',
      message: 'StashDB 身份验证失败',
      nextStep: '请核对 API Key 是否有效及账号权限后重试。',
    }
  }

  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    return {
      ok: false,
      code: 'UPSTREAM_UNREACHABLE',
      message: `StashDB 返回异常状态（HTTP ${response.status}）`,
      nextStep: '请检查端点地址与网络状态后重试。',
    }
  }

  let payload: unknown
  try {
    payload = await readBoundedJson(response)
  }
  catch {
    return {
      ok: false,
      code: 'UPSTREAM_INVALID',
      message: 'StashDB 响应不是有效的 JSON',
      nextStep: '请确认端点指向正确的 StashDB GraphQL 接口。',
    }
  }

  if (!isPlainObject(payload) || !isPlainObject(payload.data)) {
    return {
      ok: false,
      code: 'UPSTREAM_INVALID',
      message: 'StashDB 响应格式无效',
      nextStep: '请确认端点指向正确的 StashDB GraphQL 接口。',
    }
  }

  const me = payload.data.me
  if (me === null) {
    return {
      ok: false,
      code: 'UNAUTHORIZED',
      message: 'StashDB 身份验证失败（me 返回空）',
      nextStep: '请核对 API Key 是否有效并重试。',
    }
  }

  if (payload.errors !== undefined && (!Array.isArray(payload.errors) || payload.errors.length > 0)) {
    return {
      ok: false,
      code: 'GRAPHQL_ERROR',
      message: 'StashDB me 查询返回 GraphQL 错误',
      nextStep: '请核对 API Key 权限与端点配置后重试。',
    }
  }

  if (
    isPlainObject(me)
    && ((typeof me.id === 'string' && Boolean(me.id.trim()))
      || (typeof me.__typename === 'string' && Boolean(me.__typename.trim())))
  ) {
    return {
      ok: true,
      code: 'CONNECTED',
      message: 'StashDB 连接验证通过',
    }
  }

  return {
    ok: false,
    code: 'UPSTREAM_INVALID',
    message: 'StashDB 响应缺少有效的用户信息',
    nextStep: '请确认端点指向正确的 StashDB GraphQL 接口。',
  }
}

async function fallbackThePornDBTestConnection(
  apiKey: string,
  origin: string,
  fetchImpl: typeof fetch,
  signal: AbortSignal,
): Promise<'connected' | 'unauthorized' | 'invalid' | 'unreachable'> {
  const timeoutSignal = AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)])
  try {
    const response = await fetchImpl(`${origin}/auth/user`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-cache',
      signal: timeoutSignal,
    })
    if (timeoutSignal.aborted || response.redirected)
      return 'unreachable'
    if (response.status === 401 || response.status === 403)
      return 'unauthorized'
    if (response.status === 404 || response.status === 429 || !response.ok)
      return 'unreachable'

    const payload = await readBoundedJson(response).catch(() => undefined)
    if (timeoutSignal.aborted)
      return 'unreachable'
    if (payload === undefined)
      return 'invalid'

    const user = isPlainObject(payload) && 'data' in payload ? payload.data : payload
    const valid = isPlainObject(user) && typeof user.id === 'number' && Number.isSafeInteger(user.id) && user.id > 0
    return valid ? 'connected' : 'invalid'
  }
  catch {
    return 'unreachable'
  }
}

async function verifyThePornDBConnection(
  values: Partial<Record<CredentialKey, string>>,
  ctx: VerifyContext,
): Promise<CredentialVerifyResult> {
  const apiKey = values[THEPORNDB_API_KEY_ENV]?.trim() ?? ''
  if (!apiKey || hasForbiddenHeaderChars(apiKey)) {
    return {
      ok: false,
      code: 'INVALID_CONFIG',
      message: 'ThePornDB API Key 缺失或格式无效',
      nextStep: '请确认输入了有效的 ThePornDB API Token（不含换行符）。',
    }
  }

  let status: 'connected' | 'unauthorized' | 'invalid' | 'unreachable' | undefined
  if (!ctx.thePornDBOrigin) {
    try {
      const mod = await import('@115master/movie-source/service')
      if (typeof mod?.createMovieSourceClient === 'function') {
        const client = mod.createMovieSourceClient('ThePornDB', { apiKey }, ctx.fetchImpl)
        status = await client.testConnection(ctx.signal)
      }
    }
    catch {
      // Uninstalled node_modules or unbuilt workspace: fall back to the built-in equivalent check.
    }
  }

  if (!status) {
    status = await fallbackThePornDBTestConnection(
      apiKey,
      ctx.thePornDBOrigin ?? DEFAULT_THEPORNDB_API_ORIGIN,
      ctx.fetchImpl,
      ctx.signal,
    )
  }

  switch (status) {
    case 'connected':
      return { ok: true, code: 'CONNECTED', message: 'ThePornDB 连接验证通过' }
    case 'unauthorized':
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'ThePornDB 身份验证失败',
        nextStep: '请确认令牌有效且未过期（https://theporndb.net/user/api-tokens）。',
      }
    case 'invalid':
      return {
        ok: false,
        code: 'UPSTREAM_INVALID',
        message: 'ThePornDB 返回了无效响应',
        nextStep: '请稍后重试，或检查网络代理是否修改了上游响应。',
      }
    default:
      return {
        ok: false,
        code: 'UPSTREAM_UNREACHABLE',
        message: '无法连接到 ThePornDB',
        nextStep: '请检查网络连接或代理配置后重试。',
      }
  }
}

async function verifyTmdbConnection(
  values: Partial<Record<CredentialKey, string>>,
  ctx: VerifyContext,
): Promise<CredentialVerifyResult> {
  const token = values[TMDB_API_KEY_ENV]?.trim() ?? ''
  if (!token || hasForbiddenHeaderChars(token)) {
    return {
      ok: false,
      code: 'INVALID_CONFIG',
      message: 'TMDB API Read Access Token 缺失或格式无效',
      nextStep: '请确认输入了有效的 TMDB API Read Access Token（不含换行符）。',
    }
  }

  const origin = ctx.tmdbOrigin ?? DEFAULT_TMDB_API_ORIGIN
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)])
  try {
    const response = await ctx.fetchImpl(`${origin}/3/authentication`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-cache',
      signal,
    })
    if (signal.aborted || response.redirected) {
      return {
        ok: false,
        code: 'UPSTREAM_UNREACHABLE',
        message: '无法连接到 TMDB',
        nextStep: '请检查网络连接或代理配置后重试。',
      }
    }
    if (response.status === 401 || response.status === 403) {
      await response.body?.cancel().catch(() => undefined)
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'TMDB 身份验证失败',
        nextStep: '请确认复制的是 TMDB 的 API Read Access Token（https://www.themoviedb.org/settings/api）。',
      }
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      return {
        ok: false,
        code: 'UPSTREAM_UNREACHABLE',
        message: `TMDB 返回异常状态（HTTP ${response.status}）`,
        nextStep: '请稍后重试或检查网络状态。',
      }
    }

    const payload = await readBoundedJson(response).catch(() => null)
    if (isPlainObject(payload) && payload.success === true) {
      return {
        ok: true,
        code: 'CONNECTED',
        message: 'TMDB 连接验证通过',
      }
    }

    return {
      ok: false,
      code: 'UPSTREAM_INVALID',
      message: 'TMDB 返回了无效响应',
      nextStep: '请稍后重试，或检查网络代理是否修改了上游响应。',
    }
  }
  catch {
    return {
      ok: false,
      code: 'UPSTREAM_UNREACHABLE',
      message: '无法连接到 TMDB',
      nextStep: '请检查网络连接或代理配置后重试。',
    }
  }
}

export const CREDENTIAL_REGISTRY: readonly CredentialItemSpec[] = Object.freeze([
  {
    id: 'cookie',
    title: '115 调试 Cookie',
    envKeys: [MASTER_115_COOKIE_ENV] as const,
    purpose: '用于 playwright:115-debug* 持久调试 profile 自动注入登录态',
    capabilities: [
      '运行 pnpm playwright:115-debug* 时自动注入 .115.com 的 HttpOnly 登录态，无需手动登录',
      '仅保留白名单键（UID/CID/SEID/KID），以 0600 权限保存在仓库外，不进入前端代码',
    ],
    obtainGuide: [
      '浏览器登录 https://115.com，打开 DevTools → Network → 任意 115.com 请求 → 复制 Request Headers 中的 Cookie 值',
      '或使用 Cookie-Editor 扩展导出 115.com 的 JSON 数组',
    ],
    inputMode: 'cookie',
    inputGuide: '请粘贴 115 Cookie（支持 DevTools Cookie 请求头或 Cookie-Editor JSON，输入不回显）。\n单行粘贴后按 Enter 提交；多行 JSON 闭合后自动提交，或按空行 / Ctrl+D 提交：',
    afterSaveHints: [
      '启动开发服务：BRANCH_PORT=5247 MONKEY_DEV_NAME=115M-live pnpm dev',
      '预热浏览器 Profile：pnpm playwright:115-debug:setup --port 5247',
      '交互式调试真实页面：pnpm playwright:115-debug open \'https://115.com/web/lixian/master/#/drive\'',
    ],
    inspectStatus(ctx) {
      const resolved = resolveKeyFromContext(MASTER_115_COOKIE_ENV, ctx)
      if (resolved.fileBlocked && ctx.fileError) {
        return {
          status: 'invalid',
          source: 'file',
          errorCode: ctx.fileError.code,
          detail: ctx.fileError.message,
        }
      }
      if (!resolved.value)
        return { status: 'missing', source: 'none' }
      try {
        const { cookies } = parseLiveCookiesWithMeta(resolved.value, ctx.nowSeconds)
        return {
          status: 'configured',
          source: resolved.source,
          detail: `键：${cookies.map(c => c.name).join(', ')}`,
        }
      }
      catch (error) {
        const code = error instanceof CookieParseError ? error.code : 'COOKIE_INVALID'
        return {
          status: 'invalid',
          source: resolved.source,
          errorCode: code,
          detail: code === 'COOKIE_EXPIRED' ? '115 登录 Cookie 已过期' : '115 Cookie 格式无效或缺少白名单键（UID/CID/SEID/KID）',
        }
      }
    },
    parseInput(raw, ctx) {
      try {
        const { cookies } = parseLiveCookiesWithMeta(raw, ctx.nowSeconds)
        const header = formatLiveCookieHeader(cookies)
        return {
          ok: true,
          updates: { [MASTER_115_COOKIE_ENV]: header },
          verifyValues: { [MASTER_115_COOKIE_ENV]: raw },
          summary: `键：${cookies.map(c => c.name).join(', ')}`,
        }
      }
      catch (error) {
        const code = error instanceof CookieParseError ? error.code : 'COOKIE_INVALID'
        if (code === 'COOKIE_MISSING') {
          return {
            ok: false,
            code,
            message: '未检测到 Cookie 输入',
            nextStep: '请重新粘贴 115.com 的 Cookie 请求头或 Cookie-Editor JSON。',
          }
        }
        if (code === 'COOKIE_EXPIRED') {
          return {
            ok: false,
            code,
            message: '115 登录 Cookie 已过期',
            nextStep: '请在浏览器重新登录 https://115.com 并导出最新的 Cookie 后重试。',
          }
        }
        return {
          ok: false,
          code: 'COOKIE_INVALID',
          message: '未找到有效的 115 登录 Cookie（UID/CID/SEID/KID）或格式无效',
          nextStep: '请确认复制的是 115.com 域名下的 Cookie 请求头或 Cookie-Editor JSON 数组。',
        }
      }
    },
    async verify(values, ctx) {
      const raw = values[MASTER_115_COOKIE_ENV]?.trim() ?? ''
      if (!raw) {
        return {
          ok: false,
          code: 'COOKIE_MISSING',
          message: '缺少 MASTER_115_COOKIE',
          nextStep: '请运行 pnpm dev:setup cookie 重新配置。',
        }
      }
      try {
        const { cookies } = parseLiveCookiesWithMeta(raw, ctx.nowSeconds)
        return {
          ok: true,
          code: 'VALID',
          message: `Cookie 格式与过期校验通过（键：${cookies.map(c => c.name).join(', ')}）`,
        }
      }
      catch (error) {
        const code = error instanceof CookieParseError ? error.code : 'COOKIE_INVALID'
        return {
          ok: false,
          code,
          message: code === 'COOKIE_EXPIRED' ? '115 登录 Cookie 已过期' : '115 Cookie 格式无效或缺少白名单键',
          nextStep: '请重新导出 115.com 登录 Cookie 并运行 pnpm dev:setup cookie 更新。',
        }
      }
    },
  },
  {
    id: 'stashdb',
    title: 'StashDB API Key',
    envKeys: [STASHDB_ENDPOINT_ENV, STASHDB_API_KEY_ENV] as const,
    purpose: '用于 pnpm stashdb 以及 pnpm dev 下偏好设置和播放器直接使用该密钥查询影片信息',
    capabilities: [
      '在终端通过 pnpm --silent stashdb 发送授权的 GraphQL 查询与写入',
      '在 pnpm dev 下由偏好设置、长廊/影库与播放器直接使用该密钥查询影片信息',
    ],
    obtainGuide: [
      '登录 StashDB（默认 https://stashdb.org）→ 个人设置 → 复制 API Key',
      '如需自定义 StashDB 实例，可同时填写 HTTPS GraphQL 端点（留空则使用默认端点 https://stashdb.org/graphql）',
    ],
    inputMode: 'stashdb',
    inputGuide: '请输入 StashDB Endpoint（可选）与 API Key（输入不回显）。',
    afterSaveHints: [
      '验证命令行查询：printf \'{"query":"query { me { __typename } }"}\\n\' | pnpm --silent stashdb',
      '开发联调：运行 pnpm dev，偏好设置和播放器将自动使用该 StashDB 密钥',
    ],
    inspectStatus(ctx) {
      if (ctx.env[STASHDB_ENDPOINT_ENV] !== undefined && ctx.env[STASHDB_API_KEY_ENV] === undefined) {
        return {
          status: 'invalid',
          source: 'env',
          errorCode: 'STASHDB_ENDPOINT_OVERRIDE_REQUIRES_KEY',
          detail: '进程环境指定了 STASHDB_ENDPOINT 时，必须同时在进程环境提供 STASHDB_API_KEY',
        }
      }

      const keyResolved = resolveKeyFromContext(STASHDB_API_KEY_ENV, ctx)
      const endpointResolved = resolveKeyFromContext(STASHDB_ENDPOINT_ENV, ctx)

      if ((keyResolved.fileBlocked || endpointResolved.fileBlocked) && ctx.fileError) {
        return {
          status: 'invalid',
          source: 'file',
          errorCode: ctx.fileError.code,
          detail: ctx.fileError.message,
        }
      }

      if (!keyResolved.value)
        return { status: 'missing', source: 'none' }

      const source: CredentialValueSource = endpointResolved.value && endpointResolved.source !== keyResolved.source && endpointResolved.source !== 'none'
        ? 'mixed'
        : keyResolved.source

      if (hasForbiddenHeaderChars(keyResolved.value)) {
        return {
          status: 'invalid',
          source,
          errorCode: 'INVALID_CONFIG',
          detail: 'STASHDB_API_KEY 包含非法控制字符',
        }
      }

      const endpointCheck = validateStashDBEndpoint(endpointResolved.value)
      if (!endpointCheck.ok) {
        return {
          status: 'invalid',
          source,
          errorCode: 'INVALID_CONFIG',
          detail: endpointCheck.message,
        }
      }

      return {
        status: 'configured',
        source,
        detail: endpointResolved.value ? '自定义端点' : '默认端点',
      }
    },
    parseInput(raw) {
      const parsed = parseStashDBInput(raw)
      if (!parsed || !parsed.apiKey) {
        return {
          ok: false,
          code: 'INVALID_INPUT',
          message: '缺少有效的 StashDB API Key',
          nextStep: '请输入 StashDB API Key（非交互模式支持纯密钥、KEY=VALUE 或 JSON 格式）。',
        }
      }
      if (hasForbiddenHeaderChars(parsed.apiKey)) {
        return {
          ok: false,
          code: 'INVALID_INPUT',
          message: 'StashDB API Key 包含非法字符',
          nextStep: '请重新复制单行 API Key，不要包含换行符。',
        }
      }
      const validated = validateStashDBEndpoint(parsed.endpoint)
      if (!validated.ok) {
        return {
          ok: false,
          code: 'INVALID_CONFIG',
          message: 'StashDB Endpoint 格式无效',
          nextStep: '请留空使用默认端点 https://stashdb.org/graphql，或提供完整的 HTTPS GraphQL 地址。',
        }
      }
      const normalizedEndpoint = parsed.endpoint && validated.url.href !== DEFAULT_STASHDB_ENDPOINT
        ? validated.url.href
        : undefined
      return {
        ok: true,
        updates: {
          [STASHDB_ENDPOINT_ENV]: normalizedEndpoint,
          [STASHDB_API_KEY_ENV]: parsed.apiKey,
        },
        verifyValues: {
          ...(normalizedEndpoint ? { [STASHDB_ENDPOINT_ENV]: normalizedEndpoint } : {}),
          [STASHDB_API_KEY_ENV]: parsed.apiKey,
        },
        summary: normalizedEndpoint ? 'STASHDB_ENDPOINT, STASHDB_API_KEY' : 'STASHDB_API_KEY（默认端点）',
      }
    },
    verify: verifyStashDBConnection,
  },
  {
    id: 'theporndb',
    title: 'ThePornDB API Key',
    envKeys: [THEPORNDB_API_KEY_ENV] as const,
    purpose: '用于 pnpm theporndb 及 pnpm dev 下播放器与偏好设置直接使用',
    capabilities: [
      '在终端通过 pnpm --silent theporndb 验证令牌或按视频 OSHASH 指纹查询影片',
      '在 pnpm dev 下由偏好设置、长廊/影库与播放器直接使用该令牌查询影片信息',
    ],
    obtainGuide: [
      '访问 https://theporndb.net/user/api-tokens 创建只读权限的个人访问令牌',
      '复制令牌本身即可（无需 Bearer 前缀，脚本会自动去除多余前缀）',
    ],
    inputMode: 'secret',
    inputGuide: '请输入 ThePornDB API Key（输入不回显）：',
    afterSaveHints: [
      '验证命令行连接：pnpm --silent theporndb',
      '开发联调：运行 pnpm dev，播放器与偏好设置将自动使用该 ThePornDB 令牌',
    ],
    inspectStatus(ctx) {
      const resolved = resolveKeyFromContext(THEPORNDB_API_KEY_ENV, ctx)
      if (resolved.fileBlocked && ctx.fileError) {
        return {
          status: 'invalid',
          source: 'file',
          errorCode: ctx.fileError.code,
          detail: ctx.fileError.message,
        }
      }
      if (!resolved.value)
        return { status: 'missing', source: 'none' }
      if (hasForbiddenHeaderChars(resolved.value)) {
        return {
          status: 'invalid',
          source: resolved.source,
          errorCode: 'INVALID_CONFIG',
          detail: 'THEPORNDB_API_KEY 包含非法控制字符',
        }
      }
      return { status: 'configured', source: resolved.source }
    },
    parseInput(raw) {
      const apiKey = parseSingleSecretInput(raw, THEPORNDB_API_KEY_ENV, ['apiKey', 'token'], true)
      if (!apiKey) {
        return {
          ok: false,
          code: 'INVALID_INPUT',
          message: '未检测到有效的 ThePornDB API Key',
          nextStep: '请粘贴 ThePornDB 只读 API Token（无需 Bearer 前缀）。',
        }
      }
      if (hasForbiddenHeaderChars(apiKey)) {
        return {
          ok: false,
          code: 'INVALID_INPUT',
          message: 'ThePornDB API Key 包含非法字符',
          nextStep: '请重新复制单行令牌，不要包含换行符。',
        }
      }
      return {
        ok: true,
        updates: { [THEPORNDB_API_KEY_ENV]: apiKey },
        verifyValues: { [THEPORNDB_API_KEY_ENV]: apiKey },
        summary: THEPORNDB_API_KEY_ENV,
      }
    },
    verify: verifyThePornDBConnection,
  },
  {
    id: 'tmdb',
    title: 'TMDB API Read Access Token',
    envKeys: [TMDB_API_KEY_ENV] as const,
    purpose: '用于长廊/影库和播放器的 TMDB 影片信息查询以及 pnpm dev 下偏好设置的 TMDB 连接测试',
    capabilities: [
      '在长廊/影库与播放器中通过 TMDB 按片名与年份或电影 ID 查询影片信息',
      '在 pnpm dev 下无需在偏好设置手动保存即可启用 TMDB 并直接测试连接',
    ],
    obtainGuide: [
      '登录 TMDB，在 https://www.themoviedb.org/settings/api 申请 API 访问权限',
      '复制 API Read Access Token（无需 Bearer 前缀，脚本会自动去除多余前缀）',
    ],
    inputMode: 'secret',
    inputGuide: '请输入 TMDB API Read Access Token（输入不回显）：',
    afterSaveHints: [
      '开发联调：运行 pnpm dev，长廊/影库、播放器与偏好设置将自动使用该 TMDB 令牌',
      '可在「偏好设置 → 影片信息来源」中直接开启 TMDB 并点击「测试连接」验证',
    ],
    inspectStatus(ctx) {
      const resolved = resolveKeyFromContext(TMDB_API_KEY_ENV, ctx)
      if (resolved.fileBlocked && ctx.fileError) {
        return {
          status: 'invalid',
          source: 'file',
          errorCode: ctx.fileError.code,
          detail: ctx.fileError.message,
        }
      }
      if (!resolved.value)
        return { status: 'missing', source: 'none' }
      if (hasForbiddenHeaderChars(resolved.value)) {
        return {
          status: 'invalid',
          source: resolved.source,
          errorCode: 'INVALID_CONFIG',
          detail: 'TMDB_API_KEY 包含非法控制字符',
        }
      }
      return { status: 'configured', source: resolved.source }
    },
    parseInput(raw) {
      const token = parseSingleSecretInput(raw, TMDB_API_KEY_ENV, ['token', 'apiKey'], true)
      if (!token) {
        return {
          ok: false,
          code: 'INVALID_INPUT',
          message: '未检测到有效的 TMDB API Read Access Token',
          nextStep: '请从 https://www.themoviedb.org/settings/api 复制 API Read Access Token。',
        }
      }
      if (hasForbiddenHeaderChars(token)) {
        return {
          ok: false,
          code: 'INVALID_INPUT',
          message: 'TMDB API Read Access Token 包含非法字符',
          nextStep: '请重新复制单行令牌，不要包含换行符。',
        }
      }
      return {
        ok: true,
        updates: { [TMDB_API_KEY_ENV]: token },
        verifyValues: { [TMDB_API_KEY_ENV]: token },
        summary: TMDB_API_KEY_ENV,
      }
    },
    verify: verifyTmdbConnection,
  },
])

const REGISTRY_BY_ID = new Map<string, CredentialItemSpec>(
  CREDENTIAL_REGISTRY.map(item => [item.id, item]),
)

export function getCredentialItem(id: string): CredentialItemSpec | undefined {
  return REGISTRY_BY_ID.get(id.trim().toLowerCase())
}

export function buildHelpText(): string {
  const ids = CREDENTIAL_REGISTRY.map(item => item.id).join('|')
  const itemLines = CREDENTIAL_REGISTRY.map(item =>
    `  ${item.id.padEnd(10)} ${item.title} (${item.envKeys.join(', ')})\n             ${item.purpose}`,
  ).join('\n')

  return `pnpm dev:setup [${ids}] [options]

统一的 115Master 开发环境凭据配置助手。
默认保存到用户级凭据文件 ~/.config/115master/credentials.env（支持 XDG_CONFIG_HOME，可用 ${MASTER_115_CREDENTIALS_FILE_ENV} 或 --file 覆盖，目录 0700 / 文件 0600）。
读取优先级：进程环境变量 > 凭据文件。禁止通过命令行参数传递密钥，密钥输入不回显。

可配置项：
${itemLines}

选项：
  --file PATH   覆盖凭据文件路径
  --status      查看各项配置状态、来源与作用（不输出密钥值）
  --check       验证已配置项（Cookie 格式与过期、StashDB/ThePornDB/TMDB 连接）
  --json        以 JSON 输出 --status 或 --check 结果（便于脚本与 Agent 解析）
  --help, -h    显示帮助

示例：
  pnpm dev:setup                    # 交互式菜单（TTY）
  pnpm dev:setup cookie             # 配置 115 调试 Cookie（TTY 或 stdin 管道）
  pnpm dev:setup --status --json    # 查看全部凭据状态（纯 JSON，无密钥）
  pnpm dev:setup --check            # 验证全部已配置凭据
`
}

function statusBadge(status: CredentialItemState): string {
  if (status === 'configured')
    return '已配置'
  if (status === 'invalid')
    return '无效'
  return '未配置'
}

function sourceLabel(source: CredentialValueSource): string {
  switch (source) {
    case 'env':
      return '环境变量'
    case 'file':
      return '凭据文件'
    case 'mixed':
      return '环境变量 + 凭据文件'
    default:
      return '未配置'
  }
}

export async function collectCredentialsStatus(options: {
  filePath?: string
  env?: NodeJS.ProcessEnv
  nowSeconds?: number
  checkPermissions?: boolean
} = {}): Promise<{
  credentialsFile: string
  fileStatus: 'ok' | 'missing' | 'insecure' | 'unreadable'
  fileError?: { code: string, message: string }
  fileValues: Record<string, string>
  items: CredentialStatusInfo[]
}> {
  const env = options.env ?? process.env
  const nowSeconds = options.nowSeconds ?? Date.now() / 1000
  const credentialsFile = resolveCredentialsFilePath({ filePath: options.filePath, env })
  const fileResult = await readCredentialsFile(credentialsFile, {
    checkPermissions: options.checkPermissions,
  })

  const fileStatus = !fileResult.ok
    ? (fileResult.code === 'CREDENTIALS_FILE_INSECURE' ? 'insecure' : 'unreadable')
    : fileResult.exists
      ? 'ok'
      : 'missing'
  const fileError = fileResult.ok ? undefined : { code: fileResult.code, message: fileResult.message }
  const fileValues = fileResult.ok ? fileResult.values : {}

  const ctx: InspectContext = { env, fileValues, fileError, nowSeconds }
  const items: CredentialStatusInfo[] = CREDENTIAL_REGISTRY.map((item) => {
    const inspected = item.inspectStatus(ctx)
    return {
      id: item.id,
      title: item.title,
      envKeys: item.envKeys,
      status: inspected.status,
      source: inspected.source,
      purpose: item.purpose,
      ...(inspected.errorCode ? { errorCode: inspected.errorCode } : {}),
      ...(inspected.detail ? { detail: inspected.detail } : {}),
    }
  })

  return { credentialsFile, fileStatus, fileError, fileValues, items }
}

export async function checkConfiguredCredentials(options: {
  targetItem?: CredentialItemSpec
  filePath?: string
  env?: NodeJS.ProcessEnv
  nowSeconds?: number
  checkPermissions?: boolean
  fetchImpl?: typeof fetch
  thePornDBOrigin?: string
  tmdbOrigin?: string
  signal?: AbortSignal
} = {}): Promise<{
  ok: boolean
  credentialsFile: string
  fileStatus: 'ok' | 'missing' | 'insecure' | 'unreadable'
  fileError?: { code: string, message: string }
  results: CredentialCheckItemResult[]
}> {
  const env = options.env ?? process.env
  const nowSeconds = options.nowSeconds ?? Date.now() / 1000
  const fetchImpl = options.fetchImpl ?? fetch
  const signal = options.signal ?? new AbortController().signal

  const snapshot = await collectCredentialsStatus({
    filePath: options.filePath,
    env,
    nowSeconds,
    checkPermissions: options.checkPermissions,
  })

  const targets = options.targetItem ? [options.targetItem] : [...CREDENTIAL_REGISTRY]
  const results: CredentialCheckItemResult[] = []
  let allOk = !snapshot.fileError

  const verifyCtx: VerifyContext = {
    signal,
    nowSeconds,
    fetchImpl,
    thePornDBOrigin: options.thePornDBOrigin,
    tmdbOrigin: options.tmdbOrigin,
  }

  for (const spec of targets) {
    const statusInfo = snapshot.items.find(item => item.id === spec.id)!
    if (statusInfo.status === 'missing') {
      if (options.targetItem) {
        allOk = false
        results.push({
          id: spec.id,
          title: spec.title,
          status: 'failed',
          source: statusInfo.source,
          code: 'MISSING',
          message: `尚未配置 ${spec.title}`,
          nextStep: `请运行 pnpm dev:setup ${spec.id} 进行配置。`,
        })
      }
      else {
        results.push({
          id: spec.id,
          title: spec.title,
          status: 'skipped',
          source: statusInfo.source,
          code: 'NOT_CONFIGURED',
          message: '未配置，已跳过',
        })
      }
      continue
    }

    if (statusInfo.status === 'invalid') {
      allOk = false
      results.push({
        id: spec.id,
        title: spec.title,
        status: 'failed',
        source: statusInfo.source,
        code: statusInfo.errorCode ?? 'INVALID_CONFIG',
        message: statusInfo.detail ?? `${spec.title} 配置无效`,
        nextStep: statusInfo.errorCode === 'CREDENTIALS_FILE_INSECURE'
          ? `请运行 chmod 600 ${snapshot.credentialsFile} 修复文件权限后重试。`
          : `请运行 pnpm dev:setup ${spec.id} 重新配置。`,
      })
      continue
    }

    const effectiveValues: Partial<Record<CredentialKey, string>> = {}
    for (const key of spec.envKeys) {
      if (env[key] !== undefined)
        effectiveValues[key] = env[key].trim()
      else if (Object.hasOwn(snapshot.fileValues, key))
        effectiveValues[key] = snapshot.fileValues[key]!.trim()
    }

    const verified = await spec.verify(effectiveValues, verifyCtx)
    if (!verified.ok)
      allOk = false
    results.push({
      id: spec.id,
      title: spec.title,
      status: verified.ok ? 'passed' : 'failed',
      source: statusInfo.source,
      code: verified.code,
      message: verified.message,
      ...(verified.nextStep ? { nextStep: verified.nextStep } : {}),
    })
  }

  return {
    ok: allOk,
    credentialsFile: snapshot.credentialsFile,
    fileStatus: snapshot.fileStatus,
    fileError: snapshot.fileError,
    results,
  }
}

async function readStreamAll(input: Readable): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of input) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk)
    size += buf.length
    if (size > MAX_CREDENTIALS_FILE_BYTES)
      throw new InputTooLargeError()
    chunks.push(buf)
  }
  return Buffer.concat(chunks).toString('utf8')
}

interface InteractiveReader {
  readLine: (prompt: string, options?: { secret?: boolean }) => Promise<string | undefined>
  readCookiePayload: (prompt: string) => Promise<string | undefined>
  close: () => void
}

function createInteractiveReader(input: Readable & { isTTY?: boolean }, promptOut: Writable): InteractiveReader {
  let echoEnabled = false
  const lineOutput = new NodeWritable({
    write(chunk, _encoding, callback) {
      if (echoEnabled)
        promptOut.write(chunk)
      callback()
    },
  })

  const rl = createInterface({
    input,
    output: lineOutput,
    terminal: Boolean(input.isTTY),
  })

  const queue: string[] = []
  let closed = false
  let cancelled = false
  let pendingResolve: ((value: string | undefined) => void) | undefined
  let pendingReject: ((error: Error) => void) | undefined

  rl.on('line', (line) => {
    if (pendingResolve) {
      const resolveNext = pendingResolve
      pendingResolve = undefined
      pendingReject = undefined
      resolveNext(line)
      return
    }
    queue.push(line)
  })

  rl.on('SIGINT', () => {
    cancelled = true
    if (pendingReject) {
      const rejectNext = pendingReject
      pendingResolve = undefined
      pendingReject = undefined
      rejectNext(new CancelledError())
    }
    rl.close()
  })

  rl.on('close', () => {
    closed = true
    if (pendingResolve) {
      const resolveNext = pendingResolve
      pendingResolve = undefined
      pendingReject = undefined
      resolveNext(undefined)
    }
  })

  function nextLine(secret: boolean): Promise<string | undefined> {
    if (cancelled)
      return Promise.reject(new CancelledError())
    echoEnabled = !secret
    if (queue.length > 0)
      return Promise.resolve(queue.shift())
    if (closed)
      return Promise.resolve(undefined)
    return new Promise<string | undefined>((resolveLine, rejectLine) => {
      pendingResolve = resolveLine
      pendingReject = rejectLine
    })
  }

  return {
    async readLine(prompt: string, options: { secret?: boolean } = {}) {
      const secret = Boolean(options.secret)
      promptOut.write(prompt)
      const line = await nextLine(secret)
      if (secret)
        promptOut.write('\n')
      return line
    },
    async readCookiePayload(prompt: string) {
      promptOut.write(`${prompt}\n`)
      const lines: string[] = []
      let bytes = 0
      let jsonMode = false

      while (true) {
        const line = await nextLine(true)
        if (line === undefined)
          break
        bytes += Buffer.byteLength(line, 'utf8') + 1
        if (bytes > MAX_CREDENTIALS_FILE_BYTES)
          throw new InputTooLargeError()

        const trimmed = line.trim()
        if (!lines.length && !trimmed)
          continue

        if (!lines.length) {
          lines.push(line)
          if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
            jsonMode = true
            try {
              JSON.parse(trimmed)
              break
            }
            catch {
              continue
            }
          }
          break
        }

        if (jsonMode && !trimmed)
          break

        lines.push(line)
        if (jsonMode) {
          try {
            JSON.parse(lines.join('\n'))
            break
          }
          catch {
            continue
          }
        }
      }

      promptOut.write('\n')
      if (!lines.length && closed)
        return undefined
      return lines.join('\n')
    },
    close() {
      rl.close()
    },
  }
}

function writeItemGuide(spec: CredentialItemSpec, out: Writable): void {
  out.write(`\n=== 配置 ${spec.title} (${spec.id}) ===\n`)
  out.write('配置后能做什么：\n')
  for (const cap of spec.capabilities)
    out.write(`  - ${cap}\n`)
  out.write('去哪里获取：\n')
  for (const guide of spec.obtainGuide)
    out.write(`  - ${guide}\n`)
  out.write('\n')
}

function writeAfterSaveHints(spec: CredentialItemSpec, summary: string, filePath: string, out: Writable): void {
  out.write(`已保存 ${spec.title}（${summary}）至 ${filePath}（权限 0600）。\n`)
  out.write('现在可以使用以下功能与命令：\n')
  for (const hint of spec.afterSaveHints)
    out.write(`  - ${hint}\n`)
}

async function promptRawInputForItem(spec: CredentialItemSpec, reader: InteractiveReader): Promise<string | undefined> {
  if (spec.inputMode === 'cookie')
    return reader.readCookiePayload(spec.inputGuide)

  if (spec.inputMode === 'stashdb') {
    const endpoint = await reader.readLine(
      `StashDB GraphQL 端点（直接回车使用默认 ${DEFAULT_STASHDB_ENDPOINT}）：`,
      { secret: false },
    )
    if (endpoint === undefined)
      return undefined
    const apiKey = await reader.readLine('StashDB API Key（输入不回显）：', { secret: true })
    if (apiKey === undefined)
      return undefined
    return JSON.stringify({ endpoint: endpoint.trim(), apiKey: apiKey.trim() })
  }

  return reader.readLine(spec.inputGuide, { secret: true })
}

async function configureItemInteractive(
  spec: CredentialItemSpec,
  reader: InteractiveReader,
  options: {
    filePath?: string
    env: NodeJS.ProcessEnv
    output: Writable
    errorOutput: Writable
    nowSeconds: number
    checkPermissions?: boolean
    verifyCtx: VerifyContext
  },
): Promise<'saved' | 'cancelled'> {
  writeItemGuide(spec, options.output)

  while (true) {
    let raw: string | undefined
    try {
      raw = await promptRawInputForItem(spec, reader)
    }
    catch (error) {
      if (error instanceof InputTooLargeError) {
        options.errorOutput.write('失败（INPUT_TOO_LARGE）：输入超过大小限制。\n下一步：请仅粘贴所需的单个凭据值。\n')
      }
      else {
        throw error
      }
    }

    if (raw === undefined)
      return 'cancelled'

    const parsed = spec.parseInput(raw, { nowSeconds: options.nowSeconds })
    if (!parsed.ok) {
      options.errorOutput.write(`校验失败（${parsed.code}）：${parsed.message}\n下一步：${parsed.nextStep}\n`)
    }
    else {
      options.output.write('正在验证凭据...\n')
      const verified = await spec.verify(parsed.verifyValues, options.verifyCtx)
      if (!verified.ok) {
        options.errorOutput.write(`验证失败（${verified.code}）：${verified.message}\n`)
        if (verified.nextStep)
          options.errorOutput.write(`下一步：${verified.nextStep}\n`)
      }
      else {
        try {
          const saved = await updateCredentialsFile(parsed.updates, {
            filePath: options.filePath,
            env: options.env,
            checkPermissions: options.checkPermissions,
          })
          writeAfterSaveHints(spec, parsed.summary, saved.filePath, options.output)
          return 'saved'
        }
        catch (error) {
          const code = error instanceof CredentialsFileError ? error.code : 'CREDENTIALS_FILE_UNREADABLE'
          const message = error instanceof CredentialsFileError ? error.message : '无法写入凭据文件'
          options.errorOutput.write(`保存失败（${code}）：${message}\n`)
          options.errorOutput.write(
            code === 'CREDENTIALS_FILE_INSECURE'
              ? '下一步：请先对凭据文件执行 chmod 600 修复权限后重试。\n'
              : '下一步：请检查凭据文件路径与目录写入权限后重试。\n',
          )
        }
      }
    }

    const answer = await reader.readLine('是否重试？(r 重试 / c 取消) [r]：', { secret: false })
    if (answer === undefined)
      return 'cancelled'
    const normalized = answer.trim().toLowerCase()
    if (normalized === 'c' || normalized === 'cancel' || normalized === 'n' || normalized === 'q')
      return 'cancelled'
  }
}

async function configureItemFromStdin(
  spec: CredentialItemSpec,
  options: {
    filePath?: string
    env: NodeJS.ProcessEnv
    input: Readable
    output: Writable
    errorOutput: Writable
    nowSeconds: number
    checkPermissions?: boolean
    verifyCtx: VerifyContext
  },
): Promise<number> {
  let raw: string
  try {
    raw = await readStreamAll(options.input)
  }
  catch (error) {
    if (error instanceof InputTooLargeError) {
      options.errorOutput.write('保存失败（INPUT_TOO_LARGE）：输入超过大小限制。\n下一步：请仅通过 stdin 传入所需凭据内容。\n')
      return 1
    }
    options.errorOutput.write('保存失败（INVALID_INPUT）：无法读取标准输入。\n')
    return 1
  }

  const parsed = spec.parseInput(raw, { nowSeconds: options.nowSeconds })
  if (!parsed.ok) {
    options.errorOutput.write(`校验失败（${parsed.code}）：${parsed.message}\n下一步：${parsed.nextStep}\n`)
    return 1
  }

  const verified = await spec.verify(parsed.verifyValues, options.verifyCtx)
  if (!verified.ok) {
    options.errorOutput.write(`验证失败（${verified.code}）：${verified.message}\n`)
    if (verified.nextStep)
      options.errorOutput.write(`下一步：${verified.nextStep}\n`)
    return 1
  }

  try {
    const saved = await updateCredentialsFile(parsed.updates, {
      filePath: options.filePath,
      env: options.env,
      checkPermissions: options.checkPermissions,
    })
    writeAfterSaveHints(spec, parsed.summary, saved.filePath, options.output)
    return 0
  }
  catch (error) {
    const code = error instanceof CredentialsFileError ? error.code : 'CREDENTIALS_FILE_UNREADABLE'
    const message = error instanceof CredentialsFileError ? error.message : '无法写入凭据文件'
    options.errorOutput.write(`保存失败（${code}）：${message}\n`)
    options.errorOutput.write(
      code === 'CREDENTIALS_FILE_INSECURE'
        ? '下一步：请先对凭据文件执行 chmod 600 修复权限后重试。\n'
        : '下一步：请检查凭据文件路径与目录写入权限后重试。\n',
    )
    return 1
  }
}

function writeStatusHuman(
  snapshot: Awaited<ReturnType<typeof collectCredentialsStatus>>,
  out: Writable,
): void {
  const fileLabel = snapshot.fileStatus === 'ok'
    ? '正常 (0600)'
    : snapshot.fileStatus === 'missing'
      ? '尚未创建'
      : snapshot.fileStatus === 'insecure'
        ? '权限过宽（需 chmod 600）'
        : '无法读取'
  out.write(`凭据文件：${snapshot.credentialsFile}（${fileLabel}）\n`)
  if (snapshot.fileError)
    out.write(`文件告警（${snapshot.fileError.code}）：${snapshot.fileError.message}\n`)
  out.write('\n')

  for (const item of snapshot.items) {
    out.write(`[${statusBadge(item.status)}] ${item.title} (${item.id})\n`)
    out.write(`  来源：${sourceLabel(item.source)}\n`)
    out.write(`  变量：${item.envKeys.join(', ')}\n`)
    out.write(`  作用：${item.purpose}\n`)
    if (item.errorCode)
      out.write(`  错误：${item.errorCode}${item.detail ? ` — ${item.detail}` : ''}\n`)
    else if (item.detail)
      out.write(`  详情：${item.detail}\n`)
  }
}

function writeCheckHuman(
  report: Awaited<ReturnType<typeof checkConfiguredCredentials>>,
  out: Writable,
): void {
  out.write(`凭据文件：${report.credentialsFile}\n`)
  if (report.fileError)
    out.write(`文件错误（${report.fileError.code}）：${report.fileError.message}\n`)
  for (const item of report.results) {
    const tag = item.status === 'passed' ? '通过' : item.status === 'skipped' ? '未配置' : '失败'
    out.write(`[${tag}] ${item.title} (${item.id}) [${item.code}]：${item.message}\n`)
    if (item.nextStep)
      out.write(`  下一步：${item.nextStep}\n`)
  }
}

async function runInteractiveMenu(options: {
  filePath?: string
  env: NodeJS.ProcessEnv
  input: Readable & { isTTY?: boolean }
  output: Writable
  errorOutput: Writable
  nowSeconds: number
  checkPermissions?: boolean
  verifyCtx: VerifyContext
}): Promise<number> {
  const reader = createInteractiveReader(options.input, options.output)
  try {
    while (true) {
      const snapshot = await collectCredentialsStatus({
        filePath: options.filePath,
        env: options.env,
        nowSeconds: options.nowSeconds,
        checkPermissions: options.checkPermissions,
      })

      options.output.write(`\n115Master 开发环境凭据配置（${snapshot.credentialsFile}）\n`)
      if (snapshot.fileError)
        options.errorOutput.write(`告警（${snapshot.fileError.code}）：${snapshot.fileError.message}\n`)

      for (let i = 0; i < snapshot.items.length; i++) {
        const item = snapshot.items[i]!
        const sourceSuffix = item.source !== 'none' ? ` · 来源：${sourceLabel(item.source)}` : ''
        options.output.write(`  ${i + 1}. [${statusBadge(item.status)}] ${item.title} (${item.id})${sourceSuffix}\n`)
        options.output.write(`     ${item.purpose}\n`)
      }
      options.output.write('  c. 验证所有已配置项 (--check)\n')
      options.output.write('  q. 退出\n')

      const choice = await reader.readLine('请选择要配置的项（输入编号或名称，q 退出）：', { secret: false })
      if (choice === undefined)
        return 0

      const normalized = choice.trim().toLowerCase()
      if (!normalized || normalized === 'q' || normalized === 'quit' || normalized === 'exit')
        return 0

      if (normalized === 'c' || normalized === 'check') {
        const report = await checkConfiguredCredentials({
          filePath: options.filePath,
          env: options.env,
          nowSeconds: options.nowSeconds,
          checkPermissions: options.checkPermissions,
          fetchImpl: options.verifyCtx.fetchImpl,
          thePornDBOrigin: options.verifyCtx.thePornDBOrigin,
          tmdbOrigin: options.verifyCtx.tmdbOrigin,
          signal: options.verifyCtx.signal,
        })
        writeCheckHuman(report, options.output)
        continue
      }

      const index = /^\d+$/.test(normalized) ? Number(normalized) - 1 : -1
      const spec = index >= 0 && index < CREDENTIAL_REGISTRY.length
        ? CREDENTIAL_REGISTRY[index]
        : getCredentialItem(normalized)

      if (!spec) {
        options.errorOutput.write('无效选择，请输入菜单中的编号、配置项名称或 q。\n')
        continue
      }

      await configureItemInteractive(spec, reader, {
        filePath: options.filePath,
        env: options.env,
        output: options.output,
        errorOutput: options.errorOutput,
        nowSeconds: options.nowSeconds,
        checkPermissions: options.checkPermissions,
        verifyCtx: options.verifyCtx,
      })
    }
  }
  catch (error) {
    if (error instanceof CancelledError) {
      options.errorOutput.write('已取消。\n')
      return 130
    }
    throw error
  }
  finally {
    reader.close()
  }
}

export async function runDevSetup(options: RunDevSetupOptions = {}): Promise<number> {
  const args = options.args ?? process.argv.slice(2)
  const env = options.env ?? process.env
  const input = options.input ?? process.stdin
  const output = options.output ?? process.stdout
  const errorOutput = options.errorOutput ?? process.stderr
  const nowSeconds = options.nowSeconds ?? Date.now() / 1000
  const fetchImpl = options.fetchImpl ?? fetch

  let values: { file?: string, status?: boolean, check?: boolean, json?: boolean, help?: boolean }
  let positionals: string[]
  try {
    ({ values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        file: { type: 'string' },
        status: { type: 'boolean' },
        check: { type: 'boolean' },
        json: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    }))
  }
  catch {
    errorOutput.write('参数无效（INVALID_ARGUMENTS）：禁止通过命令行参数传递密钥或未知选项，请运行 pnpm dev:setup --help 查看用法。\n')
    return 1
  }

  if (values.help) {
    output.write(buildHelpText())
    return 0
  }

  if (values.file !== undefined && !values.file.trim()) {
    errorOutput.write('参数无效（INVALID_ARGUMENTS）：--file 路径不能为空。\n')
    return 1
  }

  if (values.status && values.check) {
    errorOutput.write('参数无效（INVALID_ARGUMENTS）：--status 与 --check 不能同时使用。\n')
    return 1
  }

  if (positionals.length > 1) {
    errorOutput.write('参数无效（INVALID_ARGUMENTS）：最多指定一个配置项，禁止通过命令行参数传递凭据，请使用交互输入或 stdin。\n')
    return 1
  }

  let targetItem: CredentialItemSpec | undefined
  if (positionals.length === 1) {
    targetItem = getCredentialItem(positionals[0]!)
    if (!targetItem) {
      const validIds = CREDENTIAL_REGISTRY.map(item => item.id).join(' | ')
      errorOutput.write(`参数无效（INVALID_ARGUMENTS）：未知配置项，可选值：${validIds}。\n`)
      return 1
    }
  }

  if (values.status) {
    if (targetItem) {
      errorOutput.write('参数无效（INVALID_ARGUMENTS）：--status 不接受单独的配置项位置参数。\n')
      return 1
    }
    const snapshot = await collectCredentialsStatus({
      filePath: values.file,
      env,
      nowSeconds,
      checkPermissions: options.checkPermissions,
    })
    if (values.json) {
      output.write(`${JSON.stringify({
        credentialsFile: snapshot.credentialsFile,
        fileStatus: snapshot.fileStatus,
        ...(snapshot.fileError ? { fileError: snapshot.fileError } : {}),
        items: snapshot.items,
      }, null, 2)}\n`)
    }
    else {
      writeStatusHuman(snapshot, output)
    }
    return 0
  }

  const controller = new AbortController()
  const verifyCtx: VerifyContext = {
    signal: controller.signal,
    nowSeconds,
    fetchImpl,
    thePornDBOrigin: options.thePornDBOrigin,
    tmdbOrigin: options.tmdbOrigin,
  }

  if (values.check) {
    const report = await checkConfiguredCredentials({
      targetItem,
      filePath: values.file,
      env,
      nowSeconds,
      checkPermissions: options.checkPermissions,
      fetchImpl,
      thePornDBOrigin: options.thePornDBOrigin,
      tmdbOrigin: options.tmdbOrigin,
      signal: controller.signal,
    })
    if (values.json) {
      output.write(`${JSON.stringify({
        ok: report.ok,
        credentialsFile: report.credentialsFile,
        fileStatus: report.fileStatus,
        ...(report.fileError ? { fileError: report.fileError } : {}),
        results: report.results,
      }, null, 2)}\n`)
    }
    else {
      writeCheckHuman(report, output)
    }
    return report.ok ? 0 : 1
  }

  if (values.json) {
    errorOutput.write('参数无效（INVALID_ARGUMENTS）：--json 仅可与 --status 或 --check 搭配使用。\n')
    return 1
  }

  if (targetItem) {
    if (input.isTTY) {
      const reader = createInteractiveReader(input, output)
      try {
        const result = await configureItemInteractive(targetItem, reader, {
          filePath: values.file,
          env,
          output,
          errorOutput,
          nowSeconds,
          checkPermissions: options.checkPermissions,
          verifyCtx,
        })
        if (result === 'cancelled') {
          errorOutput.write('已取消。\n')
          return 130
        }
        return 0
      }
      catch (error) {
        if (error instanceof CancelledError) {
          errorOutput.write('已取消。\n')
          return 130
        }
        throw error
      }
      finally {
        reader.close()
      }
    }

    return configureItemFromStdin(targetItem, {
      filePath: values.file,
      env,
      input,
      output,
      errorOutput,
      nowSeconds,
      checkPermissions: options.checkPermissions,
      verifyCtx,
    })
  }

  if (!input.isTTY) {
    const validIds = CREDENTIAL_REGISTRY.map(item => item.id).join(' | ')
    errorOutput.write(`参数无效（INVALID_ARGUMENTS）：非交互模式下请指定配置项（${validIds}），或使用 --status / --check / --help。\n`)
    return 1
  }

  return runInteractiveMenu({
    filePath: values.file,
    env,
    input,
    output,
    errorOutput,
    nowSeconds,
    checkPermissions: options.checkPermissions,
    verifyCtx,
  })
}

export { CREDENTIAL_KEYS }

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runDevSetup().then((code) => {
    process.exitCode = code
  }).catch(() => {
    process.stderr.write('执行失败（UNEXPECTED_ERROR）：发生未预期错误。\n')
    process.exitCode = 1
  })
}
