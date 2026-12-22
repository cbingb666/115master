import type {
  EntryKind,
  FileSourceListPage,
  FileSourceListRequest,
  FileSourcePort,
  IndexedEntry,
  SourceEntryInput,
  SourceId,
} from '@115master/file-index'
import type { FileCapabilitiesPort } from '@115master/media-library'
import type { XmlDocumentParser } from '@115master/movie-source'
import { Buffer } from 'node:buffer'
import { classifyEntryKind } from '@115master/file-index'
import { computeHttpRangeOshash } from '@115master/movie-code'
import { createNodeXmlParser } from '../parsers.ts'

const PROPFIND_BODY = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:resourcetype/>
    <d:getcontentlength/>
    <d:getlastmodified/>
    <d:getetag/>
    <d:displayname/>
  </d:prop>
</d:propfind>`

const HTTP_STATUS_OK_RE = /\s200(?:\s|$)/
const DEFAULT_MAX_REDIRECTS = 5
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const SAFE_CROSS_ORIGIN_PROTOCOL_HEADERS = new Set(['range', 'depth', 'content-type', 'accept'])

export interface WebDavCommonOptions {
  baseUrl: string
  /** 相对于 `baseUrl` 的根路径，默认 `'/'`。 */
  rootPath?: string
  fetch?: typeof globalThis.fetch
  headers?: HeadersInit
  username?: string
  password?: string
  /** 最大允许的 HTTP 重定向跳数，默认 `5`。 */
  maxRedirects?: number
}

export interface WebDavFileSourceOptions extends WebDavCommonOptions {
  sourceId: SourceId
  /** 可选 XML 解析器，默认使用 `createNodeXmlParser()`。 */
  parseXml?: XmlDocumentParser
}

export type WebDavCapabilitiesOptions = WebDavCommonOptions

interface ParsedDavEndpoint {
  origin: string
  mountPrefix: string
}

interface ParsedDavResponseItem {
  canonicalPath: string
  name: string
  isDirectory: boolean
  sizeBytes: number
  modifiedAtMs: number
  etag?: string
}

function normalizePosixSegments(rawPath: string): string[] {
  const replaced = rawPath.replaceAll('\\', '/').trim()
  if (!replaced || replaced === '.' || replaced === '/')
    return []
  const segments: string[] = []
  for (const part of replaced.split('/')) {
    if (!part || part === '.')
      continue
    if (part === '..')
      throw new Error(`WebDAV path "${rawPath}" must not contain parent traversal segments.`)
    segments.push(part)
  }
  return segments
}

function toCanonicalPosixPath(segments: readonly string[]): string {
  return segments.length === 0 ? '/' : `/${segments.join('/')}`
}

function parseDavEndpoint(baseUrl: string, rootPath?: string): ParsedDavEndpoint {
  const url = new URL(baseUrl)
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new Error(`Unsupported WebDAV protocol "${url.protocol}".`)
  const baseSegments = normalizePosixSegments(decodePathSegments(url.pathname))
  const rootSegments = normalizePosixSegments(rootPath ?? '/')
  const mountSegments = [...baseSegments, ...rootSegments]
  return {
    origin: url.origin,
    mountPrefix: toCanonicalPosixPath(mountSegments),
  }
}

function decodePathSegments(pathname: string): string {
  return pathname
    .split('/')
    .map((segment) => {
      try {
        return decodeURIComponent(segment)
      }
      catch {
        return segment
      }
    })
    .join('/')
}

function buildRequestUrl(endpoint: ParsedDavEndpoint, relativeCanonicalPath: string, trailingSlash = false): string {
  const mountSegments = normalizePosixSegments(endpoint.mountPrefix)
  const relSegments = normalizePosixSegments(relativeCanonicalPath)
  const allSegments = [...mountSegments, ...relSegments]
  const encodedPath = allSegments.length === 0
    ? '/'
    : `/${allSegments.map(segment => encodeURIComponent(segment)).join('/')}`
  const finalPath = trailingSlash && !encodedPath.endsWith('/') ? `${encodedPath}/` : encodedPath
  return `${endpoint.origin}${finalPath}`
}

function createHopHeaders(
  options: WebDavCommonOptions,
  protocolHeaders: Readonly<Record<string, string>> | undefined,
  includeTrustedHeaders: boolean,
): Headers {
  if (!includeTrustedHeaders) {
    const safeHeaders = new Headers()
    if (protocolHeaders) {
      for (const [key, value] of Object.entries(protocolHeaders)) {
        if (SAFE_CROSS_ORIGIN_PROTOCOL_HEADERS.has(key.toLowerCase()))
          safeHeaders.set(key, value)
      }
    }
    return safeHeaders
  }

  const headers = new Headers(options.headers)
  if ((options.username !== undefined || options.password !== undefined) && !headers.has('authorization')) {
    const token = Buffer.from(`${options.username ?? ''}:${options.password ?? ''}`, 'utf8').toString('base64')
    headers.set('authorization', `Basic ${token}`)
  }
  if (protocolHeaders) {
    for (const [key, value] of Object.entries(protocolHeaders))
      headers.set(key, value)
  }
  return headers
}

interface SafeRedirectFetchRequest {
  url: string
  method: string
  protocolHeaders?: Readonly<Record<string, string>>
  body?: string
  signal: AbortSignal
}

/**
 * 显式可控的 WebDAV 重定向请求助手（`redirect: 'manual'`）：
 * - 同源跳转保留认证头与用户自定义头
 * - 一旦发生跨源跳转，永久标记已离开初始授信源，后续所有跳（含跳回初始源）均严格剥离认证头、Cookie 与全部用户自定义头
 * - 拒绝非 `http:`/`https:` 协议跳转、重定向环路与超过 `maxRedirects` 的跳转
 */
async function fetchWithSafeRedirects(
  fetchImpl: typeof globalThis.fetch,
  options: WebDavCommonOptions,
  request: SafeRedirectFetchRequest,
): Promise<Response> {
  const maxRedirects = options.maxRedirects === undefined
    ? DEFAULT_MAX_REDIRECTS
    : Math.max(0, Math.floor(options.maxRedirects))

  let currentUrl = new URL(request.url)
  let currentMethod = request.method
  let currentBody = request.body
  let currentProtocolHeaders: Record<string, string> | undefined = request.protocolHeaders
    ? { ...request.protocolHeaders }
    : undefined
  let leftTrustedOrigin = false
  let redirects = 0
  const visited = new Set<string>([`${currentMethod} ${currentUrl.href}`])

  while (true) {
    request.signal.throwIfAborted()

    const response = await fetchImpl(currentUrl.href, {
      method: currentMethod,
      headers: createHopHeaders(options, currentProtocolHeaders, !leftTrustedOrigin),
      ...(currentBody !== undefined ? { body: currentBody } : {}),
      redirect: 'manual',
      signal: request.signal,
    })

    if (!REDIRECT_STATUSES.has(response.status))
      return response

    const location = response.headers.get('location')?.trim()
    if (!location)
      return response

    await response.body?.cancel().catch(() => {})

    if (redirects >= maxRedirects)
      throw new Error(`WebDAV redirect limit exceeded (max ${maxRedirects}).`)

    let nextUrl: URL
    try {
      nextUrl = new URL(location, currentUrl)
    }
    catch {
      throw new Error('WebDAV redirect failed: invalid Location header.')
    }

    if (nextUrl.protocol !== 'http:' && nextUrl.protocol !== 'https:')
      throw new Error(`WebDAV redirect blocked: unsupported protocol "${nextUrl.protocol}".`)

    if (nextUrl.origin !== currentUrl.origin)
      leftTrustedOrigin = true

    if (response.status === 303 && currentMethod !== 'GET' && currentMethod !== 'HEAD') {
      currentMethod = 'GET'
      currentBody = undefined
      if (currentProtocolHeaders) {
        const nextHeaders: Record<string, string> = {}
        for (const [key, value] of Object.entries(currentProtocolHeaders)) {
          const lower = key.toLowerCase()
          if (lower !== 'content-type' && lower !== 'depth')
            nextHeaders[key] = value
        }
        currentProtocolHeaders = nextHeaders
      }
    }

    const visitKey = `${currentMethod} ${nextUrl.href}`
    if (visited.has(visitKey))
      throw new Error('WebDAV redirect loop detected.')
    visited.add(visitKey)

    currentUrl = nextUrl
    redirects += 1
  }
}

function localTagName(element: Element): string {
  const raw = element.localName || element.tagName
  const colonIdx = raw.indexOf(':')
  return (colonIdx >= 0 ? raw.slice(colonIdx + 1) : raw).toLowerCase()
}

function directChildrenByLocalName(parent: Element | undefined, name: string): Element[] {
  if (!parent)
    return []
  return Array.from(parent.children).filter(child => localTagName(child) === name)
}

function firstDirectChild(parent: Element | undefined, name: string): Element | undefined {
  return directChildrenByLocalName(parent, name)[0]
}

function stripMountPrefix(decodedPathname: string, mountPrefix: string): string | null {
  const fullSegments = normalizePosixSegments(decodedPathname)
  const mountSegments = normalizePosixSegments(mountPrefix)
  if (fullSegments.length < mountSegments.length)
    return null
  for (let i = 0; i < mountSegments.length; i += 1) {
    if (fullSegments[i] !== mountSegments[i])
      return null
  }
  return toCanonicalPosixPath(fullSegments.slice(mountSegments.length))
}

function selectPreferredProp(responseEl: Element): Element | undefined {
  const propstats = directChildrenByLocalName(responseEl, 'propstat')
  if (propstats.length === 0)
    return undefined
  for (const propstat of propstats) {
    const statusText = firstDirectChild(propstat, 'status')?.textContent.trim() ?? ''
    if (!statusText || HTTP_STATUS_OK_RE.test(statusText)) {
      const prop = firstDirectChild(propstat, 'prop')
      if (prop)
        return prop
    }
  }
  return firstDirectChild(propstats[0], 'prop')
}

function parsePropfindDocument(
  xml: string,
  parseXml: XmlDocumentParser,
  endpoint: ParsedDavEndpoint,
  requestedCanonicalPath: string,
): ParsedDavResponseItem[] {
  const doc = parseXml(xml)
  if (doc.querySelector('parsererror') || !doc.documentElement)
    throw new Error('Invalid WebDAV PROPFIND XML response.')

  const root = doc.documentElement
  const responses = localTagName(root) === 'multistatus'
    ? directChildrenByLocalName(root, 'response')
    : []

  const items: ParsedDavResponseItem[] = []
  for (const responseEl of responses) {
    const rawHref = firstDirectChild(responseEl, 'href')?.textContent.trim()
    if (!rawHref)
      continue

    let parsedHrefUrl: URL
    try {
      parsedHrefUrl = new URL(rawHref, `${endpoint.origin}/`)
    }
    catch {
      continue
    }

    const decodedPathname = decodePathSegments(parsedHrefUrl.pathname)
    const canonicalPath = stripMountPrefix(decodedPathname, endpoint.mountPrefix)
    if (canonicalPath === null || canonicalPath === requestedCanonicalPath)
      continue

    const prop = selectPreferredProp(responseEl)
    const resourceTypeEl = firstDirectChild(prop, 'resourcetype')
    const hasCollection = Boolean(firstDirectChild(resourceTypeEl, 'collection'))
    const isDirectory = resourceTypeEl ? hasCollection : parsedHrefUrl.pathname.endsWith('/')

    const segments = normalizePosixSegments(canonicalPath)
    if (segments.length === 0)
      continue
    const name = segments[segments.length - 1]!

    const lengthRaw = firstDirectChild(prop, 'getcontentlength')?.textContent.trim()
    const parsedLength = lengthRaw ? Number(lengthRaw) : 0
    const sizeBytes = !isDirectory && Number.isFinite(parsedLength) && parsedLength >= 0
      ? Math.trunc(parsedLength)
      : 0

    const lastModRaw = firstDirectChild(prop, 'getlastmodified')?.textContent.trim()
    const parsedMod = lastModRaw ? Date.parse(lastModRaw) : Number.NaN
    const modifiedAtMs = Number.isFinite(parsedMod) ? parsedMod : 0

    /** 保留原始强/弱 ETag 语义（如 W/"..."），供 FileIndexEngine 决定是否安全迁移移动项。 */
    const etagRaw = firstDirectChild(prop, 'getetag')?.textContent.trim()
    const etag = etagRaw || undefined

    items.push({
      canonicalPath,
      name,
      isDirectory,
      sizeBytes,
      modifiedAtMs,
      ...(etag ? { etag } : {}),
    })
  }

  return items
}

function getParentCanonicalPath(canonicalPath: string): string {
  const segments = normalizePosixSegments(canonicalPath)
  if (segments.length <= 1)
    return '/'
  return toCanonicalPosixPath(segments.slice(0, -1))
}

function parsePaginationOffset(cursor: string | undefined): number {
  if (!cursor)
    return 0
  const parsed = Number.parseInt(cursor, 10)
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : 0
}

async function readResponseBytesBounded(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<Uint8Array> {
  const limit = Math.max(0, Math.floor(maxBytes))
  if (limit === 0) {
    await response.body?.cancel().catch(() => {})
    return new Uint8Array(0)
  }

  if (!response.body) {
    const full = new Uint8Array(await response.arrayBuffer())
    return full.byteLength > limit ? full.slice(0, limit) : full
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (total < limit) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      if (done)
        break
      if (!value || value.byteLength === 0)
        continue
      const remaining = limit - total
      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining))
        total += remaining
        break
      }
      chunks.push(value)
      total += value.byteLength
    }
  }
  finally {
    await reader.cancel().catch(() => {})
  }

  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

/**
 * 创建面向标准 WebDAV 服务的 `FileSourcePort`。
 * - 通过 `PROPFIND`（`Depth: 1`）逐层递归列举，支持 `D:` / `d:` / 默认 `DAV:` 命名空间
 * - 完整保留强/弱 ETag 原始字符串写入 `contentHash: { algo: 'etag', value }`
 */
export function createWebDavFileSource(options: WebDavFileSourceOptions): FileSourcePort {
  const { sourceId } = options
  const endpoint = parseDavEndpoint(options.baseUrl, options.rootPath)
  const fetchImpl = options.fetch ?? globalThis.fetch
  const parseXml = options.parseXml ?? createNodeXmlParser()
  const knownDirectories = new Set<string>(['/'])

  async function listEntries(req: FileSourceListRequest): Promise<FileSourceListPage> {
    req.signal.throwIfAborted()
    const startPath = toCanonicalPosixPath(normalizePosixSegments(req.rootNativeId))
    const kindSet: Set<EntryKind> | undefined = req.kinds?.length ? new Set(req.kinds) : undefined
    const visitedDirs = new Set<string>([startPath])
    const queue: string[] = [startPath]
    const allItems: SourceEntryInput[] = []

    while (queue.length > 0) {
      req.signal.throwIfAborted()
      const currentDir = queue.shift()!
      knownDirectories.add(currentDir)

      const url = buildRequestUrl(endpoint, currentDir, true)
      const response = await fetchWithSafeRedirects(fetchImpl, options, {
        url,
        method: 'PROPFIND',
        protocolHeaders: {
          'Depth': '1',
          'Content-Type': 'application/xml; charset=utf-8',
        },
        body: PROPFIND_BODY,
        signal: req.signal,
      })

      if (response.status !== 207 && response.status !== 200) {
        await response.body?.cancel().catch(() => {})
        throw new Error(`WebDAV PROPFIND failed for "${currentDir}" (HTTP ${response.status}).`)
      }

      const xml = await response.text()
      const parsedItems = parsePropfindDocument(xml, parseXml, endpoint, currentDir)
      parsedItems.sort((a, b) => a.canonicalPath.localeCompare(b.canonicalPath))

      for (const item of parsedItems) {
        if (item.isDirectory) {
          knownDirectories.add(item.canonicalPath)
          if (req.recursive && !visitedDirs.has(item.canonicalPath)) {
            visitedDirs.add(item.canonicalPath)
            queue.push(item.canonicalPath)
          }
        }

        const kind = classifyEntryKind(item.name, { isDirectory: item.isDirectory })
        if (!kindSet || kindSet.has(kind)) {
          allItems.push({
            nativeId: item.canonicalPath,
            parentNativeId: getParentCanonicalPath(item.canonicalPath),
            name: item.name,
            path: item.canonicalPath,
            kind,
            sizeBytes: item.sizeBytes,
            modifiedAtMs: item.modifiedAtMs,
            ...(item.etag ? { contentHash: { algo: 'etag', value: item.etag } } : {}),
          })
        }
      }
    }

    if (req.pageSize !== undefined && req.pageSize > 0) {
      const pageSize = Math.floor(req.pageSize)
      const offset = parsePaginationOffset(req.cursor)
      const pageItems = allItems.slice(offset, offset + pageSize)
      const nextOffset = offset + pageItems.length
      return {
        items: pageItems,
        totalHint: allItems.length,
        ...(nextOffset < allItems.length ? { nextCursor: String(nextOffset) } : {}),
      }
    }

    return {
      items: allItems,
      totalHint: allItems.length,
    }
  }

  async function getAncestorNames(nativeId: string, signal: AbortSignal): Promise<readonly string[]> {
    signal.throwIfAborted()
    const rawTrailingSlash = nativeId.trim().endsWith('/')
    const canonicalPath = toCanonicalPosixPath(normalizePosixSegments(nativeId))
    const segments = normalizePosixSegments(canonicalPath)
    if (segments.length === 0)
      return []
    if (rawTrailingSlash || knownDirectories.has(canonicalPath))
      return segments.reverse()
    return segments.slice(0, -1).reverse()
  }

  return {
    sourceId,
    provider: 'webdav',
    capabilities: Object.freeze({
      incrementalDelta: false,
      recursiveListing: true,
      stableNativeId: false,
    }),
    listEntries,
    getAncestorNames,
  }
}

/**
 * 创建面向 WebDAV 服务的 `FileCapabilitiesPort`。
 * - `sidecar.readBytes` 通过 HTTP `GET` 有界流式读取侧车字节
 * - `oshash.computeOshash` 通过 `computeHttpRangeOshash` 发起首尾 64KB HTTP `206 Partial Content` 请求；
 *   当服务端不支持 Range 或返回非 206 时优雅返回 `null`
 */
export function createWebDavCapabilities(options: WebDavCapabilitiesOptions): FileCapabilitiesPort {
  const endpoint = parseDavEndpoint(options.baseUrl, options.rootPath)
  const fetchImpl = options.fetch ?? globalThis.fetch

  function resolveEntryUrl(entry: IndexedEntry): string {
    const canonicalPath = toCanonicalPosixPath(normalizePosixSegments(entry.path ?? entry.nativeId))
    return buildRequestUrl(endpoint, canonicalPath, false)
  }

  return {
    sidecar: {
      async readBytes(entry, maxBytes, signal) {
        signal.throwIfAborted()
        const url = resolveEntryUrl(entry)
        const response = await fetchWithSafeRedirects(fetchImpl, options, {
          url,
          method: 'GET',
          signal,
        })
        if (response.status === 404 || response.status === 410) {
          await response.body?.cancel().catch(() => {})
          return null
        }
        if (!response.ok) {
          await response.body?.cancel().catch(() => {})
          throw new Error(`WebDAV GET failed for "${entry.path ?? entry.nativeId}" (HTTP ${response.status}).`)
        }
        return readResponseBytesBounded(response, maxBytes, signal)
      },
    },
    oshash: {
      async computeOshash(entry, signal) {
        signal.throwIfAborted()
        if (!Number.isSafeInteger(entry.sizeBytes) || entry.sizeBytes <= 8)
          return null

        const url = resolveEntryUrl(entry)
        let rangeUnsupported = false

        try {
          return await computeHttpRangeOshash(
            entry.sizeBytes,
            async (request, activeSignal) => {
              const response = await fetchWithSafeRedirects(fetchImpl, options, {
                url,
                method: 'GET',
                protocolHeaders: { Range: request.range },
                signal: activeSignal,
              })
              const expectedContentRange = `bytes ${request.offset}-${request.end}/${entry.sizeBytes}`
              const actualContentRange = response.headers.get('content-range')?.toLowerCase()
              if (response.status !== 206 || actualContentRange !== expectedContentRange || response.body === null)
                rangeUnsupported = true
              return response
            },
            signal,
          )
        }
        catch (error) {
          if (signal.aborted)
            throw error
          if (rangeUnsupported)
            return null
          throw error
        }
      },
    },
  }
}
