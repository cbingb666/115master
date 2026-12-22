import type { FileUid, SourceId } from '@115master/file-index'
import type { FileCapabilitiesPort } from '@115master/media-library'
import type { ScrapePolicy, ScraperEngineOptions } from '@115master/movie-source'
import { Buffer } from 'node:buffer'
import { mkdir, mkdtemp, open, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { DatabaseSync } from 'node:sqlite'
import { createFileIndexEngine, createFileUid, createSourceId } from '@115master/file-index'
import { createSqliteFileIndexStore } from '@115master/file-index/sqlite'
import { createMediaKey, createMediaLibraryEngine } from '@115master/media-library'
import { createSqliteMediaLibraryStore } from '@115master/media-library/sqlite'
import { calculateOshash, identifyMedia } from '@115master/movie-code'
import { createScraperEngine, decodeNfoDocument } from '@115master/movie-source'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFileLockLeaderGuard } from '../../leaderGuard.ts'
import { createNodeHtmlParser, createNodeXmlParser } from '../../parsers.ts'
import {
  createLocalFsCapabilities,
  createLocalFsFileSource,
  createWebDavCapabilities,
  createWebDavFileSource,
} from '../index.ts'

interface DavVirtualFile {
  content: Uint8Array
  etag: string
  modifiedAt: Date
  disableRange?: boolean
}

type DavNamespaceStyle = 'D' | 'd' | 'default'

interface MockWebDavServer {
  baseUrl: string
  files: Map<string, DavVirtualFile>
  dirs: Set<string>
  setNamespaceStyle: (style: DavNamespaceStyle) => void
  requireAuth: (username: string, password: string) => void
  expectedHeader?: { key: string, value: string }
  close: () => Promise<void>
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function encodeDavHref(mountPrefix: string, canonicalPath: string, isDir: boolean): string {
  const full = [...mountPrefix.split('/').filter(Boolean), ...canonicalPath.split('/').filter(Boolean)]
  const encoded = full.length === 0 ? '/' : `/${full.map(seg => encodeURIComponent(seg)).join('/')}`
  return isDir && !encoded.endsWith('/') ? `${encoded}/` : encoded
}

async function startMockWebDavServer(mountPrefix = '/dav'): Promise<MockWebDavServer> {
  const files = new Map<string, DavVirtualFile>()
  const dirs = new Set<string>(['/'])
  let nsStyle: DavNamespaceStyle = 'D'
  let requiredAuthHeader: string | undefined
  let expectedHeader: { key: string, value: string } | undefined

  function ensureParentDirs(canonicalPath: string): void {
    const parts = canonicalPath.split('/').filter(Boolean)
    let acc = ''
    for (let i = 0; i < parts.length - 1; i += 1) {
      acc += `/${parts[i]}`
      dirs.add(acc)
    }
  }

  function tag(name: string): string {
    if (nsStyle === 'default')
      return name
    return `${nsStyle}:${name}`
  }

  function renderResponse(href: string, isDir: boolean, file?: DavVirtualFile): string {
    const resType = isDir
      ? `<${tag('resourcetype')}><${tag('collection')}/></${tag('resourcetype')}>`
      : `<${tag('resourcetype')}/>`
    const extra = file
      ? `<${tag('getcontentlength')}>${file.content.byteLength}</${tag('getcontentlength')}>`
      + `<${tag('getlastmodified')}>${file.modifiedAt.toUTCString()}</${tag('getlastmodified')}>`
      + `<${tag('getetag')}>${escapeXml(file.etag)}</${tag('getetag')}>`
      : `<${tag('getlastmodified')}>${new Date('2025-01-01T00:00:00Z').toUTCString()}</${tag('getlastmodified')}>`
    return `<${tag('response')}>`
      + `<${tag('href')}>${escapeXml(href)}</${tag('href')}>`
      + `<${tag('propstat')}>`
      + `<${tag('prop')}>${resType}${extra}</${tag('prop')}>`
      + `<${tag('status')}>HTTP/1.1 200 OK</${tag('status')}>`
      + `</${tag('propstat')}>`
      + `</${tag('response')}>`
  }

  const server = createServer((req, res) => {
    if (requiredAuthHeader && req.headers.authorization !== requiredAuthHeader) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="dav"' })
      res.end('Unauthorized')
      return
    }
    if (expectedHeader && req.headers[expectedHeader.key.toLowerCase()] !== expectedHeader.value) {
      res.writeHead(403)
      res.end('Missing expected header')
      return
    }

    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1')
    const decodedPath = reqUrl.pathname
      .split('/')
      .map(seg => decodeURIComponent(seg))
      .join('/')

    const normalizedMount = mountPrefix.replace(/\/+$/, '')
    if (!decodedPath.startsWith(normalizedMount)) {
      res.writeHead(404)
      res.end('Not found')
      return
    }
    const sub = decodedPath.slice(normalizedMount.length) || '/'
    const canonical = sub === '/' ? '/' : sub.replace(/\/+$/, '')

    if (req.method === 'PROPFIND') {
      for (const path of files.keys())
        ensureParentDirs(path)

      if (!dirs.has(canonical)) {
        res.writeHead(404)
        res.end('Directory not found')
        return
      }

      const entriesXml: string[] = [renderResponse(encodeDavHref(normalizedMount, canonical, true), true)]
      const parentOf = (p: string) => {
        const parts = p.split('/').filter(Boolean)
        return parts.length <= 1 ? '/' : `/${parts.slice(0, -1).join('/')}`
      }

      for (const dirPath of dirs) {
        if (dirPath !== '/' && parentOf(dirPath) === canonical)
          entriesXml.push(renderResponse(encodeDavHref(normalizedMount, dirPath, true), true))
      }
      for (const [filePath, file] of files) {
        if (parentOf(filePath) === canonical)
          entriesXml.push(renderResponse(encodeDavHref(normalizedMount, filePath, false), false, file))
      }

      const rootNsAttr = nsStyle === 'default'
        ? 'xmlns="DAV:"'
        : `xmlns:${nsStyle}="DAV:"`
      const xml = `<?xml version="1.0" encoding="utf-8"?>`
        + `<${tag('multistatus')} ${rootNsAttr}>${entriesXml.join('')}</${tag('multistatus')}>`
      res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' })
      res.end(xml)
      return
    }

    if (req.method === 'GET') {
      const file = files.get(canonical)
      if (!file) {
        res.writeHead(404)
        res.end('Not found')
        return
      }

      const rangeHeader = req.headers.range
      if (rangeHeader && !file.disableRange) {
        const match = /^bytes=(\d+)-(\d+)$/.exec(rangeHeader)
        if (!match) {
          res.writeHead(416)
          res.end()
          return
        }
        const start = Number.parseInt(match[1]!, 10)
        const end = Math.min(Number.parseInt(match[2]!, 10), file.content.byteLength - 1)
        if (start > end || start >= file.content.byteLength) {
          res.writeHead(416)
          res.end()
          return
        }
        const slice = file.content.subarray(start, end + 1)
        res.writeHead(206, {
          'Content-Type': 'application/octet-stream',
          'Content-Range': `bytes ${start}-${end}/${file.content.byteLength}`,
          'Content-Length': String(slice.byteLength),
          'Accept-Ranges': 'bytes',
          'ETag': file.etag,
        })
        res.end(Buffer.from(slice))
        return
      }

      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(file.content.byteLength),
        'ETag': file.etag,
      })
      res.end(Buffer.from(file.content))
      return
    }

    res.writeHead(405)
    res.end()
  })

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const address = server.address()
  if (!address || typeof address === 'string')
    throw new Error('Failed to bind mock WebDAV server')

  const api: MockWebDavServer = {
    baseUrl: `http://127.0.0.1:${address.port}${mountPrefix}`,
    files,
    dirs,
    setNamespaceStyle(style) {
      nsStyle = style
    },
    requireAuth(username, password) {
      requiredAuthHeader = `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}`
    },
    get expectedHeader() {
      return expectedHeader
    },
    set expectedHeader(val) {
      expectedHeader = val
    },
    close: () => new Promise<void>((resolve, reject) => {
      server.close(err => err ? reject(err) : resolve())
    }),
  }
  return api
}

function makeBinaryPayload(size: number, seed: number): Uint8Array {
  const bytes = new Uint8Array(size)
  for (let i = 0; i < size; i += 1)
    bytes[i] = (i * 31 + seed) & 0xFF
  return bytes
}

async function computeExpectedOshash(bytes: Uint8Array): Promise<string> {
  return calculateOshash({
    size: bytes.byteLength,
    read: async (offset, length) => bytes.subarray(offset, offset + length),
  })
}

type MovieSourceConfigSnapshot = ReturnType<ScraperEngineOptions['config']['getSnapshot']>

function createStaticConfig(overrides?: Partial<MovieSourceConfigSnapshot>): MovieSourceConfigSnapshot {
  return {
    javOrigins: {
      JavDB: 'https://javdb.com',
      JavBus: 'https://www.javbus.com',
    },
    stashDB: {
      endpoint: 'https://stashdb.org/graphql',
      apiKey: overrides?.stashDB?.apiKey ?? '',
    },
    thePornDB: {
      apiKey: overrides?.thePornDB?.apiKey ?? '',
    },
    ...overrides,
  }
}

const cleanupCallbacks: Array<() => Promise<void> | void> = []

async function createTempDir(prefix = '115master-pr5-'): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  cleanupCallbacks.push(() => rm(dir, { recursive: true, force: true }))
  return dir
}

afterEach(async () => {
  while (cleanupCallbacks.length > 0) {
    const fn = cleanupCallbacks.pop()!
    await fn()
  }
})

describe('portable Node runtime end-to-end verification (PR-5)', () => {
  it('enforces LocalFS safety (path traversal, symlink guard, bounded read, 100MB OSHASH <= 20ms)', async () => {
    const rootDir = await createTempDir('115master-localfs-')
    const outsideDir = await createTempDir('115master-outside-')

    await mkdir(join(rootDir, 'Show Name', 'Season 1'), { recursive: true })
    await writeFile(join(rootDir, 'Show Name', 'Season 1', 'S01E01.mkv'), makeBinaryPayload(16_384, 7))
    await writeFile(join(rootDir, 'Show Name', 'Season 1', 'S01E01.nfo'), '0123456789ABCDEF')
    await writeFile(join(outsideDir, 'secret.txt'), 'TOP-SECRET')

    // Symlink pointing outside rootDir + symlink cycle pointing back to parent directory.
    await symlink(join(outsideDir, 'secret.txt'), join(rootDir, 'escape-link.nfo'))
    await symlink(join(rootDir, 'Show Name'), join(rootDir, 'Show Name', 'Season 1', 'loop-dir'))

    const sourceId = createSourceId('local', 'safety')
    const sourceStrict = createLocalFsFileSource({ sourceId, rootDir })
    const strictPage = await sourceStrict.listEntries({
      rootNativeId: '.',
      recursive: true,
      signal: new AbortController().signal,
    })
    expect(strictPage.items.some(item => item.name === 'escape-link.nfo')).toBe(false)
    expect(strictPage.items.some(item => item.name === 'loop-dir')).toBe(false)

    const videoItem = strictPage.items.find(item => item.name === 'S01E01.mkv')!
    expect(videoItem.path).toBe('Show Name/Season 1/S01E01.mkv')
    expect(await sourceStrict.getAncestorNames!(videoItem.nativeId, new AbortController().signal))
      .toEqual(['Season 1', 'Show Name'])
    expect(await sourceStrict.getAncestorNames!(videoItem.parentNativeId!, new AbortController().signal))
      .toEqual(['Season 1', 'Show Name'])

    /** With followSymlinks=true, outside symlink is still excluded and symlink loop terminates cleanly. */
    const sourceFollow = createLocalFsFileSource({ sourceId, rootDir, followSymlinks: true })
    const followPage = await sourceFollow.listEntries({
      rootNativeId: '.',
      recursive: true,
      signal: new AbortController().signal,
    })
    expect(followPage.items.some(item => item.name === 'escape-link.nfo')).toBe(false)
    expect(followPage.items.some(item => item.name === 'S01E01.mkv')).toBe(true)

    const caps = createLocalFsCapabilities({ rootDir })
    const nfoItem = strictPage.items.find(item => item.name === 'S01E01.nfo')!
    const bounded = await caps.sidecar!.readBytes(
      { ...nfoItem, uid: createFileUid(sourceId, nfoItem.nativeId), sourceId, scanEpoch: 1 },
      6,
      new AbortController().signal,
    )
    expect(new TextDecoder().decode(bounded!)).toBe('012345')

    /** Reject path traversal outside rootDir and intermediate symlink directories. */
    await expect(
      caps.sidecar!.readBytes(
        {
          uid: createFileUid(sourceId, 'bad'),
          sourceId,
          nativeId: 'bad',
          parentNativeId: null,
          name: 'secret.txt',
          path: '../secret.txt',
          kind: 'nfo',
          sizeBytes: 10,
          modifiedAtMs: 0,
          scanEpoch: 1,
        },
        1024,
        new AbortController().signal,
      ),
    ).rejects.toThrow(/escapes root/i)

    await symlink(outsideDir, join(rootDir, 'outside-dir-link'))
    await expect(
      caps.sidecar!.readBytes(
        {
          uid: createFileUid(sourceId, 'escape-parent'),
          sourceId,
          nativeId: 'escape-parent',
          parentNativeId: null,
          name: 'secret.txt',
          path: 'outside-dir-link/secret.txt',
          kind: 'nfo',
          sizeBytes: 10,
          modifiedAtMs: 0,
          scanEpoch: 1,
        },
        1024,
        new AbortController().signal,
      ),
    ).rejects.toThrow(/escapes root/i)

    await symlink(join(rootDir, 'Show Name'), join(rootDir, 'inside-dir-link'))
    await expect(
      caps.sidecar!.readBytes(
        {
          uid: createFileUid(sourceId, 'inside-parent-link'),
          sourceId,
          nativeId: 'inside-parent-link',
          parentNativeId: null,
          name: 'S01E01.nfo',
          path: 'inside-dir-link/Season 1/S01E01.nfo',
          kind: 'nfo',
          sizeBytes: 16,
          modifiedAtMs: 0,
          scanEpoch: 1,
        },
        1024,
        new AbortController().signal,
      ),
    ).rejects.toThrow(/symbolic link/i)

    /** 100MB sparse local file OSHASH benchmark: reads only 64KB head + 64KB tail (<= 20ms). */
    const largePath = join(rootDir, 'Sparse.100MB.mkv')
    const fileSize = 100 * 1024 * 1024
    const headChunk = makeBinaryPayload(64 * 1024, 11)
    const tailChunk = makeBinaryPayload(64 * 1024, 29)
    const handle = await open(largePath, 'w+')
    try {
      await handle.truncate(fileSize)
      await handle.write(headChunk, 0, headChunk.byteLength, 0)
      await handle.write(tailChunk, 0, tailChunk.byteLength, fileSize - tailChunk.byteLength)
    }
    finally {
      await handle.close()
    }

    const expectedLargeHash = await calculateOshash({
      size: fileSize,
      read: async offset => offset === 0 ? headChunk : tailChunk,
    })

    const t0 = performance.now()
    const computedLargeHash = await caps.oshash!.computeOshash(
      {
        uid: createFileUid(sourceId, 'sparse-100mb'),
        sourceId,
        nativeId: 'sparse-100mb',
        parentNativeId: null,
        name: 'Sparse.100MB.mkv',
        path: 'Sparse.100MB.mkv',
        kind: 'video',
        sizeBytes: fileSize,
        modifiedAtMs: Date.now(),
        scanEpoch: 1,
      },
      new AbortController().signal,
    )
    const elapsedMs = performance.now() - t0
    expect(computedLargeHash).toBe(expectedLargeHash)
    expect(computedLargeHash).toMatch(/^[\da-f]{16}$/)
    expect(elapsedMs).toBeLessThanOrEqual(20)
  })

  it('supports WebDAV namespace variants, Basic Auth, custom headers, and graceful non-206 OSHASH fallback', async () => {
    const dav = await startMockWebDavServer('/dav')
    cleanupCallbacks.push(() => dav.close())
    dav.requireAuth('alice', 's3cr3t')
    dav.expectedHeader = { key: 'X-Client-Id', value: '115master-node' }

    const videoBytes = makeBinaryPayload(200 * 1024, 42)
    const noRangeBytes = makeBinaryPayload(160 * 1024, 99)
    dav.files.set('/影视 库/沙丘 2024.mkv', {
      content: videoBytes,
      etag: '"strong-dune-01"',
      modifiedAt: new Date('2025-02-01T12:00:00Z'),
    })
    dav.files.set('/影视 库/NoRange.2024.mkv', {
      content: noRangeBytes,
      etag: 'W/"weak-norange-01"',
      modifiedAt: new Date('2025-02-02T12:00:00Z'),
      disableRange: true,
    })

    const sourceId = createSourceId('webdav', 'ns-test')
    const common = {
      baseUrl: dav.baseUrl,
      username: 'alice',
      password: 's3cr3t',
      headers: { 'X-Client-Id': '115master-node' },
    }
    const source = createWebDavFileSource({ ...common, sourceId })
    const caps = createWebDavCapabilities(common)

    for (const style of ['D', 'd', 'default'] as const) {
      dav.setNamespaceStyle(style)
      const page = await source.listEntries({
        rootNativeId: '/',
        recursive: true,
        signal: new AbortController().signal,
      })
      const dune = page.items.find(item => item.name === '沙丘 2024.mkv')
      const noRange = page.items.find(item => item.name === 'NoRange.2024.mkv')
      expect(dune?.path).toBe('/影视 库/沙丘 2024.mkv')
      expect(dune?.contentHash).toEqual({ algo: 'etag', value: '"strong-dune-01"' })
      expect(noRange?.contentHash).toEqual({ algo: 'etag', value: 'W/"weak-norange-01"' })
    }

    expect(await source.getAncestorNames!('/影视 库/沙丘 2024.mkv', new AbortController().signal))
      .toEqual(['影视 库'])
    expect(await source.getAncestorNames!('/影视 库', new AbortController().signal))
      .toEqual(['影视 库'])

    const hashOk = await caps.oshash!.computeOshash(
      {
        uid: createFileUid(sourceId, '/影视 库/沙丘 2024.mkv'),
        sourceId,
        nativeId: '/影视 库/沙丘 2024.mkv',
        parentNativeId: '/影视 库',
        name: '沙丘 2024.mkv',
        path: '/影视 库/沙丘 2024.mkv',
        kind: 'video',
        sizeBytes: videoBytes.byteLength,
        modifiedAtMs: Date.now(),
        scanEpoch: 1,
      },
      new AbortController().signal,
    )
    expect(hashOk).toBe(await computeExpectedOshash(videoBytes))

    /** Server returns 200 OK without Range -> graceful null. */
    const hashFallback = await caps.oshash!.computeOshash(
      {
        uid: createFileUid(sourceId, '/影视 库/NoRange.2024.mkv'),
        sourceId,
        nativeId: '/影视 库/NoRange.2024.mkv',
        parentNativeId: '/影视 库',
        name: 'NoRange.2024.mkv',
        path: '/影视 库/NoRange.2024.mkv',
        kind: 'video',
        sizeBytes: noRangeBytes.byteLength,
        modifiedAtMs: Date.now(),
        scanEpoch: 1,
      },
      new AbortController().signal,
    )
    expect(hashFallback).toBeNull()

    /** Server returns 206 with null body -> graceful null instead of throwing. */
    const nullBodyCaps = createWebDavCapabilities({
      baseUrl: dav.baseUrl,
      fetch: async () => new Response(null, {
        status: 206,
        headers: { 'Content-Range': `bytes 0-65535/${videoBytes.byteLength}` },
      }),
    })
    const nullBodyHash = await nullBodyCaps.oshash!.computeOshash(
      {
        uid: createFileUid(sourceId, '/影视 库/沙丘 2024.mkv'),
        sourceId,
        nativeId: '/影视 库/沙丘 2024.mkv',
        parentNativeId: '/影视 库',
        name: '沙丘 2024.mkv',
        path: '/影视 库/沙丘 2024.mkv',
        kind: 'video',
        sizeBytes: videoBytes.byteLength,
        modifiedAtMs: Date.now(),
        scanEpoch: 1,
      },
      new AbortController().signal,
    )
    expect(nullBodyHash).toBeNull()
  })

  it('path 1 (file-index only): indexes LocalFS + WebDAV into standalone file-index.sqlite without scraper or media-library', async () => {
    const workDir = await createTempDir('115master-path1-')
    const localRoot = join(workDir, 'local')
    await mkdir(join(localRoot, 'Movies'), { recursive: true })
    await writeFile(join(localRoot, 'Movies', 'Dune.Part.Two.2024.mkv'), makeBinaryPayload(32_768, 1))
    await writeFile(join(localRoot, 'Movies', 'Dune.Part.Two.2024.srt'), '1\n00:00:01,000 --> 00:00:02,000\nHi\n')
    await writeFile(join(localRoot, 'Movies', 'poster.jpg'), Uint8Array.from([0xFF, 0xD8, 0xFF, 0xD9]))

    const dav = await startMockWebDavServer('/dav')
    cleanupCallbacks.push(() => dav.close())
    dav.files.set('/Remote/Arrival.2016.mkv', {
      content: makeBinaryPayload(24_576, 2),
      etag: '"arrival-etag"',
      modifiedAt: new Date('2025-01-10T00:00:00Z'),
    })
    dav.files.set('/Remote/Arrival.2016.nfo', {
      content: new TextEncoder().encode('<movie><title>Arrival</title></movie>'),
      etag: '"arrival-nfo"',
      modifiedAt: new Date('2025-01-10T00:00:00Z'),
    })

    const indexDb = new DatabaseSync(join(workDir, 'file-index.sqlite'))
    cleanupCallbacks.push(() => indexDb.close())
    const indexStore = createSqliteFileIndexStore(indexDb)

    const localSourceId = createSourceId('local', 'path1')
    const davSourceId = createSourceId('webdav', 'path1')

    const localEngine = createFileIndexEngine({
      source: createLocalFsFileSource({ sourceId: localSourceId, rootDir: localRoot }),
      store: indexStore,
    })
    const davEngine = createFileIndexEngine({
      source: createWebDavFileSource({ sourceId: davSourceId, baseUrl: dav.baseUrl }),
      store: indexStore,
    })

    const localSummary = await localEngine.syncFull({ id: 'local-all', sourceId: localSourceId, rootNativeId: '.' })
    const davSummary = await davEngine.syncFull({ id: 'dav-all', sourceId: davSourceId, rootNativeId: '/' })

    expect(localSummary.added).toBe(4) // Movies dir + mkv + srt + jpg
    expect(davSummary.added).toBe(3) // Remote dir + mkv + nfo

    const localQuery = await localEngine.queryEntries({ kinds: ['video', 'subtitle', 'image'] })
    expect(localQuery.total).toBe(3)
    const davQuery = await davEngine.queryEntries({ kinds: ['video', 'nfo'] })
    expect(davQuery.total).toBe(2)

    localEngine.dispose()
    davEngine.dispose()
  })

  it('path 2 (stateless single scrape): runs HTML source, JSON source, multi-encoding NFO, and LocalFS OSHASH without DB or DOMParser', async () => {
    const workDir = await createTempDir('115master-path2-')
    const videoFile = join(workDir, 'SSIS-777.mkv')
    const videoBytes = makeBinaryPayload(200 * 1024, 55)
    await writeFile(videoFile, videoBytes)
    const expectedHash = await computeExpectedOshash(videoBytes)

    const parseHtml = createNodeHtmlParser()
    const parseXml = createNodeXmlParser()
    const localCaps = createLocalFsCapabilities({ rootDir: workDir })

    let observedOshashQuery: string | undefined

    const mockTransport = async (url: string, init?: RequestInit): Promise<Response> => {
      if (url.includes('javbus.com')) {
        return new Response(`<!doctype html><html><body>
          <div class="container">
            <h3>SSIS-777 Pure Node JavBus</h3>
            <div class="row movie">
              <div class="col-md-3 info">
                <p><span class="header">識別碼:</span> <span>SSIS-777</span></p>
                <p><span class="header">發行日期:</span> 2024-06-01</p>
              </div>
            </div>
          </div>
        </body></html>`, { status: 200, headers: { 'Content-Type': 'text/html' } })
      }
      if (url.includes('api.bgm.tv')) {
        return new Response(JSON.stringify({
          data: [{
            id: 424883,
            type: 2,
            name: '葬送のフリーレン',
            name_cn: '葬送的芙莉莲',
            date: '2023-09-29',
            summary: '勇者一行打倒魔王之后的故事。',
            rating: { score: 8.6, total: 12000 },
            images: { large: 'https://lain.bgm.tv/pic/cover/l/frieren.jpg' },
            tags: [{ name: '奇幻', count: 500 }],
          }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.includes('stashdb.org/graphql')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          query?: string
          variables?: { fingerprints?: Array<Array<{ hash?: string }>> }
        }
        if (body.query?.includes('findScenesBySceneFingerprints')) {
          const hash = body.variables?.fingerprints?.[0]?.[0]?.hash
          observedOshashQuery = hash
          return new Response(JSON.stringify({
            data: {
              findScenesBySceneFingerprints: [[{
                id: '11111111-2222-3333-4444-555555555555',
                deleted: false,
                title: 'OSHASH Matched Scene',
                release_date: '2024-05-01',
                duration: 1800,
                code: 'OSH-001',
                details: 'Matched via 64KB head/tail OSHASH',
                studio: { id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', name: 'NodeStudio' },
                images: [],
                performers: [],
                tags: [],
                urls: [],
                fingerprints: [{ hash, algorithm: 'OSHASH' }],
              }]],
            },
          }), { status: 200, headers: { 'Content-Type': 'application/json' } })
        }
        return new Response(JSON.stringify({
          data: {
            queryScenes: { scenes: [] },
            byTitle: { scenes: [] },
          },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response('Not Found', { status: 404 })
    }

    const scraper = createScraperEngine({
      config: {
        getSnapshot: () => createStaticConfig({
          stashDB: { endpoint: 'https://stashdb.org/graphql', apiKey: 'fake-test-key' },
        }),
      },
      transports: {
        anonymous: mockTransport,
        credential: mockTransport,
        bounded: mockTransport,
      },
      parseHtml,
      parseXml,
      userAgent: 'NodeRuntimeTest/1.0',
    })
    cleanupCallbacks.push(() => scraper.dispose())

    const policy: ScrapePolicy = {
      version: 1,
      nfoEnabled: true,
      enabledSources: ['JavBus', 'Bangumi', 'StashDB'],
      categoryOrders: {
        movie: ['Bangumi'],
        tv_episode: ['Bangumi'],
        anime: ['Bangumi'],
        jav_code: ['JavBus', 'StashDB'],
      },
    }

    /** 1) HTML source (JavBus) via createNodeHtmlParser */
    const htmlOutcome = await scraper.scrapeOne({
      input: {
        identity: identifyMedia({ filename: 'SSIS-777.mkv' }),
        fileName: 'SSIS-777.mkv',
      },
      policy,
      priority: 0,
      signal: new AbortController().signal,
    })
    expect(htmlOutcome.status).toBe('matched')
    if (htmlOutcome.status === 'matched') {
      expect(htmlOutcome.matchedSource).toBe('JavBus')
      expect(htmlOutcome.result.movie.title).toBe('Pure Node JavBus')
    }

    /** 2) JSON source (Bangumi) */
    const jsonOutcome = await scraper.scrapeOne({
      input: {
        identity: identifyMedia({ filename: '[SubGroup] 葬送的芙莉莲 - 01 [1080p].mkv' }),
        fileName: '[SubGroup] 葬送的芙莉莲 - 01 [1080p].mkv',
      },
      policy,
      priority: 0,
      signal: new AbortController().signal,
    })
    expect(jsonOutcome.status).toBe('matched')
    if (jsonOutcome.status === 'matched') {
      expect(jsonOutcome.matchedSource).toBe('Bangumi')
      expect(jsonOutcome.result.movie.title).toBe('葬送的芙莉莲')
    }

    /** 3) Local NFO (UTF-8 / GBK / Shift-JIS) via loadLocalNfo helper + decodeNfoDocument */
    const gbkNfoBytes = Uint8Array.from([
      ...Buffer.from('<?xml version="1.0" encoding="GBK"?><movie><title>', 'ascii'),
      0xC7,
      0xA7,
      0xD3,
      0xEB,
      0xC7,
      0xA7,
      0xD1,
      0xB0,
      ...Buffer.from('</title><year>2001</year></movie>', 'ascii'),
    ])
    const nfoOutcome = await scraper.scrapeOne({
      input: {
        identity: identifyMedia({ filename: 'Spirited.Away.2001.mkv' }),
        fileName: 'Spirited.Away.2001.mkv',
        loadLocalNfo: async (_sig, helpers) => (await helpers.decodeNfoDocument(gbkNfoBytes)).movie ?? null,
      },
      policy,
      priority: 0,
      signal: new AbortController().signal,
    })
    expect(nfoOutcome.status).toBe('matched')
    if (nfoOutcome.status === 'matched') {
      expect(nfoOutcome.matchedSource).toBe('NFO')
      expect(nfoOutcome.result.movie.title).toBe('千与千寻')
    }

    const sjisNfoBytes = Uint8Array.from([
      ...Buffer.from('<?xml version="1.0" encoding="Shift_JIS"?><movie><title>', 'ascii'),
      0x90,
      0xE7,
      0x82,
      0xC6,
      0x90,
      0xE7,
      0x90,
      0x71,
      ...Buffer.from('</title><year>2001</year></movie>', 'ascii'),
    ])
    const sjisDoc = await decodeNfoDocument(sjisNfoBytes, 'text/xml', { parseXml })
    expect(sjisDoc.movie?.title).toBe('千と千尋')

    /** 4) LocalFS 64KB OSHASH -> StashDB lookup */
    const oshashPolicy: ScrapePolicy = {
      version: 2,
      nfoEnabled: false,
      enabledSources: ['StashDB'],
      categoryOrders: {
        movie: [],
        tv_episode: [],
        anime: [],
        jav_code: ['StashDB'],
      },
    }
    const oshashOutcome = await scraper.scrapeOne({
      input: {
        identity: identifyMedia({ filename: 'SSIS-777.mkv' }),
        fileName: 'SSIS-777.mkv',
        sizeBytes: videoBytes.byteLength,
        computeOshash: sig => localCaps.oshash!.computeOshash(
          {
            uid: createFileUid(createSourceId('local', 'p2'), 'v1'),
            sourceId: createSourceId('local', 'p2'),
            nativeId: 'v1',
            parentNativeId: null,
            name: 'SSIS-777.mkv',
            path: 'SSIS-777.mkv',
            kind: 'video',
            sizeBytes: videoBytes.byteLength,
            modifiedAtMs: Date.now(),
            scanEpoch: 1,
          },
          sig,
        ),
      },
      policy: oshashPolicy,
      priority: 0,
      signal: new AbortController().signal,
    })
    expect(oshashOutcome.status).toBe('matched')
    expect(observedOshashQuery).toBe(expectedHash)
  })

  it('path 3 (full dual-SQLite media library): covers LocalFS inode moves, WebDAV strong/weak ETag moves, 206 OSHASH isolation, sidecar NFO, resetDerivedState, restart recovery, and LeaderGuard', async () => {
    const workDir = await createTempDir('115master-path3-')
    const localRoot = join(workDir, 'local-media')
    const indexDbPath = join(workDir, 'file-index.sqlite')
    const libraryDbPath = join(workDir, 'media-library.sqlite')
    const indexLockPath = join(workDir, 'file-index.lock')
    const libraryLockPath = join(workDir, 'media-library.lock')

    await mkdir(join(localRoot, 'Inbox'), { recursive: true })
    await mkdir(join(localRoot, 'Archive'), { recursive: true })
    await mkdir(join(localRoot, 'SidecarDir'), { recursive: true })

    await writeFile(join(localRoot, 'Inbox', 'Blade.Runner.2049.2017.mkv'), makeBinaryPayload(16_384, 3))
    await writeFile(join(localRoot, 'SidecarDir', 'Unlocked.Movie.2023.mkv'), makeBinaryPayload(16_384, 4))
    await writeFile(join(localRoot, 'SidecarDir', 'Locked.Movie.2023.mkv'), makeBinaryPayload(16_384, 5))

    const dav = await startMockWebDavServer('/dav')
    cleanupCallbacks.push(() => dav.close())
    const davStrongBytes = makeBinaryPayload(200 * 1024, 71)
    const davWeakBytes = makeBinaryPayload(180 * 1024, 72)
    const expectedDavStrongHash = await computeExpectedOshash(davStrongBytes)

    dav.files.set('/Library/Strong.SSIS-888.mkv', {
      content: davStrongBytes,
      etag: '"etag-strong-888"',
      modifiedAt: new Date('2025-03-01T00:00:00Z'),
    })
    dav.files.set('/Library/Weak.Movie.2022.mkv', {
      content: davWeakBytes,
      etag: 'W/"etag-weak-2022"',
      modifiedAt: new Date('2025-03-01T00:00:00Z'),
    })

    const localSourceId = createSourceId('local', 'disk1')
    const davSourceId = createSourceId('webdav', 'nas1')

    const parseHtml = createNodeHtmlParser()
    const parseXml = createNodeXmlParser()

    const mockTransport = async (url: string, init?: RequestInit): Promise<Response> => {
      if (url.includes('stashdb.org/graphql')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          query?: string
          variables?: { fingerprints?: Array<Array<{ hash?: string }>> }
        }
        if (body.query?.includes('findScenesBySceneFingerprints')) {
          const hash = body.variables?.fingerprints?.[0]?.[0]?.hash
          return new Response(JSON.stringify({
            data: {
              findScenesBySceneFingerprints: [
                hash
                  ? [{
                      id: '66666666-7777-8888-9999-000000000001',
                      deleted: false,
                      title: 'WebDAV 206 OSHASH Matched',
                      release_date: '2025-03-01',
                      code: 'SSIS-888',
                      images: [],
                      performers: [],
                      tags: [],
                      urls: [],
                      fingerprints: [{ hash, algorithm: 'OSHASH' }],
                    }]
                  : [],
              ],
            },
          }), { status: 200, headers: { 'Content-Type': 'application/json' } })
        }
        return new Response(JSON.stringify({
          data: {
            queryScenes: { scenes: [] },
            byTitle: { scenes: [] },
          },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.includes('api.bgm.tv')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { keyword?: string }
        const keyword = body.keyword ?? 'Unknown'
        return new Response(JSON.stringify({
          data: [{
            id: Math.abs(keyword.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 7)) % 900_000 + 1000,
            type: 2,
            name: keyword,
            name_cn: `Online:${keyword}`,
            date: '2023-01-01',
          }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response('Not Found', { status: 404 })
    }

    const policy: ScrapePolicy = {
      version: 1,
      nfoEnabled: true,
      enabledSources: ['Bangumi', 'StashDB'],
      categoryOrders: {
        movie: ['Bangumi'],
        tv_episode: ['Bangumi'],
        anime: ['Bangumi'],
        jav_code: ['StashDB'],
      },
    }

    /** Open DB #1 and DB #2 (separate physical SQLite files) */
    let indexDb = new DatabaseSync(indexDbPath)
    let libraryDb = new DatabaseSync(libraryDbPath)
    cleanupCallbacks.push(() => {
      try {
        indexDb.close()
      }
      catch {}
      try {
        libraryDb.close()
      }
      catch {}
    })

    let indexStore = createSqliteFileIndexStore(indexDb)
    let libraryStore = createSqliteMediaLibraryStore(libraryDb)

    const localRawSource = createLocalFsFileSource({ sourceId: localSourceId, rootDir: localRoot })
    const davRawSource = createWebDavFileSource({ sourceId: davSourceId, baseUrl: dav.baseUrl })
    let localListCalls = 0
    let davListCalls = 0
    const localSource = {
      ...localRawSource,
      listEntries: async (req: Parameters<typeof localRawSource.listEntries>[0]) => {
        localListCalls += 1
        return localRawSource.listEntries(req)
      },
    }
    const davSource = {
      ...davRawSource,
      listEntries: async (req: Parameters<typeof davRawSource.listEntries>[0]) => {
        davListCalls += 1
        return davRawSource.listEntries(req)
      },
    }

    const indexLeaderGuard = createFileLockLeaderGuard({ lockPath: indexLockPath, retryIntervalMs: 5 })
    const libraryLeaderGuard = createFileLockLeaderGuard({ lockPath: libraryLockPath, retryIntervalMs: 5 })

    const localIndex = createFileIndexEngine({
      source: localSource,
      store: indexStore,
      leaderGuard: indexLeaderGuard,
    })
    const davIndex = createFileIndexEngine({
      source: davSource,
      store: indexStore,
      leaderGuard: indexLeaderGuard,
    })

    const scraper = createScraperEngine({
      config: {
        getSnapshot: () => createStaticConfig({
          stashDB: { endpoint: 'https://stashdb.org/graphql', apiKey: 'fake-key' },
        }),
      },
      transports: {
        anonymous: mockTransport,
        credential: mockTransport,
        bounded: mockTransport,
      },
      parseHtml,
      parseXml,
    })

    const capabilitiesMap = new Map<SourceId, FileCapabilitiesPort>([
      [localSourceId, createLocalFsCapabilities({ rootDir: localRoot })],
      [davSourceId, createWebDavCapabilities({ baseUrl: dav.baseUrl })],
    ])

    let library = createMediaLibraryEngine({
      indexReader: indexStore,
      store: libraryStore,
      scraper,
      capabilitiesFor: id => capabilitiesMap.get(id),
      leaderGuard: libraryLeaderGuard,
      initialPolicy: policy,
      backgroundTickDelayMs: 5,
      autoSyncOnChanges: false,
    })
    cleanupCallbacks.push(() => {
      library.dispose()
      localIndex.dispose()
      davIndex.dispose()
      scraper.dispose()
    })

    await library.init()
    await library.enable()
    await vi.waitFor(() => {
      expect(library.getSnapshot().isLeader).toBe(true)
    })

    // Initial full sync for both LocalFS and WebDAV
    await localIndex.syncFull({ id: 'local-root', sourceId: localSourceId, rootNativeId: '.' })
    await davIndex.syncFull({ id: 'dav-root', sourceId: davSourceId, rootNativeId: '/' })
    await library.syncFromIndex(localSourceId)
    await library.syncFromIndex(davSourceId)

    const localEntries = await indexStore.listEntriesBySource(localSourceId)
    const bladeEntry = localEntries.find(e => e.name === 'Blade.Runner.2049.2017.mkv')!
    const unlockedEntry = localEntries.find(e => e.name === 'Unlocked.Movie.2023.mkv')!
    const lockedEntry = localEntries.find(e => e.name === 'Locked.Movie.2023.mkv')!

    const davEntries = await indexStore.listEntriesBySource(davSourceId)
    const davStrongEntry = davEntries.find(e => e.name === 'Strong.SSIS-888.mkv')!
    const davWeakEntry = davEntries.find(e => e.name === 'Weak.Movie.2022.mkv')!

    /** 1) WebDAV HTTP 206 Range OSHASH cached ONLY in media-library.sqlite, NEVER written back to file-index.sqlite */
    const davScrape = await library.requestForeground(davStrongEntry.uid, 0)
    expect(davScrape.hit).toBe('scraped')
    expect(davScrape.record?.title).toBe('WebDAV 206 OSHASH Matched')
    expect(davScrape.binding?.derived?.oshash?.value).toBe(expectedDavStrongHash)

    const rawIndexRow = indexDb.prepare(
      'SELECT content_hash_algo, content_hash_value, ext_json FROM entries WHERE uid = ?',
    ).get(davStrongEntry.uid) as { content_hash_algo: string | null, content_hash_value: string | null, ext_json: string | null }
    expect(rawIndexRow.content_hash_algo).toBe('etag')
    expect(rawIndexRow.content_hash_value).toBe('"etag-strong-888"')
    expect(rawIndexRow.ext_json).toBeNull()

    /** 2) Pin ManualOverrides on LocalFS file, Locked sidecar file, WebDAV strong-ETag file, and WebDAV weak-ETag file */
    const bladePinnedKey = createMediaKey('tmdb:movie:335984')
    const lockedPinnedKey = createMediaKey('tmdb:movie:999001')
    const davStrongPinnedKey = createMediaKey('stashdb:scene:strong-888')
    const davWeakPinnedKey = createMediaKey('tmdb:movie:888002')

    const makePinnedRecord = (key: ReturnType<typeof createMediaKey>, title: string) => ({
      mediaKey: key,
      mediaType: 'movie' as const,
      title,
      aliases: [],
      ids: {},
      genres: [],
      tags: [],
      countries: [],
      languages: [],
      ratings: [],
      directors: [],
      actors: [],
      actorNames: [],
      stills: [],
      sources: ['Manual'],
      schemaVersion: 2,
      scrapedAtMs: Date.now(),
      updatedAtMs: Date.now(),
    })

    await library.setManualOverride(bladeEntry.uid, {
      mode: 'pinned_media',
      mediaKey: bladePinnedKey,
      lockedAtMs: 1_700_000_000_000,
    }, { record: makePinnedRecord(bladePinnedKey, '银翼杀手2049') })

    await library.setManualOverride(lockedEntry.uid, {
      mode: 'pinned_media',
      mediaKey: lockedPinnedKey,
      lockedAtMs: 1_700_000_000_001,
    }, { record: makePinnedRecord(lockedPinnedKey, '手工锁定影片') })

    await library.setManualOverride(davStrongEntry.uid, {
      mode: 'pinned_media',
      mediaKey: davStrongPinnedKey,
      lockedAtMs: 1_700_000_000_002,
    }, { record: makePinnedRecord(davStrongPinnedKey, '强ETag锁定影片') })

    await library.setManualOverride(davWeakEntry.uid, {
      mode: 'pinned_media',
      mediaKey: davWeakPinnedKey,
      lockedAtMs: 1_700_000_000_003,
    }, { record: makePinnedRecord(davWeakPinnedKey, '弱ETag锁定影片') })

    // 3) LocalFS same-disk inode move + rename preserves fileUid and ManualOverride
    await rename(
      join(localRoot, 'Inbox', 'Blade.Runner.2049.2017.mkv'),
      join(localRoot, 'Archive', 'BR2049.DirectorCut.2017.mkv'),
    )
    const localMoveSummary = await localIndex.syncFull({ id: 'local-root', sourceId: localSourceId, rootNativeId: '.' })
    expect(localMoveSummary.moved).toBe(1)
    expect(localMoveSummary.deleted).toBe(0)
    await library.syncFromIndex(localSourceId)

    const bladeAfterMove = await library.getLocalRecordForFile(bladeEntry.uid)
    expect(bladeAfterMove.binding?.fileSnapshot.path).toBe('Archive/BR2049.DirectorCut.2017.mkv')
    expect(bladeAfterMove.binding?.mediaKey).toBe(bladePinnedKey)
    expect((await library.getManualOverride(bladeEntry.uid))?.mode).toBe('pinned_media')

    /** 4) WebDAV strong ETag move atomically migrates ManualOverride; weak ETag move does NOT falsely migrate */
    const strongPayload = dav.files.get('/Library/Strong.SSIS-888.mkv')!
    dav.files.delete('/Library/Strong.SSIS-888.mkv')
    dav.files.set('/Moved/Strong.SSIS-888.mkv', strongPayload)

    const weakPayload = dav.files.get('/Library/Weak.Movie.2022.mkv')!
    dav.files.delete('/Library/Weak.Movie.2022.mkv')
    dav.files.set('/Moved/Weak.Movie.2022.mkv', weakPayload)

    const davMoveSummary = await davIndex.syncFull({ id: 'dav-root', sourceId: davSourceId, rootNativeId: '/' })
    expect(davMoveSummary.moved).toBe(1) // Only strong ETag coalesced into move!
    expect(davMoveSummary.deleted).toBe(1) // Weak ETag treated conservatively as delete + add
    expect(davMoveSummary.added).toBe(2) // New /Moved directory + weak ETag video added
    await library.syncFromIndex(davSourceId)

    const movedStrongUid: FileUid = createFileUid(davSourceId, '/Moved/Strong.SSIS-888.mkv')
    const movedWeakUid: FileUid = createFileUid(davSourceId, '/Moved/Weak.Movie.2022.mkv')

    const strongOverrideAfter = await library.getManualOverride(movedStrongUid)
    expect(strongOverrideAfter?.mode).toBe('pinned_media')
    if (strongOverrideAfter?.mode === 'pinned_media')
      expect(strongOverrideAfter.mediaKey).toBe(davStrongPinnedKey)
    expect(await library.getManualOverride(davStrongEntry.uid)).toBeUndefined()

    // Weak ETag new path must NOT inherit old ManualOverride!
    expect(await library.getManualOverride(movedWeakUid)).toBeUndefined()
    expect((await library.getManualOverride(davWeakEntry.uid))?.mode).toBe('pinned_media')

    // 5) Sidecar .nfo added/modified triggers unlocked video re-scrape and skips locked video
    await library.pauseBackground()
    const beforeNfo = await library.requestForeground(unlockedEntry.uid, 0)
    expect(['local', 'scraped']).toContain(beforeNfo.hit)
    expect(beforeNfo.record?.title).toContain('Online:')

    await writeFile(
      join(localRoot, 'SidecarDir', 'Unlocked.Movie.2023.nfo'),
      '<?xml version="1.0" encoding="UTF-8"?><movie><title>侧车NFO片名V1</title><year>2023</year></movie>',
    )
    await writeFile(
      join(localRoot, 'SidecarDir', 'Locked.Movie.2023.nfo'),
      '<?xml version="1.0" encoding="UTF-8"?><movie><title>不应覆盖锁定影片</title><year>2023</year></movie>',
    )
    await localIndex.syncFull({ id: 'local-root', sourceId: localSourceId, rootNativeId: '.' })
    const sidecarSync1 = await library.syncFromIndex(localSourceId)
    expect(sidecarSync1.sidecarRequeued).toBe(1) // Only unlocked video re-queued, locked skipped!

    await library.resumeBackground()
    await vi.waitFor(async () => {
      const unlockedRec = await library.getLocalRecordForFile(unlockedEntry.uid)
      expect(unlockedRec.record?.title).toBe('侧车NFO片名V1')
      expect(unlockedRec.binding?.matchedSource).toBe('NFO')
    })

    // Modify the .nfo file and confirm re-scrape picks up V2 while locked stays untouched
    await writeFile(
      join(localRoot, 'SidecarDir', 'Unlocked.Movie.2023.nfo'),
      '<?xml version="1.0" encoding="UTF-8"?><movie><title>侧车NFO片名V2-更新版</title><year>2023</year></movie>',
    )
    await localIndex.syncFull({ id: 'local-root', sourceId: localSourceId, rootNativeId: '.' })
    const sidecarSync2 = await library.syncFromIndex(localSourceId)
    expect(sidecarSync2.sidecarRequeued).toBe(1)

    await vi.waitFor(async () => {
      const unlockedRec = await library.getLocalRecordForFile(unlockedEntry.uid)
      expect(unlockedRec.record?.title).toBe('侧车NFO片名V2-更新版')
    })
    const lockedRec = await library.getLocalRecordForFile(lockedEntry.uid)
    expect(lockedRec.binding?.mediaKey).toBe(lockedPinnedKey)
    expect(lockedRec.record?.title).toBe('手工锁定影片')

    // 6) resetDerivedState({ keepManualOverrides: true }) rebuilds with ZERO source re-scans
    await library.pauseBackground()
    const localCallsBeforeReset = localListCalls
    const davCallsBeforeReset = davListCalls
    await library.resetDerivedState({
      keepManualOverrides: true,
      resyncSources: [localSourceId, davSourceId],
    })
    expect(localListCalls).toBe(localCallsBeforeReset)
    expect(davListCalls).toBe(davCallsBeforeReset)

    expect((await library.getManualOverride(bladeEntry.uid))?.mode).toBe('pinned_media')
    expect((await library.getLocalRecordForFile(bladeEntry.uid)).record?.title).toBe('银翼杀手2049')
    expect((await library.getManualOverride(movedStrongUid))?.mode).toBe('pinned_media')
    expect((await library.getLocalRecordForFile(movedStrongUid)).record?.title).toBe('强ETag锁定影片')

    /** Record cursor + incarnation before closing DBs for restart verification */
    const expectedIncarnation = await indexStore.getStoreIncarnation()
    const localCursorBeforeRestart = await libraryStore.getCursor(localSourceId)
    const davCursorBeforeRestart = await libraryStore.getCursor(davSourceId)
    expect(localCursorBeforeRestart?.storeIncarnation).toBe(expectedIncarnation)
    expect(davCursorBeforeRestart?.storeIncarnation).toBe(expectedIncarnation)

    // 7) Close & re-open both SQLite files to verify cross-restart persistence
    library.dispose()
    localIndex.dispose()
    davIndex.dispose()
    indexDb.close()
    libraryDb.close()

    indexDb = new DatabaseSync(indexDbPath)
    libraryDb = new DatabaseSync(libraryDbPath)
    indexStore = createSqliteFileIndexStore(indexDb)
    libraryStore = createSqliteMediaLibraryStore(libraryDb)

    library = createMediaLibraryEngine({
      indexReader: indexStore,
      store: libraryStore,
      scraper,
      capabilitiesFor: id => capabilitiesMap.get(id),
      initialPolicy: policy,
      autoSyncOnChanges: false,
    })
    await library.init()

    expect(await indexStore.getStoreIncarnation()).toBe(expectedIncarnation)
    expect(await libraryStore.getCursor(localSourceId)).toEqual(localCursorBeforeRestart)
    expect(await libraryStore.getCursor(davSourceId)).toEqual(davCursorBeforeRestart)
    expect((await library.getManualOverride(bladeEntry.uid))?.mode).toBe('pinned_media')
    expect((await library.getManualOverride(movedStrongUid))?.mode).toBe('pinned_media')
    expect((await library.getLocalRecordForFile(bladeEntry.uid)).record?.title).toBe('银翼杀手2049')
    expect((await library.getLocalRecordForFile(movedStrongUid)).record?.title).toBe('强ETag锁定影片')

    /** Incremental sync after restart should NOT trigger reconcile */
    const postRestartSync = await library.syncFromIndex(localSourceId)
    expect(postRestartSync.mode).toBe('incremental')
    expect(postRestartSync.storeIncarnation).toBe(expectedIncarnation)
  })
})
