import type { Api } from '@115master/drive115'
import { Core } from '@115master/drive115'
import { getMemberFlowPolicy } from '@115master/movie-source'
import { watch } from 'vue'
import { drive115, handleDrive115Error } from '@/utils/drive115Instance'
import { historyAccount, historySessionSignal } from './historyAccount'

type RequestMode = 'playback' | 'preview' | 'prefetch' | 'background'
type IsolationDomain = 'drive115:playback' | 'drive115:background'

interface SourceRequest<T> {
  controller: AbortController
  result: Promise<T>
  keepAlive: boolean
  playback: boolean
  isolationGroup: IsolationDomain
  users: number
}

const CACHE_TTL = 60_000
const CACHE_SIZE = 12
const PREFETCH_INTERVAL = 5_000
const REQUEST_TIMEOUT = 12_000
const RATE_BACKOFF = 60_000
const COOLDOWN_KEY = '115_master_video_source_cooldown_until'

let nextPrefetch = 0
let prefetchRunning = false
let cooldownUntil = 0
let backgroundCooldownUntil = 0
let authPause: { until: number, error: Core.Drive115Error } | undefined

function isolationGroupForMode(mode: RequestMode): IsolationDomain {
  return mode === 'background' ? 'drive115:background' : 'drive115:playback'
}

function readPlaybackCooldown() {
  try {
    const saved = Number(localStorage.getItem(COOLDOWN_KEY))
    return Math.max(cooldownUntil, Number.isFinite(saved) ? saved : 0)
  }
  catch {
    return cooldownUntil
  }
}

function recordCooldown(error: Core.Drive115Error, isolationGroup: IsolationDomain) {
  if (error.code !== Core.Drive115ErrorCode.RateLimited)
    return
  if (isolationGroup === 'drive115:background') {
    const policy = getMemberFlowPolicy('drive115:oshash')
    const [minClamp, maxClamp] = policy.circuitBreaker.retryAfterClampMs
    const raw = error.retryAfterMs ?? policy.circuitBreaker.baseCooldownMs
    const clamped = Math.min(maxClamp, Math.max(minClamp, Math.round(raw)))
    backgroundCooldownUntil = Math.max(backgroundCooldownUntil, Date.now() + clamped)
    return
  }
  cooldownUntil = Math.max(readPlaybackCooldown(), Date.now() + Math.max(error.retryAfterMs ?? 0, RATE_BACKOFF))
  try {
    localStorage.setItem(COOLDOWN_KEY, String(cooldownUntil))
  }
  catch {}
}

function pendingCooldown(isolationGroup: IsolationDomain = 'drive115:playback') {
  const until = isolationGroup === 'drive115:background' ? backgroundCooldownUntil : readPlaybackCooldown()
  const remaining = until - Date.now()
  if (remaining > 0) {
    return new Core.Drive115Error('视频片源请求过于频繁，请稍后再试', Core.Drive115ErrorCode.RateLimited, {
      retryAfterMs: remaining,
      retryable: true,
    })
  }
}

function join<T>(request: SourceRequest<T>, signal: AbortSignal | undefined) {
  if (!signal)
    return request.result

  request.users++
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      if (--request.users === 0 && !request.keepAlive)
        request.controller.abort(signal.reason)
      reject(signal.reason)
    }
    const release = () => {
      signal.removeEventListener('abort', abort)
      request.users--
    }
    signal.addEventListener('abort', abort, { once: true })
    void request.result.then((value) => {
      if (!signal.aborted) {
        release()
        resolve(value)
      }
    }, (error: unknown) => {
      if (!signal.aborted) {
        release()
        reject(error)
      }
    })
  })
}

function createSourceRequests<T>(
  run: (pickCode: string, request: SourceRequest<T>) => Promise<T>,
  expiration: (value: T, now: number) => number,
) {
  const requests = new Map<string, SourceRequest<T>>()
  const backgroundRequests = new Map<string, SourceRequest<T>>()
  const cache = new Map<string, { value: T, expiresAt: number }>()
  let opening: { pickCode: string, result: Promise<T>, expiresAt: number } | undefined

  function prepareOpen(pickCode: string) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new DOMException('获取视频片源超时', 'TimeoutError')), REQUEST_TIMEOUT)
    const result = get(pickCode, 'playback', controller.signal).finally(() => clearTimeout(timer))
    opening = { pickCode, result, expiresAt: Date.now() + REQUEST_TIMEOUT }
    void result.catch(() => {})
  }

  function takeOpen(pickCode: string) {
    if (opening?.pickCode !== pickCode)
      return
    const pending = opening
    opening = undefined
    if (pending.expiresAt > Date.now())
      return pending.result
  }

  function get(pickCode: string, mode: 'preview', signal: AbortSignal, load: (signal: AbortSignal) => Promise<T>): Promise<T>
  function get(pickCode: string, mode: 'playback' | 'preview' | 'background', signal?: AbortSignal): Promise<T>
  function get(pickCode: string, mode: 'prefetch', signal?: AbortSignal): Promise<T | undefined>
  async function get(pickCode: string, mode: RequestMode, signal?: AbortSignal, load?: (signal: AbortSignal) => Promise<T>) {
    signal?.throwIfAborted()
    const now = Date.now()
    const cached = cache.get(pickCode)
    if (cached && cached.expiresAt > now)
      return cached.value

    const isolationGroup = isolationGroupForMode(mode)
    const isBackground = isolationGroup === 'drive115:background'
    const existingForeground = requests.get(pickCode)
    if (existingForeground && !existingForeground.controller.signal.aborted) {
      if (!isBackground) {
        existingForeground.playback ||= mode === 'playback'
        existingForeground.keepAlive ||= !signal
      }
      return join(existingForeground, signal)
    }

    if (isBackground) {
      const existingBg = backgroundRequests.get(pickCode)
      if (existingBg && !existingBg.controller.signal.aborted)
        return join(existingBg, signal)
    }

    const cooldown = pendingCooldown(isolationGroup)
    if (cooldown)
      throw cooldown
    if (!isBackground && mode !== 'playback' && authPause && now < authPause.until)
      throw authPause.error
    const prefetch = mode === 'prefetch'
    if (prefetch) {
      if (prefetchRunning || now < nextPrefetch)
        return
      prefetchRunning = true
      nextPrefetch = now + PREFETCH_INTERVAL
    }

    const bucket = isBackground ? backgroundRequests : requests
    const controller = new AbortController()
    const keepAlive = !isBackground && (prefetch || !signal)
    const timeout = keepAlive
      ? setTimeout(() => controller.abort(new DOMException('获取视频片源超时', 'TimeoutError')), REQUEST_TIMEOUT)
      : undefined
    const request: SourceRequest<T> = {
      controller,
      keepAlive,
      playback: mode === 'playback',
      isolationGroup,
      users: 0,
      result: Promise.resolve().then(async () => {
        controller.signal.throwIfAborted()
        const value = load ? await load(controller.signal) : await run(pickCode, request)
        controller.signal.throwIfAborted()
        const completedAt = Date.now()
        const expiresAt = expiration(value, completedAt)
        if (expiresAt > completedAt && bucket.get(pickCode) === request) {
          cache.delete(pickCode)
          cache.set(pickCode, { value, expiresAt })
          const oldest = cache.keys().next().value
          if (cache.size > CACHE_SIZE && oldest !== undefined)
            cache.delete(oldest)
        }
        return value
      }).catch((cause: unknown) => {
        if (bucket.get(pickCode) !== request)
          throw cause
        const error = Core.toDrive115Error(cause)
        recordCooldown(error, isolationGroup)
        if (!isBackground && (error.action === 'relogin' || error.action === 'verify')) {
          authPause = { until: Date.now() + RATE_BACKOFF, error }
          cache.clear()
          if (request.playback && !controller.signal.aborted)
            handleDrive115Error(Core.toResult(error))
        }
        throw cause
      }).finally(() => {
        clearTimeout(timeout)
        if (bucket.get(pickCode) === request) {
          bucket.delete(pickCode)
          if (prefetch)
            prefetchRunning = false
        }
      }),
    }
    bucket.set(pickCode, request)
    return join(request, signal)
  }

  function clear(cancel = true) {
    if (cancel) {
      for (const request of requests.values())
        request.controller.abort()
      for (const request of backgroundRequests.values())
        request.controller.abort()
    }
    requests.clear()
    backgroundRequests.clear()
    cache.clear()
    opening = undefined
  }

  return { get, prepareOpen, takeOpen, clear, invalidate: (pickCode: string) => cache.delete(pickCode) }
}

const silent = { silentGlobalError: true }

export const originalSourceRequests = createSourceRequests<Api.VideoApi.Model.DownloadResult>(
  async (pickCode, request) => {
    const { signal } = request.controller
    try {
      return await drive115.video.getFileDownloadUrl(pickCode, signal, { ...silent, allowFallback: false })
    }
    catch (cause) {
      const error = Core.toDrive115Error(cause)
      if (!request.playback || signal.aborted || pendingCooldown()
        || error.code === Core.Drive115ErrorCode.RateLimited || error.action === 'relogin' || error.action === 'verify') {
        throw cause
      }
      return drive115.video.webApiFilesDownload(pickCode, signal, silent)
    }
  },
  ({ url }, now) => url.url
    ? Math.min(now + CACHE_TTL, Number(url.auth_cookie?.expire) * 1000 || Infinity)
    : now,
)

export const hlsSourceRequests = createSourceRequests<Api.VideoApi.Model.M3u8Item[]>(
  (pickCode, { controller }) => drive115.video.getM3u8(pickCode, controller.signal, silent),
  (list, now) => list.length ? now + CACHE_TTL : now,
)

export function clearVideoSourceRequests(cancel = true) {
  originalSourceRequests.clear(cancel)
  hlsSourceRequests.clear(cancel)
  authPause = undefined
  prefetchRunning = false
  backgroundCooldownUntil = 0
}

watch(() => historyAccount.value?.signal ?? historySessionSignal.value, () => clearVideoSourceRequests(), { flush: 'sync' })
watch(historyAccount, (account, previous) => {
  if (account && !previous)
    clearVideoSourceRequests(false)
}, { flush: 'sync' })
