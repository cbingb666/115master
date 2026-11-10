import type { BridgeEnvelope } from '@115master/shared/mcpBridge'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Session } from './session.ts'
import { Buffer } from 'node:buffer'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'
import { isPrivateIpv4, openBridgeMessage, sealBridgeMessage } from '@115master/shared/mcpBridge'
import { bridgeCookieJar } from './bridgeCookies.ts'
import { runWithSignal } from './runtime/nodeRequest.ts'

export interface BridgeOptions { host: string, port: number }
export class BridgeConfigError extends Error {}

function automaticBridgeHost() {
  /** Do not advertise common container/VPN adapters as another device's LAN destination. */
  const virtual = /^(?:lo$|loopback|docker|br-|veth|virbr|vmnet|vboxnet|tun|tap|utun|wg\d|tailscale|zt)/i
  const physical = /^(?:en|eth|wlan|wlp|wlx|wi-?fi|wireless|以太网)/i
  try {
    const candidates = Object.entries(networkInterfaces()).flatMap(([name, addresses]) =>
      virtual.test(name)
        ? []
        : (addresses || [])
            .filter(address => address.family === 'IPv4' && !address.internal && isPrivateIpv4(address.address))
            .map(address => ({ name, address: address.address, priority: physical.test(name) ? 0 : 1 })),
    )
    candidates.sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name) || a.address.localeCompare(b.address))
    return candidates[0]?.address
  }
  catch {
    return undefined
  }
}

export function parseBridgeOptions(host = 'auto', port?: string): BridgeOptions | undefined {
  if (port !== undefined && (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535))
    throw new BridgeConfigError('--bridge-port 必须是 1–65535 的端口。')
  if (host === 'loopback') {
    if (port !== undefined)
      throw new BridgeConfigError('--bridge-port 仅用于局域网 bridge，不能与 --bridge-host loopback 同时使用。')
    return
  }
  if (host === 'auto') {
    const detected = automaticBridgeHost()
    if (!detected) {
      if (port !== undefined)
        throw new BridgeConfigError('未找到可用的局域网地址，无法使用 --bridge-port；请通过 --bridge-host 指定本机私网 IPv4，或移除端口参数使用本机登录。')
      return
    }
    return { host: detected, port: port === undefined ? 0 : Number(port) }
  }
  if (!isPrivateIpv4(host))
    throw new BridgeConfigError('--bridge-host 必须是 auto、loopback 或本机的局域网 IPv4 地址（10.x、172.16–31.x 或 192.168.x）；不能使用 0.0.0.0 或公网地址。')
  return { host, port: port === undefined ? 0 : Number(port) }
}

interface Pairing {
  id: string
  token: string
  context: string
  epoch: string | undefined
  expires: number
  consumed: boolean
  controller: AbortController
}

function json(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(value))
}

async function readEnvelope(request: IncomingMessage) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += Buffer.byteLength(chunk)
    if (size > 90_000)
      throw new Error('Bridge request too large')
    chunks.push(Buffer.from(chunk))
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
}

/** Dedicated encrypted pairing transport. Callers validate user options with parseBridgeOptions. */
export class LanBridgeServer {
  private server?: Server
  private starting?: Promise<void>
  private stopping?: Promise<void>
  private base = ''
  private port = 0
  private attempt?: Pairing
  private expiry?: ReturnType<typeof setTimeout>
  private completed = false
  private generation = 0

  constructor(private session: Session, private options: BridgeOptions) {}

  async login() {
    const generation = this.generation
    const epoch = await this.session.store.loginEpoch()
    if (generation !== this.generation)
      throw new Error('配对已取消')
    await this.start()
    if (generation !== this.generation)
      throw new Error('配对已取消')
    this.attempt?.controller.abort()
    clearTimeout(this.expiry)
    this.completed = false
    const id = randomBytes(16).toString('base64url')
    const token = randomBytes(32).toString('base64url')
    this.attempt = {
      id,
      token,
      context: `115master-mcp:bridge:v1:${this.base}:${id}`,
      epoch,
      expires: Date.now() + 900_000,
      consumed: false,
      controller: new AbortController(),
    }
    this.expiry = setTimeout(() => {
      void this.close()
    }, 900_000).unref()
    const query = new URLSearchParams({ host: this.options.host, port: String(this.port), id, token })
    return { method: 'bridge' as const, url: `https://115.com/web/lixian/master/#/mcp?${query}`, expiresInSeconds: 900, status: 'pending' }
  }

  hasCompletedLogin() { return this.completed }

  clear() {
    this.completed = false
    return this.close()
  }

  async close() {
    ++this.generation
    clearTimeout(this.expiry)
    this.attempt?.controller.abort()
    this.attempt = undefined
    await this.starting?.catch(() => undefined)
    const server = this.server
    this.server = undefined
    this.starting = undefined
    if (server) {
      this.stopping = new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      })
    }
    await this.stopping
  }

  private async start() {
    await this.stopping
    if (!this.starting) {
      const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, (request, response) => {
        void this.handle(request, response).catch(() => {
          if (!response.headersSent)
            json(response, 400, { error: '配对未完成，请重新发起连接' })
          else
            response.destroy()
        })
      })
      server.maxConnections = 32
      server.setTimeout(15_000, socket => socket.destroy())
      this.server = server
      this.starting = new Promise<void>((resolve, reject) => {
        server.once('error', () => reject(new BridgeConfigError('无法启动局域网 bridge。请确认 --bridge-host 是本机地址，且 --bridge-port 未被占用。')))
        server.listen(this.options.port, this.options.host, () => {
          this.port = (server.address() as AddressInfo).port
          this.base = new URL(`http://${this.options.host}:${this.port}`).origin
          resolve()
        })
      })
    }
    try {
      await this.starting
    }
    catch (error) {
      await this.close()
      throw error
    }
  }

  private async handle(request: IncomingMessage, response: ServerResponse) {
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Referrer-Policy', 'no-referrer')
    if (request.headers.host !== new URL(this.base).host) {
      json(response, 403, { error: 'Invalid host' })
      return
    }
    if (request.method === 'GET' && request.url === '/health') {
      json(response, 200, { service: '115master-mcp-bridge', version: 1 })
      return
    }
    const attempt = this.attempt
    if (request.method !== 'POST' || !attempt || request.url !== `/bridge/${attempt.id}`) {
      json(response, 404, { error: 'Not found' })
      return
    }
    const valid = () => this.attempt === attempt && !attempt.controller.signal.aborted && attempt.expires > Date.now()
    if (!valid() || attempt.consumed) {
      json(response, 410, { error: '配对已过期或已使用，请重新发起连接' })
      return
    }
    if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
      json(response, 415, { error: 'Expected JSON' })
      return
    }
    let payload: unknown
    let envelope: BridgeEnvelope
    try {
      const value = await readEnvelope(request)
      payload = await openBridgeMessage(attempt.token, `${attempt.context}:request`, value)
      envelope = value as BridgeEnvelope
    }
    catch {
      json(response, 403, { error: '无法验证配对消息，请重新发起连接' })
      return
    }
    // Recheck after async body/decryption, then consume before any upstream work.
    if (!valid() || attempt.consumed) {
      json(response, 410, { error: '配对已过期或已使用，请重新发起连接' })
      return
    }
    attempt.consumed = true
    response.once('close', () => attempt.controller.abort())
    const jar = await bridgeCookieJar(payload)
    await runWithSignal(attempt.controller.signal, () => this.session.accept(jar, attempt.epoch, valid))
    const receipt = await sealBridgeMessage(attempt.token, `${attempt.context}:response:${envelope.iv}`, { authenticated: true })
    if (!valid())
      throw new Error('配对已取消')
    this.completed = true
    response.once('finish', () => {
      if (this.attempt === attempt)
        void this.close()
    })
    json(response, 200, receipt)
  }
}
