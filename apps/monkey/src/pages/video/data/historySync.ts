import { Core } from '@115master/drive115'
import { drive115 } from '@/utils/drive115Instance'
import {
  clearAuthCooldown,
  getPendingHistory,
  listPendingHistories,
  readSyncState,
  recordWriteFailed,
  recordWriteStarted,
  recordWriteSucceeded,
  removePendingHistory,
  resolveInitialHistory,
  upsertPendingHistory,
} from './historyStore'

export const HEARTBEAT_INTERVAL_MS = 30_000
export const HEARTBEAT_MIN_DELTA_SEC = 5
export const MIN_WRITE_INTERVAL_MS = 5_000
export const SEEK_DEBOUNCE_MS = 1_500
export const PAUSE_CONFIRM_MS = 1_000
export const PROTECT_UNLOCK_WATCH_SECONDS = 15
export const URGENT_MIN_DELTA_SEC = 1

export type HistorySessionState
  = | { readonly kind: 'idle' }
    | { readonly kind: 'loading', readonly pickCode: string, readonly revision: number }
    | { readonly kind: 'failed', readonly pickCode: string, readonly revision: number }
    | {
      readonly kind: 'protected'
      readonly pickCode: string
      readonly revision: number
      readonly remoteTime: number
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

export interface HistorySyncCallbacks {
  readonly onStateChange?: (state: HistorySessionState) => void
  readonly onLastTimeChange?: (lastTime: number) => void
}

export interface HistorySyncController {
  readonly getState: () => HistorySessionState
  readonly getLastTime: () => number
  readonly isInitialized: () => boolean
  readonly fetch: (pickCode: string) => Promise<void>
  readonly clear: () => void
  readonly flush: (reason: ImmediateFlushReason) => void
  readonly handleTimeupdate: (time: number) => void
  readonly handleSeeking: () => void
  readonly handleSeek: (time: number) => void
  readonly handlePause: (time: number) => void
  readonly handleEnded: (durationOrTime: number) => void
  readonly handleRestored: (seconds: number) => void
}

interface WriteJob {
  readonly pickCode: string
  readonly time: number
  readonly urgent: boolean
}

const activePickCodeCounts = new Map<string, number>()

function retainActivePickCode(pickCode: string): void {
  if (!pickCode)
    return
  activePickCodeCounts.set(pickCode, (activePickCodeCounts.get(pickCode) ?? 0) + 1)
}

function releaseActivePickCode(pickCode: string): void {
  if (!pickCode)
    return
  const count = activePickCodeCounts.get(pickCode) ?? 0
  if (count <= 1)
    activePickCodeCounts.delete(pickCode)
  else
    activePickCodeCounts.set(pickCode, count - 1)
}

function isActivePickCode(pickCode: string): boolean {
  return (activePickCodeCounts.get(pickCode) ?? 0) > 0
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

async function postHistoryUpdate(
  pickCode: string,
  time: number,
  options: { readonly keepalive?: boolean } = {},
): Promise<void> {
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
      ...(options.keepalive ? { keepalive: true } : {}),
      silentGlobalError: true,
    },
  )
  if (res?.state === false) {
    throw new Core.Drive115Error(
      res.message || '更新播放历史失败',
      Core.Drive115ErrorCode.Unknown,
      { retryable: true },
    )
  }
}

export function createHistorySyncController(
  callbacks: HistorySyncCallbacks = {},
): HistorySyncController {
  let revision = 0
  let state: HistorySessionState = { kind: 'idle' }
  let lastTime = 0
  let registeredPickCode = ''
  let inFlightJob: (WriteJob & { sentAt: number }) | null = null
  const latestWrites = new Map<string, WriteJob>()
  let inFlightKeepalive: { readonly pickCode: string, readonly time: number } | null = null
  const queuedWrites = new Map<string, WriteJob>()
  let seekTimer: ReturnType<typeof setTimeout> | undefined
  let pauseConfirmTimer: ReturnType<typeof setTimeout> | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined

  function setState(next: HistorySessionState): void {
    state = next
    callbacks.onStateChange?.(next)
  }

  function setLastTime(next: number): void {
    if (lastTime === next)
      return
    lastTime = next
    callbacks.onLastTimeChange?.(next)
  }

  function updateRegisteredPickCode(nextPickCode: string): void {
    if (registeredPickCode === nextPickCode)
      return
    if (registeredPickCode)
      releaseActivePickCode(registeredPickCode)
    registeredPickCode = nextPickCode
    if (registeredPickCode)
      retainActivePickCode(registeredPickCode)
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

  function queueJob(job: WriteJob): void {
    const existing = queuedWrites.get(job.pickCode)
    queuedWrites.set(job.pickCode, {
      pickCode: job.pickCode,
      time: job.time,
      urgent: (existing?.urgent ?? false) || job.urgent,
    })
  }

  function scheduleDrain(delayMs: number): void {
    clearRetryTimer()
    retryTimer = setTimeout(() => {
      retryTimer = undefined
      drainQueuedWrites()
    }, Math.max(0, delayMs))
  }

  function pickNextQueuedJob(): WriteJob | undefined {
    for (const job of queuedWrites.values()) {
      if (job.urgent)
        return job
    }
    return queuedWrites.values().next().value
  }

  function isCurrentActivePickCode(pickCode: string): boolean {
    return state.kind === 'active' && state.pickCode === pickCode
  }

  function completeWriteSuccess(job: WriteJob, sentAt: number): void {
    if (latestWrites.get(job.pickCode) !== job)
      return
    latestWrites.delete(job.pickCode)
    const doneAt = Date.now()
    recordWriteSucceeded(doneAt)
    removePendingHistory(job.pickCode, doneAt, sentAt)
    if (isCurrentActivePickCode(job.pickCode) && state.kind === 'active') {
      setState({
        ...state,
        lastSyncedTime: job.time,
        lastHeartbeatAt: doneAt,
      })
    }
  }

  function completeWriteFailure(
    job: WriteJob,
    sentAt: number,
    error: unknown,
    scheduleCooldownRetry: boolean,
  ): void {
    if (latestWrites.get(job.pickCode) !== job)
      return
    latestWrites.delete(job.pickCode)
    const failAt = Date.now()
    upsertPendingHistory({ pickCode: job.pickCode, time: job.time, updatedAt: sentAt }, failAt)
    const { state: failedSyncState } = recordWriteFailed(error, failAt)
    if (scheduleCooldownRetry && isCurrentActivePickCode(job.pickCode) && state.kind === 'active') {
      const latestTime = state.pendingTime ?? job.time
      if (!queuedWrites.has(job.pickCode)) {
        queuedWrites.set(job.pickCode, {
          pickCode: job.pickCode,
          time: latestTime,
          urgent: false,
        })
      }
      scheduleDrain(failedSyncState.cooldownUntil - failAt)
    }
  }

  function drainQueuedWrites(): void {
    if (inFlightJob !== null || queuedWrites.size === 0)
      return

    while (queuedWrites.size > 0) {
      const next = pickNextQueuedJob()
      if (!next)
        return

      const isCurrentActive = isCurrentActivePickCode(next.pickCode)
      if (!isCurrentActive && isActivePickCode(next.pickCode)) {
        queuedWrites.delete(next.pickCode)
        continue
      }

      if (
        isCurrentActive
        && state.kind === 'active'
        && state.lastSyncedTime === next.time
        && !getPendingHistory(next.pickCode)
      ) {
        queuedWrites.delete(next.pickCode)
        continue
      }

      const now = Date.now()
      const syncState = readSyncState()
      if (syncState.cooldownUntil > now) {
        upsertPendingHistory({ pickCode: next.pickCode, time: next.time, updatedAt: now }, now)
        if (!isCurrentActive) {
          queuedWrites.delete(next.pickCode)
          continue
        }
        scheduleDrain(syncState.cooldownUntil - now)
        return
      }

      if (!next.urgent && syncState.lastWriteAt > 0 && now - syncState.lastWriteAt < MIN_WRITE_INTERVAL_MS) {
        scheduleDrain(MIN_WRITE_INTERVAL_MS - (now - syncState.lastWriteAt))
        return
      }

      queuedWrites.delete(next.pickCode)
      if (queuedWrites.size === 0)
        clearRetryTimer()
      void runSingleFlight(next)
      return
    }
  }

  async function runSingleFlight(job: WriteJob): Promise<void> {
    const sentAt = Date.now()
    inFlightJob = { ...job, sentAt }
    latestWrites.set(job.pickCode, job)
    recordWriteStarted(sentAt)

    try {
      await postHistoryUpdate(job.pickCode, job.time)
      completeWriteSuccess(job, sentAt)
    }
    catch (error) {
      completeWriteFailure(job, sentAt, error, true)
    }
    finally {
      inFlightJob = null
      drainQueuedWrites()
    }
  }

  function sendKeepaliveWrite(job: WriteJob, scheduleCooldownRetry: boolean): void {
    if (inFlightKeepalive && inFlightKeepalive.pickCode === job.pickCode && inFlightKeepalive.time === job.time)
      return

    const now = Date.now()
    upsertPendingHistory({ pickCode: job.pickCode, time: job.time, updatedAt: now }, now)
    queuedWrites.delete(job.pickCode)
    if (queuedWrites.size === 0)
      clearRetryTimer()

    const syncState = readSyncState()
    if (syncState.cooldownUntil > now) {
      if (scheduleCooldownRetry && isCurrentActivePickCode(job.pickCode)) {
        queueJob({ pickCode: job.pickCode, time: job.time, urgent: false })
        scheduleDrain(syncState.cooldownUntil - now)
      }
      return
    }

    const sentAt = now
    const token = { pickCode: job.pickCode, time: job.time }
    inFlightKeepalive = token
    latestWrites.set(job.pickCode, job)
    recordWriteStarted(sentAt)
    void postHistoryUpdate(job.pickCode, job.time, { keepalive: true }).then(
      () => {
        if (inFlightKeepalive === token)
          inFlightKeepalive = null
        completeWriteSuccess(job, sentAt)
      },
      (error) => {
        if (inFlightKeepalive === token)
          inFlightKeepalive = null
        completeWriteFailure(job, sentAt, error, scheduleCooldownRetry)
      },
    )
  }

  function enqueueWrite(
    job: WriteJob,
    options: { readonly keepalive?: boolean, readonly scheduleCooldownRetry?: boolean } = {},
  ): void {
    if (options.keepalive) {
      sendKeepaliveWrite(job, options.scheduleCooldownRetry ?? true)
      return
    }

    if (inFlightJob !== null) {
      if (inFlightJob.pickCode === job.pickCode && inFlightJob.time === job.time && !queuedWrites.has(job.pickCode))
        return
      queueJob(job)
      return
    }

    const now = Date.now()
    const syncState = readSyncState()
    if (syncState.cooldownUntil > now) {
      upsertPendingHistory({ pickCode: job.pickCode, time: job.time, updatedAt: now }, now)
      if (isCurrentActivePickCode(job.pickCode)) {
        queueJob({ pickCode: job.pickCode, time: job.time, urgent: false })
        scheduleDrain(syncState.cooldownUntil - now)
      }
      return
    }

    if (!job.urgent && syncState.lastWriteAt > 0 && now - syncState.lastWriteAt < MIN_WRITE_INTERVAL_MS) {
      queueJob(job)
      scheduleDrain(MIN_WRITE_INTERVAL_MS - (now - syncState.lastWriteAt))
      return
    }

    queuedWrites.delete(job.pickCode)
    if (queuedWrites.size === 0)
      clearRetryTimer()
    void runSingleFlight(job)
  }

  function triggerDeferredWrite(): void {
    if (state.kind !== 'active' || state.pendingTime === null)
      return
    if (!isDirtyTime(state.pendingTime, state.lastSyncedTime, URGENT_MIN_DELTA_SEC))
      return
    const now = Date.now()
    const pickCode = state.pickCode
    const time = state.pendingTime
    setState({ ...state, lastHeartbeatAt: now })
    enqueueWrite({ pickCode, time, urgent: false })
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
    if (!isDirtyTime(state.pendingTime, state.lastSyncedTime, URGENT_MIN_DELTA_SEC))
      return

    clearSeekTimer()
    clearPauseConfirmTimer()
    const pickCode = state.pickCode
    const time = state.pendingTime
    const keepalive = reason === 'hidden' || reason === 'pagehide'
    setState({ ...state, lastHeartbeatAt: Date.now() })
    // 同值心跳仍在写入时，切后台先落盘，关页仍用 keepalive 保底。
    if (reason === 'hidden' && inFlightJob?.pickCode === pickCode && inFlightJob.time === time && !queuedWrites.has(pickCode)) {
      upsertPendingHistory({ pickCode, time, updatedAt: inFlightJob.sentAt })
      return
    }
    enqueueWrite(
      { pickCode, time, urgent: true },
      { keepalive, scheduleCooldownRetry: reason !== 'pagehide' },
    )
  }

  function resetSession(nextPickCode: string): number {
    flush('leave')
    clearSeekTimer()
    clearPauseConfirmTimer()
    if (inFlightJob === null) {
      clearRetryTimer()
      queuedWrites.clear()
    }
    revision += 1
    updateRegisteredPickCode(nextPickCode)
    setLastTime(0)
    return revision
  }

  function clear(): void {
    resetSession('')
    setState({ kind: 'idle' })
  }

  async function fetch(pickCode: string): Promise<void> {
    const currentRevision = resetSession(pickCode)
    setState({ kind: 'loading', pickCode, revision: currentRevision })

    try {
      const res = await drive115.file.getFilesHistory({
        fetch: 'one',
        pick_code: pickCode,
        share_id: '0',
        category: '1',
      })
      if (currentRevision !== revision)
        return

      if (res?.state === false) {
        throw new Core.Drive115Error(
          res.message || '获取播放历史失败',
          Core.Drive115ErrorCode.Unknown,
          { retryable: true },
        )
      }

      const now = Date.now()
      clearAuthCooldown()
      const remoteTime = Number(res.data?.time ?? 0)
      const addTimeSec = Number(res.data?.add_time ?? 0)
      const pending = getPendingHistory(pickCode, now)
      const resolved = resolveInitialHistory({ time: remoteTime, addTimeSec }, pending)

      if (!resolved.shouldSyncPending && pending)
        removePendingHistory(pickCode, now)

      setLastTime(resolved.lastTime)

      if (resolved.lastTime > 0) {
        setState({
          kind: 'protected',
          pickCode,
          revision: currentRevision,
          remoteTime: resolved.lastTime,
          watchedSeconds: 0,
          lastObservedTime: null,
        })
        if (resolved.shouldSyncPending)
          enqueueWrite({ pickCode, time: resolved.lastTime, urgent: false })
      }
      else {
        setState({
          kind: 'active',
          pickCode,
          revision: currentRevision,
          lastSyncedTime: 0,
          pendingTime: null,
          lastHeartbeatAt: now,
        })
        const sanitizedRemote = Number.isFinite(remoteTime) && remoteTime >= 0 ? Math.floor(remoteTime) : 0
        if (resolved.shouldSyncPending && sanitizedRemote !== 0)
          enqueueWrite({ pickCode, time: 0, urgent: false })
      }
    }
    catch (error) {
      if (currentRevision === revision)
        setState({ kind: 'failed', pickCode, revision: currentRevision })
      throw error
    }
  }

  function handleRestored(seconds: number): void {
    clearSeekTimer()
    clearPauseConfirmTimer()
    const normalized = normalizeSeconds(seconds)
    const now = Date.now()

    if (state.kind === 'protected') {
      const hasPending = getPendingHistory(state.pickCode, now) !== undefined
      const restoredTime = normalized ?? state.remoteTime
      setState({
        kind: 'active',
        pickCode: state.pickCode,
        revision: state.revision,
        lastSyncedTime: hasPending ? null : restoredTime,
        pendingTime: hasPending ? restoredTime : null,
        lastHeartbeatAt: now,
      })
      return
    }

    if (state.kind === 'active') {
      const hasPending = getPendingHistory(state.pickCode, now) !== undefined
      const restoredTime = normalized ?? state.lastSyncedTime
      if (!hasPending) {
        const queued = queuedWrites.get(state.pickCode)
        if (queued && !queued.urgent && queued.time === restoredTime) {
          queuedWrites.delete(state.pickCode)
          if (queuedWrites.size === 0)
            clearRetryTimer()
        }
      }
      setState({
        ...state,
        lastSyncedTime: hasPending ? state.lastSyncedTime : restoredTime,
        pendingTime: hasPending ? (restoredTime ?? state.pendingTime) : null,
        lastHeartbeatAt: now,
      })
    }
  }

  function handleTimeupdate(time: number): void {
    const sec = normalizeSeconds(time)
    if (sec === null)
      return

    clearPauseConfirmTimer()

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
          enqueueWrite({ pickCode, time: sec, urgent: false })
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
      enqueueWrite({ pickCode: nextState.pickCode, time: sec, urgent: false })
    }
  }

  function handleSeeking(): void {
    clearSeekTimer()
    clearPauseConfirmTimer()
  }

  function handleSeek(time: number): void {
    const sec = normalizeSeconds(time)
    if (sec === null)
      return

    clearPauseConfirmTimer()
    clearSeekTimer()

    if (state.kind === 'protected') {
      const isGenuineJump = state.lastObservedTime === null
        ? sec > 2
        : Math.abs(time - state.lastObservedTime) > 2
      if (!isGenuineJump) {
        setState({ ...state, lastObservedTime: time })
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
    if (state.kind !== 'active')
      return
    const sec = normalizeSeconds(time)
    if (sec === null)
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
      })
    }
    else if (state.kind === 'active') {
      setState({ ...state, pendingTime: sec })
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

let pendingFlushInFlight = false
let pendingFlushTimer: ReturnType<typeof setTimeout> | undefined

function clearPendingFlushTimer(): void {
  if (pendingFlushTimer !== undefined) {
    clearTimeout(pendingFlushTimer)
    pendingFlushTimer = undefined
  }
}

export function flushPendingHistories(): Promise<void> {
  if (pendingFlushInFlight)
    return Promise.resolve()

  clearPendingFlushTimer()
  const now = Date.now()
  const syncState = readSyncState()
  if (syncState.cooldownUntil > now)
    return Promise.resolve()

  const candidates = listPendingHistories(now).filter(entry => !isActivePickCode(entry.pickCode))
  const next = candidates[0]
  if (!next)
    return Promise.resolve()

  if (syncState.lastWriteAt > 0 && now - syncState.lastWriteAt < MIN_WRITE_INTERVAL_MS) {
    const delay = MIN_WRITE_INTERVAL_MS - (now - syncState.lastWriteAt)
    pendingFlushTimer = setTimeout(() => {
      pendingFlushTimer = undefined
      void flushPendingHistories()
    }, delay)
    return Promise.resolve()
  }

  pendingFlushInFlight = true
  const sentAt = now
  recordWriteStarted(sentAt)

  return postHistoryUpdate(next.pickCode, next.time).then(
    () => {
      const doneAt = Date.now()
      recordWriteSucceeded(doneAt)
      removePendingHistory(next.pickCode, doneAt, Math.max(sentAt, next.updatedAt))
      pendingFlushInFlight = false

      const remaining = listPendingHistories(doneAt).filter(entry => !isActivePickCode(entry.pickCode))
      if (remaining.length > 0) {
        const latestSyncState = readSyncState()
        if (latestSyncState.cooldownUntil <= doneAt) {
          const delay = Math.max(0, MIN_WRITE_INTERVAL_MS - (doneAt - latestSyncState.lastWriteAt))
          pendingFlushTimer = setTimeout(() => {
            pendingFlushTimer = undefined
            void flushPendingHistories()
          }, delay)
        }
      }
    },
    (error) => {
      recordWriteFailed(error, Date.now())
      pendingFlushInFlight = false
    },
  )
}

export function startPendingHistoryBootSync(): () => void {
  const onOnline = () => {
    void flushPendingHistories()
  }
  if (typeof window !== 'undefined')
    window.addEventListener('online', onOnline)

  void flushPendingHistories()

  return () => {
    if (typeof window !== 'undefined')
      window.removeEventListener('online', onOnline)
    clearPendingFlushTimer()
  }
}
