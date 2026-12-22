import type { LeaderGuardPort } from '@115master/file-index'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { hasCode, isLockConflict, isProcessAlive, removeEmptyLock } from './fileLock.ts'

const DEFAULT_STALE_MS = 30_000
const DEFAULT_RETRY_INTERVAL_MS = 25
const MAX_EMPTY_LOCK_GRACE_MS = 2_000
const OWNER_FILENAME = 'owner.json'

interface LockOwnerMetadata {
  pid: number
  ownerId: string
  lockKey: string
  acquiredAtMs: number
  heartbeatAtMs: number
}

export interface FileLockLeaderGuardOptions {
  /** 锁目录路径（通过原子 `mkdir` 占锁）。 */
  lockPath: string
  /** 陈旧锁超时时长（毫秒），默认 30,000。 */
  staleMs?: number
  /** 争锁轮询间隔（毫秒），默认 25。 */
  retryIntervalMs?: number
  /** 持锁心跳刷新间隔（毫秒），默认 `staleMs / 3`（夹在 50ms..5000ms）。 */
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

async function tryCleanStaleLock(
  lockPath: string,
  ownerFile: string,
  staleMs: number,
  now: () => number,
): Promise<boolean> {
  const result = await readOwnerMetadata(ownerFile)
  if (result.status === 'ok') {
    const { meta } = result
    const expired = now() - meta.heartbeatAtMs >= staleMs
    const deadProcess = !isProcessAlive(meta.pid)
    if (!deadProcess && !expired)
      return false
    await rm(ownerFile, { force: true })
    await removeEmptyLock(lockPath)
    return true
  }

  let dirMtimeMs: number
  try {
    const dirStat = await stat(lockPath)
    dirMtimeMs = dirStat.mtimeMs
  }
  catch (error) {
    if (hasCode(error, 'ENOENT'))
      return true
    throw error
  }

  const graceMs = Math.min(staleMs, MAX_EMPTY_LOCK_GRACE_MS)
  if (now() - dirMtimeMs < graceMs)
    return false

  if (result.status === 'corrupt')
    await rm(ownerFile, { force: true })
  await removeEmptyLock(lockPath)
  return true
}

async function releaseOwnedLock(lockPath: string, ownerFile: string, ownerId: string): Promise<void> {
  try {
    const current = await readOwnerMetadata(ownerFile)
    if (current.status === 'ok' && current.meta.ownerId !== ownerId)
      return
    if (current.status !== 'missing')
      await rm(ownerFile, { force: true })
    await removeEmptyLock(lockPath)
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
 * - 使用原子 `mkdir` 占锁并写入 PID 与时间戳元数据
 * - 自动清理已退出死进程或超过 `staleMs` 的陈旧锁
 * - 持锁期间定期刷新心跳，若检测到锁所有权丢失则中止 `leaderSignal`
 */
export function createFileLockLeaderGuard(options: FileLockLeaderGuardOptions): LeaderGuardPort {
  const lockPath = resolve(options.lockPath)
  const parentDir = dirname(lockPath)
  const ownerFile = join(lockPath, OWNER_FILENAME)
  const staleMs = Math.max(10, Math.floor(options.staleMs ?? DEFAULT_STALE_MS))
  const retryIntervalMs = Math.max(1, Math.floor(options.retryIntervalMs ?? DEFAULT_RETRY_INTERVAL_MS))
  const heartbeatIntervalMs = Math.max(
    10,
    Math.floor(options.heartbeatIntervalMs ?? Math.min(5_000, Math.max(50, Math.floor(staleMs / 3)))),
  )
  const now = options.now ?? (() => Date.now())

  return {
    acquireLeader(lockKey, signal, onGranted) {
      const ownerId = `${process.pid}-${randomUUID()}`
      const leaderController = new AbortController()
      let released = false
      let owned = false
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
        const prev = pendingReleaseByPath.get(lockPath) ?? Promise.resolve()
        const next = prev
          .catch(() => {})
          .then(() => releaseOwnedLock(lockPath, ownerFile, ownerId))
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
              await writeFile(ownerFile, JSON.stringify(refreshed), { mode: 0o600 })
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
              if (!isLockConflict(error))
                return
              const cleaned = await tryCleanStaleLock(lockPath, ownerFile, staleMs, now).catch(() => false)
              if (cleaned)
                continue
              await waitForRetry(lockPath, retryIntervalMs, signal, () => released)
              continue
            }

            owned = true
            const acquiredAtMs = now()
            const metadata: LockOwnerMetadata = {
              pid: process.pid,
              ownerId,
              lockKey,
              acquiredAtMs,
              heartbeatAtMs: acquiredAtMs,
            }

            try {
              await writeFile(ownerFile, JSON.stringify(metadata), { mode: 0o600 })
            }
            catch {
              scheduleOwnedCleanup()
              return
            }

            if (released || signal.aborted) {
              scheduleOwnedCleanup()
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
        }
        catch {
          release()
        }
      })()

      return release
    },
  }
}
