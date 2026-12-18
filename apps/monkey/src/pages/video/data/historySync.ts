import type { HistoryAccount } from './historyAccount'
import type { PendingHistoryEntry, RemoteHistory } from './historyStore'
import { Core } from '@115master/drive115'
import { z } from 'zod'
import { drive115 } from '@/utils/drive115Instance'
import { randomUUID } from '@/utils/randomUUID'
import { clearHistoryAccount, historyAccount, historyProgress, onHistoryStorage, verifyHistoryAccount } from './historyAccount'
import { historyPrivacy, privateResponse, shareResponse } from './historyPrivacy'
import {
  clearAuthCooldown,
  comparePending,
  getPendingHistory,
  hasPendingHistories,
  listPendingHistories,
  readSyncState,
  recordWriteFailed,
  recordWriteStarted,
  recordWriteSucceeded,
  removePendingIfIdMatches,
  tryAcquireStorageLease,
  upsertPendingHistory,
} from './historyStore'

export const HEARTBEAT_INTERVAL_MS = 30_000
export const HEARTBEAT_MIN_DELTA_SEC = 5
export const MIN_WRITE_INTERVAL_MS = 5_000
export const SEEK_DEBOUNCE_MS = 1_500
export const PAUSE_CONFIRM_MS = 1_000
export const PROTECT_UNLOCK_WATCH_SECONDS = 15
export const URGENT_MIN_DELTA_SEC = 1
const REOPEN_WAIT_MS = 1_000

export type HistorySessionState
  = | { readonly kind: 'idle' }
    | {
      readonly kind: 'loading'
      readonly pickCode: string
      readonly revision: number
      readonly lastObservedTime: number | null
      readonly seeking: boolean
      readonly selection?: { time: number, paused: boolean }
    }
    | { readonly kind: 'failed', readonly pickCode: string, readonly revision: number }
    | {
      readonly kind: 'protected'
      readonly pickCode: string
      readonly revision: number
      readonly remoteTime: number
      readonly seeking: boolean
      readonly watchedSeconds: number
      readonly lastObservedTime: number | null
    }
    | {
      readonly kind: 'active'
      readonly pickCode: string
      readonly revision: number
      readonly lastSyncedTime: number | null
      readonly pendingTime: number | null
      readonly lastHeartbeatAt: number
    }

export type FlushReason = 'heartbeat' | 'seek' | 'pause' | 'ended' | 'leave' | 'hidden' | 'pagehide'
export type ImmediateFlushReason = 'leave' | 'hidden' | 'pagehide' | 'ended'
type HistorySource = 'ordinary' | 'recent'

export interface HistorySyncCallbacks {
  readonly onStorageUnavailable?: () => void
  readonly onStateChange?: (state: HistorySessionState) => void
  readonly onFreshTimeChange?: (time: number | undefined) => void
  readonly onLastTimeChange?: (lastTime: number) => void
}

export interface HistorySyncController {
  readonly getState: () => HistorySessionState
  readonly getLastTime: () => number
  readonly isInitialized: () => boolean
  readonly fetch: (pickCode: string, source?: HistorySource, fid?: string, eventId?: string) => Promise<void>
  readonly clear: () => void
  readonly flush: (reason: ImmediateFlushReason) => void
  readonly handleTimeupdate: (time: number) => void
  readonly handleSeeking: () => void
  readonly handleSeek: (time: number) => void
  readonly handlePause: (time: number) => void
  readonly handleEnded: (durationOrTime: number) => void
  readonly handleRestored: (seconds: number) => void
}

interface Playback {
  readonly account: HistoryAccount
  readonly pickCode: string
  base: RemoteHistory
  lock?: FileLock
}

interface WriteJob {
  readonly playback: Playback
  readonly entry: PendingHistoryEntry
  readonly urgent: boolean
  readonly retry: boolean
  readonly keepalive?: boolean
}

interface FileLock {
  held: () => boolean
  release: () => void
}

async function tryAcquireHistoryWriteLock(account: HistoryAccount, pickCode: string): Promise<FileLock | undefined> {
  if (account.signal.aborted)
    return
  const key = `115master-history:${account.uid}:${pickCode}`
  const lock = navigator.locks
    ? await new Promise<FileLock | undefined>((resolve) => {
        void navigator.locks.request(key, { ifAvailable: true }, (granted) => {
          if (!granted)
            return resolve(undefined)
          return new Promise<void>((release) => {
            resolve({ held: () => !account.signal.aborted, release })
          })
        }).catch(() => resolve(undefined))
      })
    : tryAcquireStorageLease(key)
  if (!lock)
    return
  if (account.signal.aborted) {
    lock.release()
    return
  }
  account.signal.addEventListener('abort', lock.release, { once: true })
  return {
    held: lock.held,
    release() {
      account.signal.removeEventListener('abort', lock.release)
      lock.release()
    },
  }
}

function normalizeSeconds(time: number): number | null {
  return Number.isFinite(time) && time >= 0 ? Math.floor(time) : null
}

function isDirtyTime(pendingTime: number, lastSyncedTime: number | null, minDelta: number): boolean {
  if (lastSyncedTime === null)
    return true
  if (pendingTime === 0 && lastSyncedTime !== 0)
    return true
  return Math.abs(pendingTime - lastSyncedTime) >= minDelta
}

const seconds = z.union([z.number(), z.string().regex(/^\d+(?:\.\d+)?$/).transform(Number)])
  .pipe(z.number().min(0).max(Number.MAX_SAFE_INTEGER))
const endFlag = z.union([z.boolean(), z.literal([0, 1, '0', '1'])]).optional()
const remoteSchema = z.object({
  pick_code: z.string().min(1).optional(),
  category: z.literal([1, '1']).optional(),
  share_id: z.literal([0, '0']).optional(),
  time: seconds,
  add_time: seconds.optional(),
  play_long: seconds.pipe(z.number().positive()).optional(),
  duration: seconds.pipe(z.number().positive()).optional(),
  watch_end: endFlag,
  played_end: endFlag,
})

function checkPrivacy(account: HistoryAccount, pickCode: string, response: { data?: unknown }, signal: AbortSignal, fid?: string, eventId?: string) {
  const privacy = historyPrivacy(account)
  if (response && privateResponse(response)) {
    privacy.revokeResponse({ pickCode, fid }, response, 'code')
    throw new Error('播放历史已隐藏')
  }
  signal.throwIfAborted()
  if (response && shareResponse(response)) {
    privacy.exclude(eventId)
    privacy.rejectProgress(pickCode)
    throw new Error('播放历史来源不符')
  }
}

async function readRemote(account: HistoryAccount, signal: AbortSignal, pickCode: string, source: HistorySource | 'retry', fid?: string, eventId?: string) {
  const res = await drive115.file.getFilesHistory({
    fetch: 'one',
    pick_code: pickCode,
    share_id: '0',
    category: '1',
  }, { signal })
  checkPrivacy(account, pickCode, res, signal, fid, eventId)
  if (res?.state !== true) {
    throw new Core.Drive115Error(
      res?.message || '获取播放历史失败',
      Core.Drive115ErrorCode.Unknown,
      { retryable: true },
    )
  }
  if (fid && [res, res.data].some((value) => {
    const id: unknown = (value as { file_id?: unknown } | undefined)?.file_id
    return id !== undefined && id !== fid && !(Number.isSafeInteger(id) && String(id) === fid)
  })) {
    throw new Error('播放历史文件不匹配')
  }
  const allowMissingPickCode = source === 'ordinary' && pickCode.length > 0 && (res.code ?? 0) === 0
  const parsed = parseRemote(res.data, pickCode)
  if (!parsed || (!parsed.matched && !allowMissingPickCode))
    throw new Error('播放历史数据无效')
  return parsed
}

function parseRemote(value: unknown, pickCode: string) {
  const data = remoteSchema.safeParse(value).data
  if (!data || ('pick_code' in data && data.pick_code !== pickCode)
    || (data.play_long !== undefined && data.time > data.play_long)
    || (data.duration !== undefined && data.time > data.duration)) {
    return
  }
  const matched = data.pick_code === pickCode
  const done = [data.watch_end, data.played_end].some(flag => flag === true || flag === 1 || flag === '1')
  return {
    matched,
    remote: {
      time: Math.floor(data.time),
      duration: data.play_long ?? data.duration,
      done,
      addTimeSec: matched && Number.isSafeInteger(data.add_time) && data.add_time ? data.add_time : undefined,
    },
  }
}

async function postHistoryUpdate(
  account: HistoryAccount,
  entry: PendingHistoryEntry,
  keepalive: boolean,
) {
  const { pickCode, time } = entry
  const signal = historyPrivacy(account).signal(pickCode)
  const res = await drive115.file.updateFilesHistory(
    {
      op: 'update',
      pick_code: pickCode,
      share_id: '0',
      category: '1',
      definition: '0',
      time,
    },
    {
      signal,
      ...(keepalive ? { keepalive: true } : {}),
      silentGlobalError: true,
    },
  )
  checkPrivacy(account, pickCode, res, signal)
  if (res?.state !== true) {
    throw new Core.Drive115Error(
      res?.message || '更新播放历史失败',
      Core.Drive115ErrorCode.Unknown,
      { retryable: true },
    )
  }
  const parsed = parseRemote(res.data, pickCode)
  return parsed?.matched && parsed.remote.time === time ? parsed.remote : { time, done: false }
}

function writeDelay(account: HistoryAccount, urgent: boolean) {
  const { cooldownUntil, lastWriteAt } = readSyncState(account)
  return Math.max(cooldownUntil, urgent ? 0 : lastWriteAt + MIN_WRITE_INTERVAL_MS) - Date.now()
}

const memoryPending = new Map<Playback, PendingHistoryEntry>()
const lastConfirmedWrite = new WeakMap<HistoryAccount, { pickCode: string, remote: RemoteHistory, at: number }>()

function isOlderRead(account: HistoryAccount, pickCode: string, remote: RemoteHistory) {
  const last = lastConfirmedWrite.get(account)
  if (!last || last.pickCode !== pickCode || last.remote.time === remote.time)
    return false
  if (last.remote.addTimeSec && remote.addTimeSec)
    return remote.addTimeSec <= last.remote.addTimeSec
  return Date.now() - last.at < HEARTBEAT_INTERVAL_MS
}

function pendingForRead(account: HistoryAccount, pickCode: string) {
  for (const [source, entry] of memoryPending) {
    if (source.account === account && source.pickCode === pickCode && source.lock?.held())
      return entry
  }
  return getPendingHistory(account.uid, pickCode)
}

async function acquireForRead(account: HistoryAccount, pickCode: string, signal: AbortSignal) {
  const pending = pendingForRead(account, pickCode)
  let lock = await tryAcquireHistoryWriteLock(account, pickCode)
  if (lock || !pending)
    return { lock }

  const deadline = Date.now() + REOPEN_WAIT_MS
  while (!lock && Date.now() < deadline && pendingForRead(account, pickCode)) {
    await new Promise(resolve => setTimeout(resolve, 50))
    signal.throwIfAborted()
    lock = await tryAcquireHistoryWriteLock(account, pickCode)
  }
  return { lock, waiting: pending }
}

function isPending({ playback, entry }: WriteJob) {
  const stored = getPendingHistory(playback.account.uid, entry.pickCode)
  return (stored ?? memoryPending.get(playback))?.id === entry.id
}

async function deliver(job: WriteJob, keepalive: boolean, current: () => boolean) {
  const { entry, playback: { account } } = job
  const { uid } = account
  const signal = historyPrivacy(account).signal(entry.pickCode)
  const valid = () => !signal.aborted && current() && isPending(job)
  function confirmed(verified: HistoryAccount | undefined) {
    if (!valid())
      return false
    if (verified !== account)
      throw new Error('无法确认播放历史账号')
    return true
  }
  try {
    if (!valid() || !confirmed(await verifyHistoryAccount()))
      return
    if (job.retry) {
      const { remote } = await readRemote(account, signal, entry.pickCode, 'retry')
      if (!confirmed(await verifyHistoryAccount()))
        return
      job.playback.base = remote
      const decision = comparePending(remote, entry)
      if (decision === 'discard')
        removePendingIfIdMatches(uid, entry)
      if (decision !== 'sync')
        return decision
    }
    if (writeDelay(account, job.urgent) > 0)
      return 'later'
    recordWriteStarted(account)
    const written = await postHistoryUpdate(account, entry, keepalive)
    if (!signal.aborted && current()) {
      job.playback.base = written
      lastConfirmedWrite.set(account, { pickCode: entry.pickCode, remote: written, at: Date.now() })
      recordWriteSucceeded(account)
      removePendingIfIdMatches(uid, entry)
      return 'written'
    }
  }
  catch (error) {
    if (!signal.aborted && current()) {
      recordWriteFailed(account, error)
      if (error instanceof Core.Drive115Error && error.action === 'relogin')
        clearHistoryAccount()
      return 'later'
    }
  }
}

export function createHistorySyncController(
  callbacks: HistorySyncCallbacks = {},
): HistorySyncController {
  let revision = 0
  let state: HistorySessionState = { kind: 'idle' }
  let lastTime = 0
  let playback: Playback | undefined
  let watchedSignal: AbortSignal | undefined
  let request: AbortController | undefined
  let inFlightJob: WriteJob | undefined
  const latestWrites = new Map<Playback, WriteJob>()
  const queuedWrites = new Map<Playback, WriteJob>()
  let seekTimer: ReturnType<typeof setTimeout> | undefined
  let pauseConfirmTimer: ReturnType<typeof setTimeout> | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined

  function setState(next: HistorySessionState, done = false): void {
    const previous = state
    state = next
    callbacks.onStateChange?.(next)
    if (next.kind !== 'active' || next.pendingTime === null || !playback?.lock?.held() || playback.account.signal.aborted)
      return
    if (!done && ((previous.kind === 'active' && previous.pendingTime === next.pendingTime)
      || (next.pendingTime === next.lastSyncedTime && (previous.kind !== 'active' || previous.pendingTime === null)))) {
      return
    }
    publishProgress(playback, next.pendingTime, done)
  }

  function publishProgress(source: Playback, time: number, done: boolean) {
    historyProgress.value = {
      uid: source.account.uid,
      pickCode: source.pickCode,
      seconds: time,
      done,
      watchedAt: Math.floor(Date.now() / 1000),
    }
  }

  function setLastTime(next: number): void {
    if (lastTime === next)
      return
    lastTime = next
    callbacks.onLastTimeChange?.(next)
  }

  function clearSeekTimer(): void {
    if (seekTimer !== undefined) {
      clearTimeout(seekTimer)
      seekTimer = undefined
    }
  }

  function clearPauseConfirmTimer(): void {
    if (pauseConfirmTimer !== undefined) {
      clearTimeout(pauseConfirmTimer)
      pauseConfirmTimer = undefined
    }
  }

  function clearRetryTimer(): void {
    if (retryTimer !== undefined) {
      clearTimeout(retryTimer)
      retryTimer = undefined
    }
  }

  function releaseInactive(source: Playback) {
    if (source !== playback && !queuedWrites.has(source) && !latestWrites.has(source)) {
      memoryPending.delete(source)
      source.lock?.release()
      source.lock = undefined
    }
  }

  function savePending(source: Playback, entry: PendingHistoryEntry) {
    if (upsertPendingHistory(source.account.uid, entry) === 'memory') {
      memoryPending.set(source, entry)
      callbacks.onStorageUnavailable?.()
    }
    else {
      memoryPending.delete(source)
    }
  }

  function scheduleDrain(delayMs: number) {
    clearRetryTimer()
    retryTimer = setTimeout(drainQueuedWrites, Math.max(0, delayMs))
  }

  async function runWrite(job: WriteJob, keepalive = false) {
    const { playback: source, entry } = job
    if (!keepalive)
      inFlightJob = job
    latestWrites.set(source, job)
    const result = await deliver(job, keepalive, () => latestWrites.get(source) === job && !!source.lock?.held())
    if (inFlightJob === job)
      inFlightJob = undefined
    if (latestWrites.get(source) === job) {
      latestWrites.delete(source)
      if ((result === 'written' || result === 'discard') && memoryPending.get(source)?.id === entry.id)
        memoryPending.delete(source)
      const successor = queuedWrites.get(source)
      if (result === 'written' && successor && successor.entry.id !== entry.id && isPending(successor)) {
        const rebased = { ...successor.entry, base: source.base, confirmedPredecessor: true as const }
        savePending(source, rebased)
        queuedWrites.set(source, { ...successor, entry: rebased })
      }
      if (playback === source && state.kind === 'active') {
        if (result === 'written') {
          setState({ ...state, lastSyncedTime: entry.time, lastHeartbeatAt: Date.now() })
        }
        else if ((result === 'discard' || result === 'hold') && state.pendingTime === entry.time) {
          setState({ ...state, pendingTime: null })
        }
      }
      if (playback === source && state.kind === 'protected' && (result === 'discard' || result === 'hold')) {
        setLastTime(source.base.done ? 0 : source.base.time)
        setState({ ...state, remoteTime: source.base.time })
      }
      if (result === 'later' && playback === source && !queuedWrites.has(source))
        queuedWrites.set(source, { ...job, retry: true, urgent: false })
    }
    releaseInactive(source)
    drainQueuedWrites()
  }

  function drainQueuedWrites() {
    if (inFlightJob && !inFlightJob.playback.account.signal.aborted)
      return
    clearRetryTimer()
    for (const job of queuedWrites.values()) {
      const { playback: source } = job
      if (latestWrites.has(source))
        continue
      const delay = writeDelay(source.account, job.urgent)
      if (!source.account.signal.aborted && source.lock?.held() && isPending(job)) {
        if (delay <= 0) {
          queuedWrites.delete(source)
          void runWrite(job, job.keepalive)
          return
        }
        if (source === playback) {
          if (readSyncState(source.account).cooldownUntil > Date.now())
            queuedWrites.set(source, { ...job, retry: true })
          scheduleDrain(delay)
          continue
        }
      }
      queuedWrites.delete(source)
      releaseInactive(source)
    }
  }

  async function resumePlayback(source: Playback) {
    const { account, pickCode } = source
    const lock = await tryAcquireHistoryWriteLock(account, pickCode)
    if (!lock)
      return
    if (source !== playback || state.kind !== 'active' || state.pendingTime === null || getPendingHistory(account.uid, pickCode)) {
      lock.release()
      return
    }
    source.lock = lock
    publishProgress(source, state.pendingTime, false)
    enqueueWrite(state.pendingTime, 'heartbeat', undefined, true)
  }

  function enqueueWrite(time: number, reason: FlushReason, retry?: PendingHistoryEntry, resumed = false) {
    const source = playback
    if (!source || source.account.signal.aborted || historyPrivacy(source.account).hidden(source))
      return
    if (!source.lock?.held()) {
      if (reason === 'seek' || reason === 'heartbeat')
        void resumePlayback(source)
      return
    }
    const { account, pickCode } = source
    const sending = latestWrites.get(source)
    const keepalive = reason === 'hidden' || reason === 'pagehide'
    const urgent = keepalive || reason === 'leave' || reason === 'ended'
    const queued = queuedWrites.get(source)
    if (!queued && sending?.entry.time === time
      && (reason !== 'pagehide' || sending !== inFlightJob || sending.retry)) {
      return
    }

    const previous = queued ?? sending
    const entry = retry ?? (previous?.entry.time === time
      ? previous.entry
      : {
          id: randomUUID(),
          pickCode,
          time,
          updatedAt: Date.now(),
          base: source.base,
        })
    if (!retry && entry !== previous?.entry)
      savePending(source, entry)
    const job: WriteJob = {
      playback: source,
      entry,
      urgent: urgent || !!queued?.urgent,
      keepalive,
      retry: resumed || !!retry || (previous?.entry === entry && previous.retry) || readSyncState(account).cooldownUntil > Date.now(),
    }
    if (keepalive && (!sending || sending.entry.id === entry.id) && writeDelay(account, true) <= 0) {
      queuedWrites.delete(source)
      void runWrite(job, true)
      return
    }
    queuedWrites.set(source, job)
    drainQueuedWrites()
  }

  function needsWrite(time: number, lastSyncedTime: number | null) {
    if (isDirtyTime(time, lastSyncedTime, URGENT_MIN_DELTA_SEC))
      return true
    const pending = playback && (queuedWrites.get(playback) ?? latestWrites.get(playback))
    return !!pending && pending.entry.time !== time
  }

  function triggerDeferredWrite(): void {
    if (state.kind !== 'active' || state.pendingTime === null)
      return
    if (!needsWrite(state.pendingTime, state.lastSyncedTime))
      return
    const now = Date.now()
    const time = state.pendingTime
    setState({ ...state, lastHeartbeatAt: now })
    enqueueWrite(time, 'seek')
  }

  function scheduleSeekWrite(): void {
    clearSeekTimer()
    seekTimer = setTimeout(() => {
      seekTimer = undefined
      triggerDeferredWrite()
    }, SEEK_DEBOUNCE_MS)
  }

  function flush(reason: ImmediateFlushReason): void {
    if (state.kind !== 'active' || state.pendingTime === null)
      return
    if (!needsWrite(state.pendingTime, state.lastSyncedTime))
      return

    clearSeekTimer()
    clearPauseConfirmTimer()
    const time = state.pendingTime
    setState({ ...state, lastHeartbeatAt: Date.now() })
    enqueueWrite(time, reason)
  }

  function resetSession() {
    const previous = playback
    const cancelled = watchedSignal?.aborted
    if (!cancelled)
      flush('leave')
    clearSeekTimer()
    clearPauseConfirmTimer()
    clearRetryTimer()
    request?.abort()
    request = undefined
    watchedSignal?.removeEventListener('abort', clear)
    watchedSignal = undefined
    playback = undefined
    if (previous) {
      if (cancelled && !previous.account.signal.aborted) {
        memoryPending.delete(previous)
        queuedWrites.delete(previous)
        latestWrites.delete(previous)
        if (inFlightJob?.playback === previous)
          inFlightJob = undefined
      }
      else if (previous.account.signal.aborted) {
        queuedWrites.clear()
        latestWrites.clear()
        inFlightJob = undefined
      }
      else if ((!latestWrites.has(previous) && !inFlightJob) || !queuedWrites.get(previous)?.urgent) {
        queuedWrites.delete(previous)
      }
      releaseInactive(previous)
    }
    callbacks.onFreshTimeChange?.(undefined)
    setLastTime(0)
    return ++revision
  }

  function clear(): void {
    resetSession()
    setState({ kind: 'idle' })
  }

  async function fetch(pickCode: string, source: HistorySource = 'ordinary', fid?: string, eventId?: string): Promise<void> {
    const currentRevision = resetSession()
    const initialAccount = historyAccount.value
    const atOpen = initialAccount && pendingForRead(initialAccount, pickCode)
    setState({ kind: 'loading', pickCode, revision: currentRevision, seeking: false, lastObservedTime: null })
    let readingLock: FileLock | undefined
    try {
      const account = await verifyHistoryAccount()
      if (currentRevision !== revision)
        return
      if (!account || account.signal.aborted)
        throw new Error('无法确认播放历史账号')
      const { uid } = account
      const privacy = historyPrivacy(account)
      privacy.link({ pickCode, fid })
      const signal = privacy.signal(pickCode)
      signal.throwIfAborted()
      watchedSignal = account.signal
      watchedSignal.addEventListener('abort', clear, { once: true })
      request = new AbortController()
      const active = AbortSignal.any([signal, request.signal])
      const { lock, waiting } = await acquireForRead(account, pickCode, active)
      readingLock = lock
      active.throwIfAborted()
      if (lock)
        request.signal.addEventListener('abort', lock.release, { once: true })
      if (waiting && await verifyHistoryAccount() !== account)
        throw new Error('无法确认播放历史账号')
      active.throwIfAborted()
      const { remote, matched } = await readRemote(account, active, pickCode, source, fid, eventId)
      const verified = await verifyHistoryAccount()
      if (currentRevision !== revision)
        return
      signal.throwIfAborted()
      if (verified !== account)
        throw new Error('无法确认播放历史账号')
      if (lock)
        request.signal.removeEventListener('abort', lock.release)
      const loading = state.kind === 'loading' && (!initialAccount || initialAccount === account) ? state : undefined
      const selection = loading?.selection
      watchedSignal.removeEventListener('abort', clear)
      watchedSignal = signal
      watchedSignal.addEventListener('abort', clear, { once: true })
      playback = { account, pickCode, base: remote, lock }
      readingLock = undefined
      clearAuthCooldown(account)
      const pending = pendingForRead(account, pickCode)
      const decision = matched && pending && lock?.held() ? comparePending(remote, pending) : undefined
      if (decision === 'discard' && pending)
        removePendingIfIdMatches(uid, pending)
      const retry = decision === 'sync' ? pending : undefined
      /** 旧写入可能在核验账号时已完成并移除了待传条目，随后读到的仍是旧断点。 */
      const completedDuringRead = !pending && initialAccount === account ? atOpen : undefined
      const unconfirmed = pending && !lock?.held() ? pending : waiting ?? completedDuringRead
      const canAutoResume = matched && (!unconfirmed || (lock?.held() && unconfirmed.time === remote.time))
        && !isOlderRead(account, pickCode, remote)
      const manual = matched && unconfirmed && comparePending(remote, unconfirmed) === 'sync' ? unconfirmed : undefined
      const time = retry?.time ?? manual?.time ?? remote.time
      const done = !retry && !manual && remote.done
      setLastTime(done || selection ? 0 : time)
      if (time > 0 || done) {
        setState({
          kind: 'protected',
          pickCode,
          revision: currentRevision,
          remoteTime: time,
          seeking: loading?.seeking ?? false,
          watchedSeconds: 0,
          lastObservedTime: selection ? null : loading?.lastObservedTime ?? null,
        })
      }
      else {
        setState({
          kind: 'active',
          pickCode,
          revision: currentRevision,
          lastSyncedTime: 0,
          pendingTime: null,
          lastHeartbeatAt: Date.now(),
        })
      }
      if (selection) {
        handleSeek(selection.time)
        if (selection.paused)
          handlePause(selection.time)
        if (retry?.time === selection.time)
          enqueueWrite(time, 'heartbeat', retry)
      }
      else if (retry) {
        enqueueWrite(time, 'heartbeat', retry)
      }
      else if (canAutoResume && !done && time > 0 && (remote.duration === undefined || remote.duration - time > 5)) {
        callbacks.onFreshTimeChange?.(time)
      }
    }
    catch (error) {
      if (currentRevision !== revision)
        return
      if (error instanceof Core.Drive115Error && error.action === 'relogin')
        clearHistoryAccount()
      else
        setState({ kind: 'failed', pickCode, revision: currentRevision })
      throw error
    }
    finally {
      readingLock?.release()
    }
  }

  function handleRestored(seconds: number): void {
    clearSeekTimer()
    clearPauseConfirmTimer()
    const normalized = normalizeSeconds(seconds)
    const now = Date.now()

    if (state.kind === 'protected' || state.kind === 'active') {
      const previousTime = state.kind === 'protected' ? state.remoteTime : state.lastSyncedTime
      setState({
        kind: 'active',
        pickCode: state.pickCode,
        revision: state.revision,
        lastSyncedTime: normalized ?? previousTime,
        pendingTime: null,
        lastHeartbeatAt: now,
      })
    }
  }

  function handleTimeupdate(time: number): void {
    const sec = normalizeSeconds(time)
    if (sec === null)
      return

    clearPauseConfirmTimer()

    // 浏览器可能先发目标位置的 timeupdate，再发 seeked，保留拖动前的位置供比较。
    if ((state.kind === 'loading' || state.kind === 'protected') && state.seeking)
      return
    if (state.kind === 'loading') {
      setState({ ...state, lastObservedTime: time })
      return
    }
    if (state.kind === 'protected') {
      let watchedSeconds = state.watchedSeconds
      if (state.lastObservedTime !== null) {
        const delta = time - state.lastObservedTime
        if (delta > 0 && delta <= 5)
          watchedSeconds += delta
      }

      if (watchedSeconds >= PROTECT_UNLOCK_WATCH_SECONDS) {
        const now = Date.now()
        const pickCode = state.pickCode
        const remoteTime = state.remoteTime
        setState({
          kind: 'active',
          pickCode,
          revision: state.revision,
          lastSyncedTime: remoteTime,
          pendingTime: sec,
          lastHeartbeatAt: now,
        })
        if (isDirtyTime(sec, remoteTime, URGENT_MIN_DELTA_SEC))
          enqueueWrite(sec, 'heartbeat')
        return
      }

      setState({
        ...state,
        watchedSeconds,
        lastObservedTime: time,
      })
      return
    }

    if (state.kind !== 'active')
      return

    const now = Date.now()
    const nextState: Extract<HistorySessionState, { kind: 'active' }> = {
      ...state,
      pendingTime: sec,
    }
    setState(nextState)

    if (
      now - nextState.lastHeartbeatAt >= HEARTBEAT_INTERVAL_MS
      && isDirtyTime(sec, nextState.lastSyncedTime, HEARTBEAT_MIN_DELTA_SEC)
    ) {
      setState({ ...nextState, lastHeartbeatAt: now })
      enqueueWrite(sec, 'heartbeat')
    }
  }

  function handleSeeking(): void {
    clearSeekTimer()
    clearPauseConfirmTimer()
    if (state.kind === 'loading')
      setState({ ...state, seeking: true, selection: undefined })
    else if (state.kind === 'protected')
      setState({ ...state, seeking: true })
  }

  function handleSeek(time: number): void {
    const sec = normalizeSeconds(time)
    if (sec === null)
      return

    clearPauseConfirmTimer()
    clearSeekTimer()

    if (state.kind === 'loading' || state.kind === 'protected') {
      const isGenuineJump = state.lastObservedTime === null
        ? sec > 2
        : Math.abs(time - state.lastObservedTime) > 2
      if (state.kind === 'loading') {
        const selection = isGenuineJump && sec > 2 ? { time: sec, paused: false } : undefined
        setState({ ...state, seeking: false, lastObservedTime: time, selection })
        return
      }
      if (!isGenuineJump) {
        setState({ ...state, seeking: false, lastObservedTime: time })
        return
      }

      setState({
        kind: 'active',
        pickCode: state.pickCode,
        revision: state.revision,
        lastSyncedTime: state.remoteTime,
        pendingTime: sec,
        lastHeartbeatAt: Date.now(),
      })
      scheduleSeekWrite()
      return
    }

    if (state.kind !== 'active')
      return

    setState({ ...state, pendingTime: sec })
    scheduleSeekWrite()
  }

  function handlePause(time: number): void {
    const sec = normalizeSeconds(time)
    if (sec === null)
      return
    if (state.kind === 'loading' && state.selection) {
      setState({ ...state, selection: { time: sec > 2 ? sec : state.selection.time, paused: true } })
      return
    }
    if (state.kind !== 'active')
      return

    setState({ ...state, pendingTime: sec })
    clearPauseConfirmTimer()
    pauseConfirmTimer = setTimeout(() => {
      pauseConfirmTimer = undefined
      triggerDeferredWrite()
    }, PAUSE_CONFIRM_MS)
  }

  function handleEnded(durationOrTime: number): void {
    if (!Number.isFinite(durationOrTime) || durationOrTime <= 0)
      return
    const sec = Math.floor(durationOrTime)

    if (state.kind === 'protected') {
      setState({
        kind: 'active',
        pickCode: state.pickCode,
        revision: state.revision,
        lastSyncedTime: state.remoteTime,
        pendingTime: sec,
        lastHeartbeatAt: Date.now(),
      }, true)
    }
    else if (state.kind === 'active') {
      setState({ ...state, pendingTime: sec }, true)
    }
    else {
      return
    }

    clearSeekTimer()
    clearPauseConfirmTimer()
    flush('ended')
  }

  return {
    getState: () => state,
    getLastTime: () => lastTime,
    isInitialized: () => state.kind === 'protected' || state.kind === 'active',
    fetch,
    clear,
    flush,
    handleTimeupdate,
    handleSeeking,
    handleSeek,
    handlePause,
    handleEnded,
    handleRestored,
  }
}

const pendingFlushes = new WeakSet<HistoryAccount>()
let pendingFlushTimer: ReturnType<typeof setTimeout> | undefined

function clearPendingFlushTimer() {
  clearTimeout(pendingFlushTimer)
  pendingFlushTimer = undefined
}

export async function flushPendingHistories(): Promise<void> {
  if (!hasPendingHistories())
    return
  const account = await verifyHistoryAccount()
  if (!account || account.signal.aborted || pendingFlushes.has(account))
    return

  const { uid, signal } = account
  clearPendingFlushTimer()
  pendingFlushes.add(account)
  try {
    for (const entry of listPendingHistories(uid)) {
      if (historyPrivacy(account).hidden(entry)) {
        removePendingIfIdMatches(uid, entry)
        continue
      }
      if (signal.aborted || readSyncState(account).cooldownUntil > Date.now())
        return
      const delay = writeDelay(account, false)
      if (delay > 0) {
        pendingFlushTimer = setTimeout(() => {
          if (!signal.aborted)
            void flushPendingHistories()
        }, delay)
        return
      }
      const lock = await tryAcquireHistoryWriteLock(account, entry.pickCode)
      if (!lock)
        continue
      try {
        const playback = { account, pickCode: entry.pickCode, base: entry.base }
        await deliver({ playback, entry, urgent: false, retry: true }, false, lock.held)
      }
      finally {
        lock.release()
      }
    }
  }
  finally {
    pendingFlushes.delete(account)
  }
}

export function startPendingHistoryBootSync(): () => void {
  function onOnline() {
    void flushPendingHistories()
  }
  function onFocus() {
    if (historyAccount.value)
      void verifyHistoryAccount()
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('online', onOnline)
    window.addEventListener('focus', onFocus)
    window.addEventListener('storage', onHistoryStorage)
  }
  void flushPendingHistories()

  return () => {
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('storage', onHistoryStorage)
    }
    clearPendingFlushTimer()
  }
}
