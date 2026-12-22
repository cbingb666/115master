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
import { Buffer } from 'node:buffer'
import { lstat, open, readdir, realpath, stat } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { classifyEntryKind } from '@115master/file-index'
import { calculateOshash } from '@115master/movie-code'
import { hasCode } from '../fileLock.ts'

const STAT_CONCURRENCY = 64

export interface LocalFsFileSourceOptions {
  sourceId: SourceId
  rootDir: string
  /** 是否跟随指向 `rootDir` 内部的符号链接，默认 `false`。 */
  followSymlinks?: boolean
}

export interface LocalFsCapabilitiesOptions {
  rootDir: string
  /** 是否允许读取指向 `rootDir` 内部的符号链接文件，默认 `false`。 */
  followSymlinks?: boolean
}

interface CachedPathRecord {
  relPath: string
  isDirectory: boolean
}

function isWithinRealRoot(realRoot: string, candidate: string): boolean {
  if (candidate === realRoot)
    return true
  const prefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`
  return candidate.startsWith(prefix)
}

function toPosixRelativePath(realRoot: string, fullPath: string): string {
  const rel = relative(realRoot, fullPath)
  if (!rel || rel === '.')
    return ''
  return sep === '/' ? rel : rel.replaceAll(sep, '/')
}

function formatInodeNativeId(stats: { dev: bigint, ino: bigint }): string {
  return `${stats.dev.toString()}:${stats.ino.toString()}`
}

function isValidRelativeInput(raw: string): boolean {
  return !raw.includes('\0')
}

async function resolveSafePathWithinRoot(
  realRoot: string,
  relativePath: string,
  followSymlinks: boolean,
): Promise<string> {
  if (!relativePath || !isValidRelativeInput(relativePath))
    throw new Error('Invalid local filesystem relative path.')

  const candidate = resolve(realRoot, relativePath)
  if (!isWithinRealRoot(realRoot, candidate))
    throw new Error(`Path "${relativePath}" escapes root directory.`)

  const parentReal = await realpath(dirname(candidate))
  if (!isWithinRealRoot(realRoot, parentReal))
    throw new Error(`Parent directory for "${relativePath}" escapes root directory.`)

  const linkStats = await lstat(candidate)
  if (linkStats.isSymbolicLink() && !followSymlinks)
    throw new Error(`Symbolic link access denied for "${relativePath}".`)

  const resolvedReal = await realpath(candidate)
  if (!isWithinRealRoot(realRoot, resolvedReal))
    throw new Error(`Resolved path for "${relativePath}" escapes root directory.`)

  if (!followSymlinks && resolvedReal !== candidate)
    throw new Error(`Symbolic link ancestor access denied for "${relativePath}".`)

  return resolvedReal
}

async function readExactChunk(
  handle: Awaited<ReturnType<typeof open>>,
  offset: number,
  length: number,
  signal: AbortSignal,
): Promise<Uint8Array> {
  const buffer = Buffer.allocUnsafe(length)
  let totalRead = 0
  while (totalRead < length) {
    signal.throwIfAborted()
    const { bytesRead } = await handle.read(buffer, totalRead, length - totalRead, offset + totalRead)
    if (bytesRead === 0)
      break
    totalRead += bytesRead
  }
  return new Uint8Array(buffer.buffer, buffer.byteOffset, totalRead)
}

function parsePaginationOffset(cursor: string | undefined): number {
  if (!cursor)
    return 0
  const parsed = Number.parseInt(cursor, 10)
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : 0
}

/**
 * 创建面向本地文件系统的 `FileSourcePort`。
 * - 使用 `${dev}:${ino}` 作为稳定 `nativeId`，支持同盘改名与跨目录移动保持身份不变
 * - 提供相对 POSIX `path`、文件分类与 `getAncestorNames`
 * - 默认跳过符号链接；启用 `followSymlinks` 时严格限制在 `rootDir` 内并防范符号链接环路
 */
export function createLocalFsFileSource(options: LocalFsFileSourceOptions): FileSourcePort {
  const { sourceId } = options
  const configuredRoot = resolve(options.rootDir)
  const followSymlinks = options.followSymlinks ?? false
  const nativeIdCache = new Map<string, CachedPathRecord>()

  async function resolveStartDirectory(
    realRoot: string,
    rootNativeId: string,
    rootInodeId: string,
  ): Promise<{ dirPath: string, dirNativeId: string }> {
    const trimmed = rootNativeId.trim()
    if (!trimmed || trimmed === '.' || trimmed === '/' || trimmed === rootInodeId)
      return { dirPath: realRoot, dirNativeId: rootInodeId }

    const cached = nativeIdCache.get(trimmed)
    if (cached) {
      const resolved = cached.relPath
        ? await resolveSafePathWithinRoot(realRoot, cached.relPath, followSymlinks)
        : realRoot
      const dirStats = await stat(resolved, { bigint: true })
      if (!dirStats.isDirectory())
        throw new Error(`LocalFS root "${rootNativeId}" is not a directory.`)
      return { dirPath: resolved, dirNativeId: formatInodeNativeId(dirStats) }
    }

    const normalizedRel = trimmed.replaceAll('\\', '/').replace(/^\/+/, '')
    const resolved = await resolveSafePathWithinRoot(realRoot, normalizedRel, followSymlinks)
    const dirStats = await stat(resolved, { bigint: true })
    if (!dirStats.isDirectory())
      throw new Error(`LocalFS root "${rootNativeId}" is not a directory.`)
    return { dirPath: resolved, dirNativeId: formatInodeNativeId(dirStats) }
  }

  async function scanAll(req: FileSourceListRequest): Promise<SourceEntryInput[]> {
    req.signal.throwIfAborted()
    const realRoot = await realpath(configuredRoot)
    const rootStats = await stat(realRoot, { bigint: true })
    if (!rootStats.isDirectory())
      throw new Error(`LocalFS rootDir "${options.rootDir}" is not a directory.`)

    const rootInodeId = formatInodeNativeId(rootStats)
    nativeIdCache.set(rootInodeId, { relPath: '', isDirectory: true })

    const start = await resolveStartDirectory(realRoot, req.rootNativeId, rootInodeId)
    const kindSet: Set<EntryKind> | undefined = req.kinds?.length ? new Set(req.kinds) : undefined
    const visitedDirs = new Set<string>([start.dirNativeId])
    const queue: Array<{ dirPath: string, dirNativeId: string }> = [start]
    const items: SourceEntryInput[] = []

    while (queue.length > 0) {
      req.signal.throwIfAborted()
      const current = queue.shift()!
      const dirents = await readdir(current.dirPath, { withFileTypes: true })
      dirents.sort((a, b) => a.name.localeCompare(b.name))

      for (let i = 0; i < dirents.length; i += STAT_CONCURRENCY) {
        req.signal.throwIfAborted()
        const chunk = dirents.slice(i, i + STAT_CONCURRENCY)
        const evaluated = await Promise.all(chunk.map(async (dirent) => {
          const entryFullPath = join(current.dirPath, dirent.name)
          try {
            if (dirent.isSymbolicLink()) {
              if (!followSymlinks)
                return null
              const targetReal = await realpath(entryFullPath)
              if (!isWithinRealRoot(realRoot, targetReal))
                return null
              const targetStats = await stat(targetReal, { bigint: true })
              return { dirent, entryFullPath, stats: targetStats }
            }
            const entryStats = await lstat(entryFullPath, { bigint: true })
            if (entryStats.isSymbolicLink()) {
              if (!followSymlinks)
                return null
              const targetReal = await realpath(entryFullPath)
              if (!isWithinRealRoot(realRoot, targetReal))
                return null
              const targetStats = await stat(targetReal, { bigint: true })
              return { dirent, entryFullPath, stats: targetStats }
            }
            return { dirent, entryFullPath, stats: entryStats }
          }
          catch (error) {
            if (hasCode(error, 'ENOENT') || hasCode(error, 'ELOOP') || hasCode(error, 'ENOTDIR'))
              return null
            throw error
          }
        }))

        for (const row of evaluated) {
          if (!row)
            continue
          const { dirent, entryFullPath, stats } = row
          const isDirectory = stats.isDirectory()
          const isFile = stats.isFile()
          if (!isDirectory && !isFile)
            continue

          const nativeId = formatInodeNativeId(stats)
          const relPath = toPosixRelativePath(realRoot, entryFullPath)
          if (!relPath)
            continue

          nativeIdCache.set(nativeId, { relPath, isDirectory })

          if (isDirectory) {
            if (visitedDirs.has(nativeId))
              continue
            visitedDirs.add(nativeId)
            if (req.recursive)
              queue.push({ dirPath: entryFullPath, dirNativeId: nativeId })
          }

          const kind = classifyEntryKind(dirent.name, { isDirectory })
          if (!kindSet || kindSet.has(kind)) {
            items.push({
              nativeId,
              parentNativeId: current.dirNativeId,
              name: dirent.name,
              path: relPath,
              kind,
              sizeBytes: isDirectory ? 0 : Number(stats.size),
              modifiedAtMs: Number(stats.mtimeMs),
            })
          }
        }
      }
    }

    return items
  }

  async function listEntries(req: FileSourceListRequest): Promise<FileSourceListPage> {
    const allItems = await scanAll(req)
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
    let record = nativeIdCache.get(nativeId)
    if (!record) {
      await scanAll({ rootNativeId: '.', recursive: true, signal })
      record = nativeIdCache.get(nativeId)
    }
    if (!record || !record.relPath)
      return []
    const segments = record.relPath.split('/').filter(Boolean)
    if (record.isDirectory)
      return segments.reverse()
    return segments.slice(0, -1).reverse()
  }

  return {
    sourceId,
    provider: 'local',
    capabilities: Object.freeze({
      incrementalDelta: false,
      recursiveListing: true,
      stableNativeId: true,
    }),
    listEntries,
    getAncestorNames,
  }
}

/**
 * 创建面向本地文件系统的 `FileCapabilitiesPort`。
 * - `sidecar.readBytes` 严格校验路径位于 `rootDir` 内并按 `maxBytes` 有界读取
 * - `oshash.computeOshash` 通过 `fs.open` 仅读取首尾 64KB 计算 16 位十六进制指纹
 */
export function createLocalFsCapabilities(options: LocalFsCapabilitiesOptions): FileCapabilitiesPort {
  const configuredRoot = resolve(options.rootDir)
  const followSymlinks = options.followSymlinks ?? false

  async function resolveEntryFile(entry: IndexedEntry, signal: AbortSignal): Promise<string | null> {
    signal.throwIfAborted()
    if (!entry.path)
      return null
    const realRoot = await realpath(configuredRoot)
    try {
      return await resolveSafePathWithinRoot(realRoot, entry.path, followSymlinks)
    }
    catch (error) {
      if (hasCode(error, 'ENOENT'))
        return null
      throw error
    }
  }

  return {
    sidecar: {
      async readBytes(entry, maxBytes, signal) {
        signal.throwIfAborted()
        const limit = Math.max(0, Math.floor(maxBytes))
        const filePath = await resolveEntryFile(entry, signal)
        if (!filePath)
          return null
        let handle: Awaited<ReturnType<typeof open>> | undefined
        try {
          handle = await open(filePath, 'r')
          const fileStats = await handle.stat()
          if (!fileStats.isFile())
            return null
          const toRead = Math.min(fileStats.size, limit)
          if (toRead <= 0)
            return new Uint8Array(0)
          return await readExactChunk(handle, 0, toRead, signal)
        }
        catch (error) {
          if (hasCode(error, 'ENOENT'))
            return null
          throw error
        }
        finally {
          await handle?.close()
        }
      },
    },
    oshash: {
      async computeOshash(entry, signal) {
        signal.throwIfAborted()
        const filePath = await resolveEntryFile(entry, signal)
        if (!filePath)
          return null
        let handle: Awaited<ReturnType<typeof open>> | undefined
        try {
          handle = await open(filePath, 'r')
          const fileStats = await handle.stat()
          if (!fileStats.isFile() || !Number.isSafeInteger(fileStats.size) || fileStats.size <= 8)
            return null
          return await calculateOshash({
            size: fileStats.size,
            read: (offset, length) => readExactChunk(handle!, offset, length, signal),
          })
        }
        catch (error) {
          if (hasCode(error, 'ENOENT'))
            return null
          throw error
        }
        finally {
          await handle?.close()
        }
      },
    },
  }
}
