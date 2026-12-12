import type { Api } from '@115master/drive115'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { DownloadResource } from './downloadSource.ts'
import type { BridgeOptions } from './lanBridge.ts'
import type { ProtectedOperation } from './protectedOperations.ts'
import type { Session } from './session.ts'
import { Buffer } from 'node:buffer'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { Cookie, CookieJar } from 'tough-cookie'
import { z } from 'zod'
import { bridgeCookieJar } from './bridgeCookies.ts'
import { createDownloadResource, openDownloadResource } from './downloadSource.ts'
import { LanBridgeServer } from './lanBridge.ts'
import { ProtectedOperations } from './protectedOperations.ts'
import { publicError } from './results.ts'
import { runWithSignal } from './runtime/nodeRequest.ts'
import { createDrive } from './session.ts'

const captcha = z.object({ code: z.string().max(8), sign: z.string().max(1024) }).strict()
const text = z.string().min(1).max(4096)
const randomToken = () => randomBytes(32).toString('base64url')
interface Attempt {
  token: string
  epoch: string | undefined
  browserToken: string
  method: 'page' | 'bridge'
  verification: boolean
  expires: number
  status: 'pending' | 'complete'
  busy: boolean
  jar: CookieJar
  api: ReturnType<typeof createDrive>
}

async function body(request: IncomingMessage) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += Buffer.byteLength(chunk)
    if (size > 64 * 1024)
      throw new Error('请求过大')
    chunks.push(Buffer.from(chunk))
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
}

function json(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(value))
}

/** Loopback companion, not an MCP HTTP transport. */
export class LocalServer {
  readonly operations: ProtectedOperations

  private server = createServer((request, response) => {
    void this.handle(request, response).catch((cause: unknown) => {
      if (!response.headersSent && request.url?.startsWith('/download/')) {
        const error = publicError(cause)
        json(response, ('statusCode' in error ? error.statusCode : undefined) ?? 502, { error })
      }
      else if (!response.headersSent) {
        json(response, 400, { error: '请求未完成，请重新发起登录或重试' })
      }
      else {
        response.destroy()
      }
    })
  })

  private attempts = new Map<string, Attempt>()
  private resources = new Map<string, DownloadResource>()
  private starting?: Promise<void>
  private base = ''

  private lan?: LanBridgeServer

  constructor(private session: Session, private webDir = fileURLToPath(new URL('./web', import.meta.url)), bridge?: BridgeOptions) {
    this.operations = new ProtectedOperations(session)
    if (bridge)
      this.lan = new LanBridgeServer(session, bridge)
  }

  async start() {
    if (!this.starting) {
      this.starting = new Promise<void>((resolveStart, reject) => {
        this.server.once('error', reject)
        this.server.listen(0, '127.0.0.1', () => {
          this.base = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
          resolveStart()
        })
      })
    }
    await this.starting
    return this.base
  }

  async close() {
    await this.lan?.close()
    this.attempts.clear()
    this.resources.clear()
    this.operations.clear()
    if (!this.starting)
      return
    this.server.closeAllConnections()
    await new Promise<void>((done) => {
      this.server.close(() => done())
    })
  }

  clear() {
    void this.lan?.clear()
    this.attempts.clear()
    this.resources.clear()
    this.operations.clear()
  }

  async login(method: 'page' | 'bridge', verification = false) {
    if (method === 'bridge' && this.lan)
      return this.lan.login()
    const epoch = await this.session.store.loginEpoch()
    await this.start()
    this.prune()
    const token = randomToken()
    const jar = verification
      ? await this.session.exclusive(async () => {
          await this.session.reload()
          return this.session.store.load()
        })
      : new CookieJar()
    this.attempts.set(token, { token, epoch, browserToken: randomToken(), expires: Date.now() + 15 * 60_000, method, verification, status: 'pending', busy: false, jar, api: createDrive(jar, undefined, this.session.control, true) })
    const url = method === 'page'
      ? `${this.base}/#${token}`
      : `https://115.com/web/lixian/master/#/mcp?${new URLSearchParams({ port: new URL(this.base).port, token })}`
    return { method, url, expiresInSeconds: 900, status: 'pending' }
  }

  async authorize(operation: ProtectedOperation) {
    return this.operations.create(operation, await this.start())
  }

  hasCompletedLogin() {
    return Boolean(this.lan?.hasCompletedLogin()) || [...this.attempts.values()].some(attempt => attempt.status === 'complete')
  }

  async download(result: Api.VideoApi.Model.DownloadResult) {
    const resource = await createDownloadResource(this.session, result)
    await this.start()
    this.prune()
    const token = randomToken()
    this.resources.set(token, resource)
    return { url: { url: `${this.base}/download/${token}` }, expiresAt: new Date(resource.expires).toISOString(), accessScope: 'mcp-host' }
  }

  private prune() {
    for (const [key, item] of this.attempts) {
      if (item.expires < Date.now())
        this.attempts.delete(key)
    }
    for (const [key, item] of this.resources) {
      if (item.expires < Date.now())
        this.resources.delete(key)
    }
  }

  private async handle(request: IncomingMessage, response: ServerResponse) {
    this.prune()
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Content-Security-Policy', 'default-src \'self\'; img-src \'self\' data:; style-src \'self\' \'unsafe-inline\'; script-src \'self\'; connect-src \'self\'; frame-ancestors \'none\'; base-uri \'none\'')
    if (request.headers.host !== new URL(this.base).host) {
      json(response, 403, { error: 'Invalid host' })
      return
    }
    const url = new URL(request.url || '/', this.base)
    if (url.pathname.startsWith('/operation/')) {
      const token = request.headers.authorization?.replace(/^Bearer /, '')
      if (request.method !== 'POST' || request.headers.origin !== this.base || !token) {
        json(response, 403, { error: '请从有效的本地确认页提交' })
        return
      }
      if (url.pathname === '/operation/session') {
        json(response, 200, this.operations.describe(token))
      }
      else if (url.pathname === '/operation/cancel') {
        json(response, 200, this.operations.cancel(token))
      }
      else if (url.pathname === '/operation/submit') {
        const controller = new AbortController()
        response.on('close', () => controller.abort())
        json(response, 200, await this.operations.submit(token, await body(request), controller.signal))
      }
      else {
        json(response, 404, { error: 'Not found' })
      }
      return
    }
    if (url.pathname.startsWith('/download/') && (request.method === 'GET' || request.method === 'HEAD')) {
      const resource = this.resources.get(url.pathname.slice('/download/'.length))
      if (!resource) {
        json(response, 404, { error: '链接已过期，请重新获取' })
        return
      }
      const controller = new AbortController()
      response.on('close', () => controller.abort())
      const range = request.headers.range
      if (range && !/^bytes=\d*-\d*$/.test(range)) {
        json(response, 416, { error: 'Invalid range' })
        return
      }
      const head = request.method === 'HEAD'
      const upstream = await openDownloadResource(this.session, resource, controller.signal, head ? 'bytes=0-0' : range)
      const total = upstream.headers.get('content-range')?.match(/\/(\d+)$/)?.[1]
      if (head && (upstream.ok || (upstream.status === 416 && total === '0'))) {
        if (total || upstream.headers.get('content-length'))
          response.setHeader('Content-Length', total ?? upstream.headers.get('content-length')!)
        response.setHeader('Accept-Ranges', 'bytes')
        response.setHeader('Content-Type', upstream.headers.get('content-type') ?? 'application/octet-stream')
        await upstream.body?.cancel()
        response.writeHead(200)
        response.end()
        return
      }
      if (!upstream.ok) {
        await upstream.body?.cancel()
        if (upstream.status === 416 && total)
          response.setHeader('Content-Range', `bytes */${total}`)
        json(response, upstream.status, { error: '下载服务拒绝请求，请重新获取链接或检查请求范围', statusCode: upstream.status })
        return
      }
      for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
        const value = upstream.headers.get(name)
        if (value && !(name === 'content-length' && upstream.headers.has('content-encoding')))
          response.setHeader(name, value)
      }
      response.setHeader('Content-Disposition', 'attachment')
      response.writeHead(upstream.status)
      if (upstream.body && request.method !== 'HEAD')
        Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream).on('error', () => response.destroy()).pipe(response)
      else
        response.end()
      return
    }
    if (url.pathname === '/bridge' && request.method === 'POST') {
      const token = request.headers.authorization?.replace(/^Bearer /, '')
      const attempt = token ? this.attempts.get(token) : undefined
      if (!attempt || attempt.method !== 'bridge' || attempt.status !== 'pending' || attempt.busy) {
        json(response, 403, { error: '配对已过期或已使用，请重新发起登录' })
        return
      }
      attempt.busy = true
      const controller = new AbortController()
      response.on('close', () => controller.abort())
      try {
        const jar = await bridgeCookieJar(await body(request))
        const result = await runWithSignal(controller.signal, () => this.session.accept(jar, attempt.epoch, () => !controller.signal.aborted && this.attempts.get(attempt.token) === attempt && attempt.expires > Date.now()))
        attempt.status = 'complete'
        json(response, 200, result)
      }
      finally {
        attempt.busy = false
      }
      return
    }
    if (url.pathname === '/session' && request.method === 'POST') {
      const token = request.headers.authorization?.replace(/^Bearer /, '')
      const attempt = token ? this.attempts.get(token) : undefined
      if (request.headers.origin !== this.base || !attempt || attempt.method !== 'page' || attempt.status !== 'pending') {
        json(response, 403, { error: '登录链接已过期，请重新发起登录' })
        return
      }
      response.setHeader('Set-Cookie', `mcp_login_${new URL(this.base).port}=${attempt.browserToken}; HttpOnly; SameSite=Strict; Path=/; Max-Age=900`)
      json(response, 200, { ready: true, verification: attempt.verification })
      return
    }
    if (url.pathname.startsWith('/auth/') || url.pathname === '/image') {
      const name = `mcp_login_${new URL(this.base).port}=`
      const browserToken = request.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(name))?.slice(name.length)
      const attempt = [...this.attempts.values()].find(item => item.method === 'page' && item.browserToken === browserToken)
      if (!attempt || (request.headers.origin && request.headers.origin !== this.base)
        || (request.method === 'POST' && request.headers.origin !== this.base)) {
        json(response, 403, { error: '登录链接已过期，请重新发起登录' })
        return
      }
      if (url.pathname === '/image' && request.method === 'GET') {
        const kind = z.enum(['qrcode', 'prompt', 'single', 'all']).parse(url.searchParams.get('kind'))
        const nonce = z.coerce.number().finite().parse(url.searchParams.get('nonce') || Date.now())
        const source = kind === 'qrcode'
          ? attempt.api.drive.auth.getQrcodeImage(text.parse(url.searchParams.get('uid')), nonce)
          : attempt.api.drive.auth.getCaptchaImage(kind, z.coerce.number().int().min(0).max(9).parse(url.searchParams.get('id') || 0), nonce)
        const controller = new AbortController()
        response.on('close', () => controller.abort())
        const upstream = await attempt.api.request.get(source, { signal: controller.signal })
        const type = upstream.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
        if (!upstream.ok || !type || !/^image\/(?:png|jpeg|gif|webp|bmp|avif)$/.test(type)) {
          await upstream.body?.cancel().catch(() => {})
          json(response, 502, { error: '验证码图片响应无效' })
          return
        }
        response.writeHead(upstream.status, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' })
        response.end(Buffer.from(await upstream.arrayBuffer()))
        return
      }
      if (request.method !== 'POST' || attempt.status !== 'pending') {
        json(response, 409, { error: '登录已结束' })
        return
      }
      const controller = new AbortController()
      response.on('close', () => controller.abort())
      const input = await body(request)
      const method = url.pathname.slice('/auth/'.length)
      const mutating = ['login', 'loginQrcode', 'sendSms', 'verify', 'cancelClose', 'verifyCaptcha'].includes(method)
      if (mutating && attempt.busy) {
        json(response, 409, { error: '认证请求正在处理中' })
        return
      }
      if (mutating)
        attempt.busy = true
      try {
        const result = await runWithSignal(controller.signal, () => this.auth(attempt, method, input, controller.signal))
        json(response, 200, result)
      }
      finally {
        if (mutating)
          attempt.busy = false
      }
      return
    }
    if (request.method === 'GET' && (url.pathname === '/' || url.pathname.startsWith('/assets/'))) {
      const file = resolve(this.webDir, url.pathname === '/' ? 'index.html' : `.${url.pathname}`)
      if (!file.startsWith(resolve(this.webDir) + sep))
        throw new Error('Invalid asset path')
      const mime: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' }
      try {
        const content = await readFile(file)
        response.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream' })
        response.end(content)
      }
      catch {
        json(response, 404, { error: '页面资源不存在，请重新构建或安装 npm 包' })
      }
      return
    }
    json(response, 404, { error: 'Not found' })
  }

  private async auth(attempt: Attempt, method: string, input: unknown, signal: AbortSignal) {
    const auth = attempt.api.drive.auth
    let result: unknown
    switch (method) {
      case 'getQrcodeToken': result = await auth.getQrcodeToken(signal)
        break
      case 'getQrcodeStatus': result = await auth.getQrcodeStatus(z.object({ uid: text, time: text, sign: text, qrcode: z.string() }).strict().parse(input), signal)
        break
      case 'loginQrcode': result = await auth.loginQrcode(text.parse(input))
        break
      case 'getCaptchaSign': result = await auth.getCaptchaSign(signal)
        break
      case 'login': result = await auth.login(z.object({ account: text, password: text, country: z.string().optional(), remember: z.boolean().optional(), captcha: captcha.optional(), smsCode: z.string().max(32).optional() }).strict().parse(input))
        break
      case 'sendSms': result = await auth.sendSms(z.object({ userId: text, template: z.enum(['verify_code', 'login_from_two_step']), captcha: captcha.optional() }).strict().parse(input))
        break
      case 'verify': result = await auth.verify(z.object({ userId: text, code: text, codeId: text.optional(), ssoMode: text.optional() }).strict().parse(input))
        break
      case 'cancelClose': result = await auth.cancelClose(text.parse(input))
        break
      case 'verifyCaptcha': result = await auth.verifyCaptcha(captcha.parse(input))
        break
      default: throw new Error('Unknown authentication operation')
    }
    if (result && typeof result === 'object') {
      if (('kind' in result && result.kind === 'success') || (attempt.verification && method === 'verifyCaptcha' && 'state' in result && result.state === true)) {
        const outcome = result as Api.AuthApi.Res.LoginOutcome
        for (const [key, value] of Object.entries(outcome.cookies ?? {}))
          await attempt.jar.setCookie(new Cookie({ key, value, domain: '115.com', path: '/', secure: true }), 'https://115.com')
        signal.throwIfAborted()
        await this.session.accept(attempt.jar, attempt.epoch, () => !signal.aborted && this.attempts.get(attempt.token) === attempt && attempt.expires > Date.now(), attempt.verification)
        attempt.status = 'complete'
      }
      const { raw: _raw, cookies: _cookies, ...safe } = result as Record<string, unknown>
      return safe
    }
    return result
  }
}
