import type { Session } from './session.ts'
import { mkdtemp, rm } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { openBridgeMessage, sealBridgeMessage } from '@115master/shared/mcpBridge'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LanBridgeServer, parseBridgeOptions } from './lanBridge.ts'
import { createTestSession } from './testing/clock.ts'

vi.mock('node:os', async importOriginal => ({
  ...await importOriginal<typeof import('node:os')>(),
  networkInterfaces: vi.fn(() => ({})),
}))

function nic(address: string, internal = false): ReturnType<typeof networkInterfaces>[string] {
  return [{ address, family: 'IPv4', internal, netmask: '255.255.255.0', mac: '00:00:00:00:00:00', cidr: `${address}/24` }]
}

const localFetch = globalThis.fetch
const cookies = [{ name: 'UID', value: 'fixture-lan-session', domain: '.115.com', path: '/' }]
let directory: string
let session: Session
let server: LanBridgeServer

beforeEach(async () => {
  vi.mocked(networkInterfaces).mockReturnValue({})
  directory = await mkdtemp(join(tmpdir(), '115-lan-bridge-test-'))
  session = createTestSession(directory)
  // Only the internal transport binds loopback in tests; public configuration rejects it.
  server = new LanBridgeServer(session, { host: '127.0.0.1', port: 0 })
})
afterEach(async () => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  await server.close()
  await rm(directory, { recursive: true, force: true })
})

async function pairing() {
  const { url } = await server.login()
  const query = new URLSearchParams(new URL(url).hash.split('?')[1])
  const origin = `http://${query.get('host')}:${query.get('port')}`
  const id = query.get('id')!
  const token = query.get('token')!
  const context = `115master-mcp:bridge:v1:${origin}:${id}`
  const envelope = await sealBridgeMessage(token, `${context}:request`, { cookies })
  const endpoint = `${origin}/bridge/${id}`
  const post = (value: unknown = envelope) => localFetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  })
  return { origin, endpoint, token, context, envelope, post }
}

function mockUpstream() {
  const upstream = vi.fn(async () => Response.json({ state: true, data: { uid: 123456 } }))
  vi.stubGlobal('fetch', upstream)
  return upstream
}

it('supports private IPv4 overrides and explicit loopback with valid ports', () => {
  expect(parseBridgeOptions()).toBeUndefined()
  expect(parseBridgeOptions('loopback')).toBeUndefined()
  expect(parseBridgeOptions('192.168.1.10', '45115')).toEqual({ host: '192.168.1.10', port: 45115 })
  expect(parseBridgeOptions('10.0.0.2')).toEqual({ host: '10.0.0.2', port: 0 })
  for (const host of ['0.0.0.0', '127.0.0.1', '8.8.8.8', 'example.test', '192.168.01.2', '::1'])
    expect(() => parseBridgeOptions(host)).toThrow()
  for (const port of ['0', '-1', '65536', '80/path', 'abc'])
    expect(() => parseBridgeOptions('10.0.0.2', port)).toThrow()
  expect(() => parseBridgeOptions(undefined, '45115')).toThrow()
})

it('automatically chooses a LAN interface and random port without exposing virtual interfaces', () => {
  vi.mocked(networkInterfaces).mockReturnValue({
    docker0: nic('172.17.0.1'),
    tun0: nic('10.8.0.2'),
    lo: nic('127.0.0.1', true),
    enp2s0: nic('192.168.1.10'),
  })
  expect(parseBridgeOptions()).toEqual({ host: '192.168.1.10', port: 0 })
  expect(parseBridgeOptions('auto', '45115')).toEqual({ host: '192.168.1.10', port: 45115 })
  expect(parseBridgeOptions(undefined, '45115')).toEqual({ host: '192.168.1.10', port: 45115 })
  expect(parseBridgeOptions('loopback')).toBeUndefined()
  expect(() => parseBridgeOptions('loopback', '45115')).toThrow()
})

it('uses a stable physical interface preference on multiple NICs and falls back to loopback without a LAN', () => {
  vi.mocked(networkInterfaces).mockReturnValue({ 'custom': nic('10.1.0.2'), 'Wi-Fi': nic('192.168.2.10') })
  expect(parseBridgeOptions()?.host).toBe('192.168.2.10')
  vi.mocked(networkInterfaces).mockReturnValue({ 'Wi-Fi': nic('192.168.2.10'), 'custom': nic('10.1.0.2') })
  expect(parseBridgeOptions()?.host).toBe('192.168.2.10')
  vi.mocked(networkInterfaces).mockReturnValue({ docker0: nic('172.17.0.1'), eth0: nic('203.0.113.10') })
  expect(parseBridgeOptions()).toBeUndefined()
})

it('verifies encrypted credentials, authenticates its receipt and closes the LAN listener', async () => {
  const upstream = mockUpstream()
  const pair = await pairing()
  expect(JSON.stringify(pair.envelope)).not.toContain(cookies[0].value)
  expect(JSON.stringify(pair.envelope)).not.toContain(pair.token)
  const response = await pair.post()
  expect(response.status).toBe(200)
  const receipt = await response.json()
  expect(await openBridgeMessage(pair.token, `${pair.context}:response:${pair.envelope.iv}`, receipt)).toEqual({ authenticated: true })
  expect(upstream).toHaveBeenCalledTimes(1)
  expect(await (await session.store.load()).getCookieString('https://my.115.com')).toBe('UID=fixture-lan-session')
  expect(server.hasCompletedLogin()).toBe(true)
  await vi.waitFor(async () => expect(await pair.post().then(() => true, () => false)).toBe(false))
})

it('rejects an existing pairing after another process logs out of an empty session', async () => {
  mockUpstream()
  const pair = await pairing()
  await createTestSession(directory).logout()

  expect((await pair.post()).status).toBe(400)
  expect(server.hasCompletedLogin()).toBe(false)
  expect(await (await session.store.load()).getCookieString('https://my.115.com')).toBe('')

  const next = await pairing()
  expect((await next.post()).status).toBe(200)
})

it('rejects other routes, wrong Host, plaintext and tampered ciphertext without calling 115', async () => {
  const upstream = mockUpstream()
  const pair = await pairing()
  for (const path of ['/', '/session', '/auth/login', '/download/fixture', '/bridge'])
    expect((await localFetch(`${pair.origin}${path}`)).status).toBe(404)
  const health = await localFetch(`${pair.origin}/health`)
  expect(await health.json()).toEqual({ service: '115master-mcp-bridge', version: 1 })
  expect(health.headers.has('access-control-allow-origin')).toBe(false)
  const hostStatus = await new Promise<number | undefined>((resolve, reject) => {
    const request = httpRequest(pair.endpoint, { method: 'POST', headers: { Host: 'example.invalid' } }, (response) => {
      response.resume()
      resolve(response.statusCode)
    })
    request.on('error', reject)
    request.end()
  })
  expect(hostStatus).toBe(403)
  expect((await pair.post({ cookies })).status).toBe(403)
  const tampered = { ...pair.envelope, ciphertext: `${pair.envelope.ciphertext[0] === 'A' ? 'B' : 'A'}${pair.envelope.ciphertext.slice(1)}` }
  expect((await pair.post(tampered)).status).toBe(403)
  expect(upstream).not.toHaveBeenCalled()
})

it('invalid 115 credentials preserve the saved session and consume the pairing', async () => {
  await session.jar.setCookie('UID=fixture-existing; Secure; Domain=115.com; Path=/', 'https://115.com')
  await session.store.save(session.jar)
  const upstream = vi.fn(async () => Response.json({ state: false }))
  vi.stubGlobal('fetch', upstream)
  const pair = await pairing()
  expect((await pair.post()).status).toBe(400)
  expect((await pair.post()).status).toBe(410)
  expect(upstream).toHaveBeenCalledTimes(1)
  expect(await (await session.store.load()).getCookieString('https://my.115.com')).toBe('UID=fixture-existing')
})

it.each(['clear', 'expire'] as const)('%s revokes in-flight verification and prevents a late save', async (reason) => {
  let finish!: (response: Response) => void
  const pending = new Promise<Response>((resolve) => {
    finish = resolve
  })
  const upstream = vi.fn(() => pending)
  vi.stubGlobal('fetch', upstream)
  const pair = await pairing()
  const response = pair.post().catch(() => undefined)
  await vi.waitFor(() => expect(upstream).toHaveBeenCalledTimes(1))
  expect((await pair.post()).status).toBe(410)
  if (reason === 'clear') {
    await server.close()
  }
  else {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 901_000)
  }
  finish(Response.json({ state: true, data: { uid: 123456 } }))
  await response
  // Closing the listener can finish the HTTP response before verification releases its permit.
  await vi.waitFor(async () => expect((await session.control.status()).auth.active).toBe(0))
  expect(server.hasCompletedLogin()).toBe(false)
  expect(await (await session.store.load()).getCookieString('https://my.115.com')).toBe('')
})
