import type { LeaderGuardPort } from '@115master/file-index'
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { hasCode, isLockConflict, isProcessAlive, removeEmptyLock } from './fileLock.ts'

const DEFAULT_STALE_MS = 30_000
const DEFAULT_RETRY_INTERVAL_MS = 25
const EMPTY_LOCK_MIN_GRACE_MS = 50
const MAX_EMPTY_LOCK_GRACE_MS = 2_000
const MIN_REAP_STALE_MS = 5_000
const OWNER_FILENAME = 'owner.json'
const REAPER_FILENAME = 'reaper.json'
const REAP_LOCK_SUFFIX = '.reap'

interface LockOwnerMetadata {
  pid: number
  ownerId: string
  lockKey: string
  acquiredAtMs: number
  heartbeatAtMs: number
}

interface ReaperMetadata {
  pid: number
  reaperId: string
  acquiredAtMs: number
}

export interface FileLockLeaderGuardOptions {
  /** 锁目录路径（通过原子 `mkdir` 占锁）。 */
  lockPath: string
  /** 陈旧锁超时时长（毫秒），默认 30,000。 */
  staleMs?: number
  /** 争锁轮询间隔（毫秒），默认 25。 */
  retryIntervalMs?: number
  /** 持锁心跳刷新间隔（毫秒），默认不超过 `Math.max(1, Math.floor(staleMs / 3))`。 */
  heartbeatIntervalMs?: number
  /** 可注入时钟，便于确定性测试。 */
  now?: () => number
}

const localWaitersByPath = new Map<string, Set<() => void>>()
const pendingReleaseByPath = new Map<string, Promise<void>>()

function registerLocalWaiter(lockPath: string, wake: () => void): () => void {
  let waiters = localWaitersByPath.get(lockPath)
  if (!waiters) {
    waiters = new Set()
    localWaitersByPath.set(lockPath, waiters)
  }
  waiters.add(wake)
  return () => {
    const current = localWaitersByPath.get(lockPath)
    if (!current)
      return
    current.delete(wake)
    if (current.size === 0)
      localWaitersByPath.delete(lockPath)
  }
}

function notifyLocalWaiters(lockPath: string): void {
  const waiters = localWaitersByPath.get(lockPath)
  if (!waiters)
    return
  for (const wake of [...waiters])
    wake()
}

function isOwnerMetadata(value: unknown): value is LockOwnerMetadata {
  return typeof value === 'object'
    && value !== null
    && 'pid' in value && typeof value.pid === 'number' && Number.isInteger(value.pid) && value.pid > 0
    && 'ownerId' in value && typeof value.ownerId === 'string' && value.ownerId.length > 0
    && 'lockKey' in value && typeof value.lockKey === 'string'
    && 'acquiredAtMs' in value && typeof value.acquiredAtMs === 'number'
    && 'heartbeatAtMs' in value && typeof value.heartbeatAtMs === 'number'
}

function isReaperMetadata(value: unknown): value is ReaperMetadata {
  return typeof value === 'object'
    && value !== null
    && 'pid' in value && typeof value.pid === 'number' && Number.isInteger(value.pid) && value.pid > 0
    && 'reaperId' in value && typeof value.reaperId === 'string' && value.reaperId.length > 0
    && 'acquiredAtMs' in value && typeof value.acquiredAtMs === 'number'
}

async function writeJsonAtomic(dirPath: string, targetFile: string, tmpPrefix: string, data: unknown): Promise<void> {
  const tmpFile = join(dirPath, `${tmpPrefix}-${randomUUID()}.tmp`)
  await writeFile(tmpFile, JSON.stringify(data), { mode: 0o600 })
  try {
    await rename(tmpFile, targetFile)
  }
  catch (error) {
    await rm(tmpFile, { force: true }).catch(() => {})
    throw error
  }
}

async function readOwnerMetadata(ownerFile: string): Promise<{ status: 'ok', meta: LockOwnerMetadata } | { status: 'missing' } | { status: 'corrupt' }> {
  try {
    const raw = await readFile(ownerFile, 'utf8')
    const parsed: unknown = JSON.parse(raw)
    if (isOwnerMetadata(parsed))
      return { status: 'ok', meta: parsed }
    return { status: 'corrupt' }
  }
  catch (error) {
    if (hasCode(error, 'ENOENT'))
      return { status: 'missing' }
    if (error instanceof SyntaxError)
      return { status: 'corrupt' }
    throw error
  }
}

async function readReaperMetadata(reaperFile: string): Promise<{ status: 'ok', meta: ReaperMetadata } | { status: 'missing' } | { status: 'corrupt' }> {
  try {
    const raw = await readFile(reaperFile, 'utf8')
    const parsed: unknown = JSON.parse(raw)
    if (isReaperMetadata(parsed))
      return { status: 'ok', meta: parsed }
    return { status: 'corrupt' }
  }
  catch (error) {
    if (hasCode(error, 'ENOENT'))
      return { status: 'missing' }
    if (error instanceof SyntaxError)
      return { status: 'corrupt' }
    throw error
  }
}

async function removeMatchingLockFiles(dirPath: string, predicate: (name: string) => boolean): Promise<void> {
  let names: string[]
  try {
    names = await readdir(dirPath)
  }
  catch (error) {
    if (hasCode(error, 'ENOENT'))
      return
    throw error
  }
  await Promise.all(
    names
      .filter(predicate)
      .map(name => rm(join(dirPath, name), { force: true }).catch(() => {})),
  )
}

async function tryCleanAbandonedReapLock(reapLockPath: string, reapStaleMs: number, now: () => number): Promise<boolean> {
  const reaperFile = join(reapLockPath, REAPER_FILENAME)
  const result = await readReaperMetadata(reaperFile)
  if (result.status === 'ok') {
    const dead = !isProcessAlive(result.meta.pid)
    const expired = now() - result.meta.acquiredAtMs >= reapStaleMs
    if (!dead && !expired)
      return false
    await removeMatchingLockFiles(reapLockPath, name => name === REAPER_FILENAME || name.startsWith('.reaper-'))
    await removeEmptyLock(reapLockPath)
    return true
  }

  let dirMtimeMs: number
  try {
    dirMtimeMs = (await stat(reapLockPath)).mtimeMs
  }
  catch (error) {
    if (hasCode(error, 'ENOENT'))
      return true
    throw error
  }

  const graceMs = Math.min(reapStaleMs, MAX_EMPTY_LOCK_GRACE_MS)
  if (Date.now() - dirMtimeMs < graceMs)
    return false

  await removeMatchingLockFiles(reapLockPath, name => name === REAPER_FILENAME || name.startsWith('.reaper-'))
  await removeEmptyLock(reapLockPath)
  return true
}

function sleepShort(ms: number): Promise<void> {
  return new Promise<void>((resolveSleep) => {
    const timer = globalThis.setTimeout(resolveSleep, ms)
    timer.unref?.()
  })
}

async function withReapLock<T>(
  reapLockPath: string,
  reapStaleMs: number,
  now: () => number,
  maxAttempts: number,
  action: () => Promise<T>,
): Promise<{ acquired: true, value: T } | { acquired: false }> {
  const reaperFile = join(reapLockPath, REAPER_FILENAME)
  const reaperId = `${process.pid}-${randomUUID()}`

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      await mkdir(reapLockPath)
    }
    catch (error) {
      if (!isLockConflict(error))
        throw error
      const cleaned = await tryCleanAbandonedReapLock(reapLockPath, reapStaleMs, now).catch(() => false)
      if (cleaned)
        continue
      if (attempt + 1 >= maxAttempts)
        return { acquired: false }
      await sleepShort(2)
      continue
    }

    try {
      await writeJsonAtomic(reapLockPath, reaperFile, `.reaper-${reaperId}`, {
        pid: process.pid,
        reaperId,
        acquiredAtMs: now(),
      } satisfies ReaperMetadata).catch(() => {})
      const value = await action()
      return { acquired: true, value }
    }
    finally {
      await removeMatchingLockFiles(
        reapLockPath,
        name => name === REAPER_FILENAME || name.startsWith(`.reaper-${reaperId}`),
      ).catch(() => {})
      await removeEmptyLock(reapLockPath).catch(() => {})
    }
  }

  return { acquired: false }
}

async function inspectLockStaleness(
  lockPath: string,
  ownerFile: string,
  staleMs: number,
  now: () => number,
): Promise<{ stale: boolean, missingDir: boolean }> {
  const result = await readOwnerMetadata(ownerFile)
  if (result.status === 'ok') {
    const { meta } = result
    const expired = now() - meta.heartbeatAtMs >= staleMs
    const deadProcess = !isProcessAlive(meta.pid)
    return { stale: deadProcess || expired, missingDir: false }
  }

  let dirMtimeMs: number
  try {
    dirMtimeMs = (await stat(lockPath)).mtimeMs
  }
  catch (error) {
    if (hasCode(error, 'ENOENT'))
      return { stale: false, missingDir: true }
    throw error
  }

  const graceMs = Math.max(EMPTY_LOCK_MIN_GRACE_MS, Math.min(staleMs, MAX_EMPTY_LOCK_GRACE_MS))
  return { stale: Date.now() - dirMtimeMs >= graceMs, missingDir: false }
}

async function tryCleanStaleLock(
  lockPath: string,
  ownerFile: string,
  reapLockPath: string,
  staleMs: number,
  reapStaleMs: number,
  now: () => number,
): Promise<boolean> {
  const preCheck = await inspectLockStaleness(lockPath, ownerFile, staleMs, now)
  if (preCheck.missingDir)
    return true
  if (!preCheck.stale)
    return false

  const guarded = await withReapLock(reapLockPath, reapStaleMs, now, 1, async () => {
    const verified = await inspectLockStaleness(lockPath, ownerFile, staleMs, now)
    if (verified.missingDir)
      return true
    if (!verified.stale)
      return false
    await removeMatchingLockFiles(lockPath, name => name === OWNER_FILENAME || name.startsWith('.owner-'))
    await removeEmptyLock(lockPath)
    return true
  })

  return guarded.acquired ? guarded.value : false
}

async function releaseOwnedLock(
  lockPath: string,
  ownerFile: string,
  reapLockPath: string,
  ownerId: string,
  ownerWritten: boolean,
  createdLockDirIno: bigint | undefined,
  reapStaleMs: number,
  now: () => number,
): Promise<void> {
  try {
    await withReapLock(reapLockPath, reapStaleMs, now, 100, async () => {
      const current = await readOwnerMetadata(ownerFile)
      if (current.status === 'ok') {
        if (current.meta.ownerId !== ownerId)
          return
        await removeMatchingLockFiles(
          lockPath,
          name => name === OWNER_FILENAME || name.startsWith(`.owner-${ownerId}`),
        )
        await removeEmptyLock(lockPath)
        return
      }

      /** status 为 missing/corrupt 时禁止误删他人空锁目录；仅当自身初次写入失败且 inode 仍匹配时清理。 */
      if (!ownerWritten && createdLockDirIno !== undefined) {
        let dirIno: bigint
        try {
          dirIno = (await stat(lockPath, { bigint: true })).ino
        }
        catch (error) {
          if (hasCode(error, 'ENOENT'))
            return
          throw error
        }
        if (dirIno !== createdLockDirIno)
          return
        await removeMatchingLockFiles(lockPath, name => name.startsWith(`.owner-${ownerId}`))
        await removeEmptyLock(lockPath)
      }
    })
  }
  catch (error) {
    if (!hasCode(error, 'ENOENT'))
      throw error
  }
}

function waitForRetry(
  lockPath: string,
  delayMs: number,
  signal: AbortSignal,
  isCancelled: () => boolean,
): Promise<void> {
  if (signal.aborted || isCancelled())
    return Promise.resolve()

  return new Promise<void>((resolveWait) => {
    let settled = false
    let unregisterWaiter = () => {}
    let timer: ReturnType<typeof setTimeout> | undefined

    function done() {
      if (settled)
        return
      settled = true
      if (timer !== undefined)
        clearTimeout(timer)
      signal.removeEventListener('abort', done)
      unregisterWaiter()
      resolveWait()
    }

    unregisterWaiter = registerLocalWaiter(lockPath, done)
    signal.addEventListener('abort', done, { once: true })
    timer = globalThis.setTimeout(done, delayMs)
    timer.unref?.()
  })
}

/**
 * 基于 `fileLock` 原子目录锁的多进程 `LeaderGuardPort` 适配器。
 * - 使用原子 `mkdir` 占锁并通过临时文件 + 原子 `rename` 写入/刷新 PID 与时间戳元数据
 * - 通过独立短命 `.reap` 维护锁串行化陈旧锁核验与释放，杜绝双进程 TOCTOU 双主竞态
 * - 持锁期间定期刷新心跳，若检测到锁所有权丢失则中止 `leaderSignal`
 */
export function createFileLockLeaderGuard(options: FileLockLeaderGuardOptions): LeaderGuardPort {
  const lockPath = resolve(options.lockPath)
  const parentDir = dirname(lockPath)
  const ownerFile = join(lockPath, OWNER_FILENAME)
  const reapLockPath = `${lockPath}${REAP_LOCK_SUFFIX}`
  const staleMs = Math.max(10, Math.floor(options.staleMs ?? DEFAULT_STALE_MS))
  const reapStaleMs = Math.max(MIN_REAP_STALE_MS, staleMs)
  const retryIntervalMs = Math.max(1, Math.floor(options.retryIntervalMs ?? DEFAULT_RETRY_INTERVAL_MS))
  const defaultHeartbeatMs = Math.max(1, Math.min(5_000, Math.floor(staleMs / 3)))
  const heartbeatIntervalMs = Math.max(
    1,
    Math.floor(options.heartbeatIntervalMs ?? defaultHeartbeatMs),
  )
  const now = options.now ?? (() => Date.now())

  return {
    acquireLeader(lockKey, signal, onGranted) {
      const ownerId = `${process.pid}-${randomUUID()}`
      const leaderController = new AbortController()
      let released = false
      let owned = false
      let ownerWritten = false
      let createdLockDirIno: bigint | undefined
      let initWritePromise: Promise<void> = Promise.resolve()
      let heartbeatTimer: ReturnType<typeof setInterval> | undefined

      const stopHeartbeat = () => {
        if (heartbeatTimer !== undefined) {
          clearInterval(heartbeatTimer)
          heartbeatTimer = undefined
        }
      }

      const scheduleOwnedCleanup = () => {
        if (!owned)
          return
        owned = false
        const waitInit = initWritePromise
        const prev = pendingReleaseByPath.get(lockPath) ?? Promise.resolve()
        const next = prev
          .catch(() => {})
          .then(() => waitInit.catch(() => {}))
          .then(() => releaseOwnedLock(
            lockPath,
            ownerFile,
            reapLockPath,
            ownerId,
            ownerWritten,
            createdLockDirIno,
            reapStaleMs,
            now,
          ))
          .catch(() => {})
          .finally(() => {
            if (pendingReleaseByPath.get(lockPath) === next)
              pendingReleaseByPath.delete(lockPath)
            notifyLocalWaiters(lockPath)
          })
        pendingReleaseByPath.set(lockPath, next)
      }

      const release = () => {
        if (released)
          return
        released = true
        signal.removeEventListener('abort', release)
        stopHeartbeat()
        if (!leaderController.signal.aborted)
          leaderController.abort(signal.aborted ? signal.reason : new Error('Leader lock released'))
        scheduleOwnedCleanup()
        notifyLocalWaiters(lockPath)
      }

      if (signal.aborted) {
        release()
        return release
      }

      signal.addEventListener('abort', release, { once: true })

      const startHeartbeat = (acquiredAtMs: number) => {
        heartbeatTimer = globalThis.setInterval(() => {
          if (released || !owned || signal.aborted || leaderController.signal.aborted) {
            stopHeartbeat()
            return
          }
          void (async () => {
            try {
              const current = await readOwnerMetadata(ownerFile)
              if (current.status !== 'ok' || current.meta.ownerId !== ownerId) {
                owned = false
                stopHeartbeat()
                if (!leaderController.signal.aborted)
                  leaderController.abort(new Error('File lock ownership lost'))
                return
              }
              const refreshed: LockOwnerMetadata = {
                pid: process.pid,
                ownerId,
                lockKey,
                acquiredAtMs,
                heartbeatAtMs: now(),
              }
              await writeJsonAtomic(lockPath, ownerFile, `.owner-${ownerId}`, refreshed)
            }
            catch {
              // Ignore transient heartbeat write failures; next tick re-checks ownership.
            }
          })()
        }, heartbeatIntervalMs)
        heartbeatTimer.unref?.()
      }

      const isCancelled = () => released || signal.aborted

      void (async () => {
        try {
          await mkdir(parentDir, { recursive: true })
          while (!isCancelled()) {
            const pendingRelease = pendingReleaseByPath.get(lockPath)
            if (pendingRelease) {
              await pendingRelease
              continue
            }

            try {
              await mkdir(lockPath)
            }
            catch (error) {
              if (!isLockConflict(error)) {
                release()
                return
              }
              const cleaned = await tryCleanStaleLock(
                lockPath,
                ownerFile,
                reapLockPath,
                staleMs,
                reapStaleMs,
                now,
              ).catch(() => false)
              if (cleaned)
                continue
              await waitForRetry(lockPath, retryIntervalMs, signal, () => released)
              continue
            }

            owned = true
            try {
              createdLockDirIno = (await stat(lockPath, { bigint: true })).ino
            }
            catch {
              createdLockDirIno = undefined
            }

            const acquiredAtMs = now()
            const metadata: LockOwnerMetadata = {
              pid: process.pid,
              ownerId,
              lockKey,
              acquiredAtMs,
              heartbeatAtMs: acquiredAtMs,
            }

            let writeSucceeded = false
            const writePromise = writeJsonAtomic(lockPath, ownerFile, `.owner-${ownerId}`, metadata)
              .then(() => {
                ownerWritten = true
                writeSucceeded = true
              })
            initWritePromise = writePromise.catch(() => {})

            try {
              await writePromise
            }
            catch {
              release()
              return
            }

            if (!writeSucceeded || isCancelled()) {
              release()
              return
            }

            startHeartbeat(acquiredAtMs)

            try {
              const result = onGranted(leaderController.signal)
              if (result && typeof (result as PromiseLike<void>).then === 'function') {
                void Promise.resolve(result).catch(() => {
                  release()
                })
              }
            }
            catch {
              release()
            }
            return
          }
          release()
        }
        catch {
          release()
        }
      })()

      return release
    },
  }
}
