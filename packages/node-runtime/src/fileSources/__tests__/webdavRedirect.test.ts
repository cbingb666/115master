import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http'
import { Buffer } from 'node:buffer'
import { createServer } from 'node:http'
import { createFileUid, createSourceId } from '@115master/file-index'
import { calculateOshash } from '@115master/movie-code'
import { afterEach, describe, expect, it } from 'vitest'
import { createWebDavCapabilities, createWebDavFileSource } from '../index.ts'

interface RecordedRequest {
  method: string
  url: string
  headers: IncomingHttpHeaders
  body: string
}

interface TestHttpServer {
  origin: string
  requests: RecordedRequest[]
  close: () => Promise<void>
}

async function startTestServer(
  handler: (req: IncomingMessage, res: ServerResponse, body: string) => void,
): Promise<TestHttpServer> {
  const requests: RecordedRequest[] = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8')
      requests.push({
        method: req.method ?? '',
        url: req.url ?? '',
        headers: { ...req.headers },
        body,
      })
      handler(req, res, body)
    })
  })

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  if (!address || typeof address === 'string')
    throw new Error('Failed to start test HTTP server')

  return {
    origin: `http://127.0.0.1:${address.port}`,
    requests,
    close: () => new Promise<void>((resolve, reject) => {
      server.close(err => err ? reject(err) : resolve())
    }),
  }
}

function makeBinaryPayload(size: number, seed: number): Uint8Array {
  const bytes = new Uint8Array(size)
  for (let i = 0; i < size; i += 1)
    bytes[i] = (i * 29 + seed) & 0xFF
  return bytes
}

function sendRangeOrFull(req: IncomingMessage, res: ServerResponse, payload: Uint8Array): void {
  const rangeHeader = req.headers.range
  if (rangeHeader) {
    const match = /^bytes=(\d+)-(\d+)$/.exec(rangeHeader)
    if (!match) {
      res.writeHead(416)
      res.end()
      return
    }
    const start = Number.parseInt(match[1]!, 10)
    const end = Math.min(Number.parseInt(match[2]!, 10), payload.byteLength - 1)
    const slice = payload.subarray(start, end + 1)
    res.writeHead(206, {
      'Content-Type': 'application/octet-stream',
      'Content-Range': `bytes ${start}-${end}/${payload.byteLength}`,
      'Content-Length': String(slice.byteLength),
    })
    res.end(Buffer.from(slice))
    return
  }

  res.writeHead(200, {
    'Content-Type': 'application/octet-stream',
    'Content-Length': String(payload.byteLength),
  })
  res.end(Buffer.from(payload))
}

function makePropfindXml(href: string, sizeBytes: number, etag: string): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">
  <D:response>
    <D:href>/dav/</D:href>
    <D:propstat>
      <D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop>
      <D:status>HTTP/1.1 200 OK</D:status>
    </D:propstat>
  </D:response>
  <D:response>
    <D:href>${href}</D:href>
    <D:propstat>
      <D:prop>
        <D:resourcetype/>
        <D:getcontentlength>${sizeBytes}</D:getcontentlength>
        <D:getlastmodified>Sat, 01 Feb 2025 12:00:00 GMT</D:getlastmodified>
        <D:getetag>${etag}</D:getetag>
      </D:prop>
      <D:status>HTTP/1.1 200 OK</D:status>
    </D:propstat>
  </D:response>
</D:multistatus>`
}

const closers: Array<() => Promise<void>> = []

afterEach(async () => {
  while (closers.length > 0)
    await closers.pop()!()
})

describe('webDAV redirect security hardening', () => {
  it('preserves Authorization and custom headers across same-origin 301/302/307/308 redirects for PROPFIND, GET, and Range 206 OSHASH', async () => {
    const videoBytes = makeBinaryPayload(180 * 1024, 17)
    const nfoBytes = new TextEncoder().encode('<movie><title>SameOrigin</title></movie>')
    const expectedOshash = await calculateOshash({
      size: videoBytes.byteLength,
      read: async (offset, length) => videoBytes.subarray(offset, offset + length),
    })

    const expectedAuth = `Basic ${Buffer.from('demo-user:demo-pass', 'utf8').toString('base64')}`

    const server = await startTestServer((req, res) => {
      const url = req.url ?? '/'

      if (url === '/dav/p307/' && req.method === 'PROPFIND') {
        res.writeHead(307, { Location: '../p-final/' })
        res.end()
        return
      }
      if (url === '/dav/p308/' && req.method === 'PROPFIND') {
        res.writeHead(308, { Location: '/dav/p-final/' })
        res.end()
        return
      }
      if (url === '/dav/p301/' && req.method === 'PROPFIND') {
        res.writeHead(301, { Location: '/dav/p-final/' })
        res.end()
        return
      }
      if (url === '/dav/p-final/' && req.method === 'PROPFIND') {
        expect(req.headers.authorization).toBe(expectedAuth)
        expect(req.headers['x-custom-auth']).toBe('same-origin-token')
        expect(req.headers.cookie).toBe('sid=demo-session')
        expect(req.headers.depth).toBe('1')
        res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' })
        res.end(makePropfindXml('/dav/p-final/Movie.mkv', videoBytes.byteLength, '"same-etag"'))
        return
      }

      if (url === '/dav/nfo-302.nfo' && req.method === 'GET') {
        res.writeHead(302, { Location: 'nfo-final.nfo' })
        res.end()
        return
      }
      if (url === '/dav/nfo-final.nfo' && req.method === 'GET') {
        expect(req.headers.authorization).toBe(expectedAuth)
        expect(req.headers['x-custom-auth']).toBe('same-origin-token')
        expect(req.headers.cookie).toBe('sid=demo-session')
        sendRangeOrFull(req, res, nfoBytes)
        return
      }

      if (url === '/dav/video-307.mkv' && req.method === 'GET') {
        res.writeHead(307, { Location: '/dav/video-302.mkv' })
        res.end()
        return
      }
      if (url === '/dav/video-302.mkv' && req.method === 'GET') {
        res.writeHead(302, { Location: 'video-final.mkv' })
        res.end()
        return
      }
      if (url === '/dav/video-final.mkv' && req.method === 'GET') {
        expect(req.headers.authorization).toBe(expectedAuth)
        expect(req.headers['x-custom-auth']).toBe('same-origin-token')
        expect(req.headers.cookie).toBe('sid=demo-session')
        sendRangeOrFull(req, res, videoBytes)
        return
      }

      res.writeHead(404)
      res.end()
    })
    closers.push(() => server.close())

    const sourceId = createSourceId('webdav', 'same-origin')
    const common = {
      baseUrl: `${server.origin}/dav`,
      username: 'demo-user',
      password: 'demo-pass',
      headers: {
        'X-Custom-Auth': 'same-origin-token',
        'Cookie': 'sid=demo-session',
      },
    }
    const source = createWebDavFileSource({ ...common, sourceId })
    const caps = createWebDavCapabilities(common)

    for (const rootNativeId of ['/p307', '/p308', '/p301']) {
      const page = await source.listEntries({
        rootNativeId,
        recursive: false,
        signal: new AbortController().signal,
      })
      expect(page.items.map(i => i.name)).toEqual(['Movie.mkv'])
    }

    const nfoData = await caps.sidecar!.readBytes(
      {
        uid: createFileUid(sourceId, '/nfo-302.nfo'),
        sourceId,
        nativeId: '/nfo-302.nfo',
        parentNativeId: '/',
        name: 'nfo-302.nfo',
        path: '/nfo-302.nfo',
        kind: 'nfo',
        sizeBytes: nfoBytes.byteLength,
        modifiedAtMs: 0,
        scanEpoch: 1,
      },
      4096,
      new AbortController().signal,
    )
    expect(new TextDecoder().decode(nfoData!)).toBe('<movie><title>SameOrigin</title></movie>')

    const hash = await caps.oshash!.computeOshash(
      {
        uid: createFileUid(sourceId, '/video-307.mkv'),
        sourceId,
        nativeId: '/video-307.mkv',
        parentNativeId: '/',
        name: 'video-307.mkv',
        path: '/video-307.mkv',
        kind: 'video',
        sizeBytes: videoBytes.byteLength,
        modifiedAtMs: 0,
        scanEpoch: 1,
      },
      new AbortController().signal,
    )
    expect(hash).toBe(expectedOshash)
  })

  it('strips Authorization, Proxy-Authorization, Cookie, and all user custom headers on cross-origin redirects while keeping protocol headers', async () => {
    const videoBytes = makeBinaryPayload(192 * 1024, 41)
    const nfoBytes = new TextEncoder().encode('<movie><title>PresignedCDN</title></movie>')
    const expectedOshash = await calculateOshash({
      size: videoBytes.byteLength,
      read: async (offset, length) => videoBytes.subarray(offset, offset + length),
    })

    const serverB = await startTestServer((req, res) => {
      const url = req.url ?? '/'
      if (url === '/cdn/propfind-target/' && req.method === 'PROPFIND') {
        res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' })
        res.end(makePropfindXml('/dav/cross/Remote.mkv', videoBytes.byteLength, '"cross-etag"'))
        return
      }
      if (url === '/cdn/presigned.nfo?sig=fake' && req.method === 'GET') {
        sendRangeOrFull(req, res, nfoBytes)
        return
      }
      if (url === '/cdn/presigned.mkv?sig=fake' && req.method === 'GET') {
        sendRangeOrFull(req, res, videoBytes)
        return
      }
      res.writeHead(404)
      res.end()
    })
    closers.push(() => serverB.close())

    const serverA = await startTestServer((req, res) => {
      const url = req.url ?? '/'
      if (url === '/dav/cross/' && req.method === 'PROPFIND') {
        res.writeHead(307, { Location: `${serverB.origin}/cdn/propfind-target/` })
        res.end()
        return
      }
      if (url === '/dav/sidecar.nfo' && req.method === 'GET') {
        res.writeHead(302, { Location: `${serverB.origin}/cdn/presigned.nfo?sig=fake` })
        res.end()
        return
      }
      if (url === '/dav/stream.mkv' && req.method === 'GET') {
        res.writeHead(302, { Location: `${serverB.origin}/cdn/presigned.mkv?sig=fake` })
        res.end()
        return
      }
      res.writeHead(404)
      res.end()
    })
    closers.push(() => serverA.close())

    const sourceId = createSourceId('webdav', 'cross-origin')
    const common = {
      baseUrl: `${serverA.origin}/dav`,
      username: 'alice',
      password: 'top-secret-password',
      headers: {
        'Proxy-Authorization': 'Basic cHJveHk6c2VjcmV0',
        'Cookie': 'session=top-secret-cookie',
        'X-Custom-Token': 'custom-secret-token',
        'X-Api-Key': 'api-secret-key',
      },
    }
    const source = createWebDavFileSource({ ...common, sourceId })
    const caps = createWebDavCapabilities(common)

    const page = await source.listEntries({
      rootNativeId: '/cross',
      recursive: false,
      signal: new AbortController().signal,
    })
    expect(page.items.map(i => i.name)).toEqual(['Remote.mkv'])

    const nfoData = await caps.sidecar!.readBytes(
      {
        uid: createFileUid(sourceId, '/sidecar.nfo'),
        sourceId,
        nativeId: '/sidecar.nfo',
        parentNativeId: '/',
        name: 'sidecar.nfo',
        path: '/sidecar.nfo',
        kind: 'nfo',
        sizeBytes: nfoBytes.byteLength,
        modifiedAtMs: 0,
        scanEpoch: 1,
      },
      4096,
      new AbortController().signal,
    )
    expect(new TextDecoder().decode(nfoData!)).toBe('<movie><title>PresignedCDN</title></movie>')

    const hash = await caps.oshash!.computeOshash(
      {
        uid: createFileUid(sourceId, '/stream.mkv'),
        sourceId,
        nativeId: '/stream.mkv',
        parentNativeId: '/',
        name: 'stream.mkv',
        path: '/stream.mkv',
        kind: 'video',
        sizeBytes: videoBytes.byteLength,
        modifiedAtMs: 0,
        scanEpoch: 1,
      },
      new AbortController().signal,
    )
    expect(hash).toBe(expectedOshash)

    /** Verify every request received by Server B had zero leaked auth or user custom headers. */
    expect(serverB.requests.length).toBeGreaterThanOrEqual(4) // 1 PROPFIND + 1 GET + 2 Range GETs
    for (const recorded of serverB.requests) {
      expect(recorded.headers.authorization).toBeUndefined()
      expect(recorded.headers['proxy-authorization']).toBeUndefined()
      expect(recorded.headers.cookie).toBeUndefined()
      expect(recorded.headers['x-custom-token']).toBeUndefined()
      expect(recorded.headers['x-api-key']).toBeUndefined()
    }

    const propfindAtB = serverB.requests.find(r => r.method === 'PROPFIND')!
    expect(propfindAtB.headers.depth).toBe('1')
    expect(propfindAtB.headers['content-type']).toContain('application/xml')

    const rangeAtB = serverB.requests.filter(r => r.url.includes('presigned.mkv'))
    expect(rangeAtB).toHaveLength(2)
    expect(rangeAtB[0]!.headers.range).toBe('bytes=0-65535')
  })

  it('never re-attaches auth or custom headers when bouncing back to initial origin (A -> B -> A)', async () => {
    const payload = new TextEncoder().encode('<movie><title>NoReflection</title></movie>')

    let originA = ''
    const serverB = await startTestServer((req, res) => {
      if (req.url === '/hop-b') {
        res.writeHead(302, { Location: `${originA}/dav/bounce-final.nfo` })
        res.end()
        return
      }
      res.writeHead(404)
      res.end()
    })
    closers.push(() => serverB.close())

    const serverA = await startTestServer((req, res) => {
      if (req.url === '/dav/bounce-start.nfo') {
        res.writeHead(302, { Location: `${serverB.origin}/hop-b` })
        res.end()
        return
      }
      if (req.url === '/dav/bounce-final.nfo') {
        sendRangeOrFull(req, res, payload)
        return
      }
      res.writeHead(404)
      res.end()
    })
    originA = serverA.origin
    closers.push(() => serverA.close())

    const sourceId = createSourceId('webdav', 'anti-reflection')
    const caps = createWebDavCapabilities({
      baseUrl: `${serverA.origin}/dav`,
      username: 'alice',
      password: 'bounce-password',
      headers: {
        'Cookie': 'sid=bounce-cookie',
        'X-Custom-Token': 'bounce-token',
      },
    })

    const bytes = await caps.sidecar!.readBytes(
      {
        uid: createFileUid(sourceId, '/bounce-start.nfo'),
        sourceId,
        nativeId: '/bounce-start.nfo',
        parentNativeId: '/',
        name: 'bounce-start.nfo',
        path: '/bounce-start.nfo',
        kind: 'nfo',
        sizeBytes: payload.byteLength,
        modifiedAtMs: 0,
        scanEpoch: 1,
      },
      4096,
      new AbortController().signal,
    )
    expect(new TextDecoder().decode(bytes!)).toBe('<movie><title>NoReflection</title></movie>')

    const firstAtA = serverA.requests.find(r => r.url === '/dav/bounce-start.nfo')!
    expect(firstAtA.headers.authorization).toBeDefined()
    expect(firstAtA.headers['x-custom-token']).toBe('bounce-token')

    const hopAtB = serverB.requests.find(r => r.url === '/hop-b')!
    expect(hopAtB.headers.authorization).toBeUndefined()
    expect(hopAtB.headers.cookie).toBeUndefined()
    expect(hopAtB.headers['x-custom-token']).toBeUndefined()

    const bounceBackAtA = serverA.requests.find(r => r.url === '/dav/bounce-final.nfo')!
    expect(bounceBackAtA.headers.authorization).toBeUndefined()
    expect(bounceBackAtA.headers.cookie).toBeUndefined()
    expect(bounceBackAtA.headers['x-custom-token']).toBeUndefined()
  })

  it('enforces maxRedirects limit, rejects loops and disallowed protocols, converts 303 to GET, and handles missing Location gracefully', async () => {
    const server = await startTestServer((req, res) => {
      const url = req.url ?? '/'

      const hopMatch = /^\/dav\/hop-(\d+)\.nfo$/.exec(url)
      if (hopMatch) {
        const next = Number.parseInt(hopMatch[1]!, 10) + 1
        res.writeHead(302, { Location: `/dav/hop-${next}.nfo` })
        res.end()
        return
      }

      if (url === '/dav/loop-a.nfo') {
        res.writeHead(302, { Location: '/dav/loop-b.nfo' })
        res.end()
        return
      }
      if (url === '/dav/loop-b.nfo') {
        res.writeHead(302, { Location: '/dav/loop-a.nfo' })
        res.end()
        return
      }

      if (url === '/dav/bad-proto.nfo') {
        res.writeHead(302, { Location: 'file:///etc/passwd' })
        res.end()
        return
      }

      if (url === '/dav/missing-loc.nfo' || url === '/dav/missing-loc.mkv') {
        res.writeHead(302)
        res.end('Redirect without Location')
        return
      }

      if (url === '/dav/see-other/' && req.method === 'PROPFIND') {
        res.writeHead(303, { Location: '/dav/see-other-get' })
        res.end()
        return
      }
      if (url === '/dav/see-other-get' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' })
        res.end(makePropfindXml('/dav/see-other/After303.mkv', 1024, '"etag-303"'))
        return
      }

      res.writeHead(404)
      res.end()
    })
    closers.push(() => server.close())

    const secretPassword = 'never-leak-this-password'
    const secretToken = 'never-leak-this-token'
    const sourceId = createSourceId('webdav', 'redirect-guards')
    const common = {
      baseUrl: `${server.origin}/dav`,
      username: 'guard-user',
      password: secretPassword,
      headers: { 'X-Secret': secretToken },
    }
    const source = createWebDavFileSource({ ...common, sourceId })
    const caps = createWebDavCapabilities(common)

    const makeEntry = (path: string, kind: 'nfo' | 'video' = 'nfo', sizeBytes = 128 * 1024) => ({
      uid: createFileUid(sourceId, path),
      sourceId,
      nativeId: path,
      parentNativeId: '/',
      name: path.slice(1),
      path,
      kind,
      sizeBytes,
      modifiedAtMs: 0,
      scanEpoch: 1,
    })

    /** 1) Exceeding maxRedirects (>5 hops) fails cleanly without leaking secrets. */
    let limitError: unknown
    try {
      await caps.sidecar!.readBytes(makeEntry('/hop-0.nfo'), 1024, new AbortController().signal)
    }
    catch (error) {
      limitError = error
    }
    expect(limitError).toBeInstanceOf(Error)
    expect((limitError as Error).message).toMatch(/redirect limit exceeded/i)
    expect((limitError as Error).message).not.toContain(secretPassword)
    expect((limitError as Error).message).not.toContain(secretToken)

    /** 2) Redirect loop fails immediately. */
    await expect(
      caps.sidecar!.readBytes(makeEntry('/loop-a.nfo'), 1024, new AbortController().signal),
    ).rejects.toThrow(/redirect loop/i)

    /** 3) Non-HTTP(S) redirect protocol (file://) is blocked without leaking secrets. */
    let protoError: unknown
    try {
      await caps.sidecar!.readBytes(makeEntry('/bad-proto.nfo'), 1024, new AbortController().signal)
    }
    catch (error) {
      protoError = error
    }
    expect(protoError).toBeInstanceOf(Error)
    expect((protoError as Error).message).toMatch(/unsupported protocol/i)
    expect((protoError as Error).message).not.toContain(secretPassword)
    expect((protoError as Error).message).not.toContain(secretToken)

    /** 4) Missing Location header on 302: GET throws HTTP 302, OSHASH gracefully returns null. */
    await expect(
      caps.sidecar!.readBytes(makeEntry('/missing-loc.nfo'), 1024, new AbortController().signal),
    ).rejects.toThrow(/HTTP 302/)

    const oshashOnMissingLoc = await caps.oshash!.computeOshash(
      makeEntry('/missing-loc.mkv', 'video', 128 * 1024),
      new AbortController().signal,
    )
    expect(oshashOnMissingLoc).toBeNull()

    /** 5) 303 converts PROPFIND into bodyless GET without Depth or Content-Type. */
    const seeOtherPage = await source.listEntries({
      rootNativeId: '/see-other',
      recursive: false,
      signal: new AbortController().signal,
    })
    expect(seeOtherPage.items.map(i => i.name)).toEqual(['After303.mkv'])
    const getAfter303 = server.requests.find(r => r.url === '/dav/see-other-get')!
    expect(getAfter303.method).toBe('GET')
    expect(getAfter303.body).toBe('')
    expect(getAfter303.headers.depth).toBeUndefined()
    expect(getAfter303.headers['content-type']).toBeUndefined()
  })
})
