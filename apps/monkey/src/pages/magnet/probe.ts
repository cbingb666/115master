import { randomUUID } from '@/utils/randomUUID'
import { buildMagnetProbeUri } from './protocol'

export const MAGNET_PROBE_CHANNEL = '115master:magnet-probe'
export const MAGNET_PROBE_STORAGE_KEY = '115Master_magnet_probe_ack'
export const MAGNET_PROBE_TIMEOUT_MS = 4000

export type MagnetProbeState
  = | { kind: 'unsupported' }
    | { kind: 'idle' }
    | { kind: 'probing', probeId: string }
    | { kind: 'active', checkedAt: number }
    | { kind: 'hijacked', checkedAt: number }
    | { kind: 'blocked', checkedAt: number }

export type MagnetProbeResult = Extract<MagnetProbeState, { kind: 'active' | 'hijacked' | 'blocked' }>

interface ProbeAckPayload {
  probeId: string
  ts: number
}

export interface RunMagnetProbeOptions {
  probeId?: string
  timeoutMs?: number
  signal?: AbortSignal
  /** 必须在同步用户手势上下文中调用，默认以新标签顶层导航触发无害磁力探针。 */
  trigger?: (uri: string) => void
}

function parseProbeAck(value: unknown): ProbeAckPayload | null {
  if (typeof value !== 'object' || value === null)
    return null
  const record = value as Record<string, unknown>
  if (typeof record.probeId !== 'string' || typeof record.ts !== 'number')
    return null
  return { probeId: record.probeId, ts: record.ts }
}

/** 默认使用顶层新标签链接点击，避免隐藏 iframe 被 Chromium 外部协议防滥用策略静默拦截。 */
function triggerTopLevelMagnetNavigation(uri: string): void {
  const anchor = document.createElement('a')
  anchor.href = uri
  anchor.target = '_blank'
  anchor.rel = 'noopener'
  anchor.style.display = 'none'
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
}

/** 中转页收到探针后立即通过 BroadcastChannel + localStorage 双通道广播回执。 */
export function respondToMagnetProbe(probeId: string): void {
  const payload: ProbeAckPayload = { probeId, ts: Date.now() }

  if (typeof BroadcastChannel === 'function') {
    try {
      const channel = new BroadcastChannel(MAGNET_PROBE_CHANNEL)
      channel.postMessage(payload)
      channel.close()
    }
    catch {}
  }

  try {
    const serialized = JSON.stringify(payload)
    window.localStorage.setItem(MAGNET_PROBE_STORAGE_KEY, serialized)
    window.localStorage.removeItem(MAGNET_PROBE_STORAGE_KEY)
  }
  catch {}
}

export interface MagnetProbeSession {
  probeId: string
  promise: Promise<MagnetProbeResult | null>
  cancel: () => void
}

/** 发起一次无害回环探测；必须在用户点击事件同步栈内调用以保留瞬时用户激活。 */
export function startMagnetProbe(options: RunMagnetProbeOptions = {}): MagnetProbeSession {
  const probeId = options.probeId ?? randomUUID()
  const timeoutMs = options.timeoutMs ?? MAGNET_PROBE_TIMEOUT_MS
  const uri = buildMagnetProbeUri(probeId)
  const trigger = options.trigger ?? triggerTopLevelMagnetNavigation

  let settled = false
  let lostFocus = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let channel: BroadcastChannel | undefined
  let resolvePromise: (result: MagnetProbeResult | null) => void = () => {}

  const promise = new Promise<MagnetProbeResult | null>((resolve) => {
    resolvePromise = resolve
  })

  function handleAck(raw: unknown) {
    const ack = parseProbeAck(raw)
    if (ack && ack.probeId === probeId)
      finish({ kind: 'active', checkedAt: Date.now() })
  }

  function onStorage(event: StorageEvent) {
    if (event.key !== MAGNET_PROBE_STORAGE_KEY || !event.newValue)
      return
    try {
      handleAck(JSON.parse(event.newValue))
    }
    catch {}
  }

  function onBlur() {
    lostFocus = true
  }

  function onVisibilityChange() {
    if (document.hidden)
      lostFocus = true
  }

  function cleanup() {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    if (channel) {
      try {
        channel.close()
      }
      catch {}
      channel = undefined
    }
    window.removeEventListener('storage', onStorage)
    window.removeEventListener('blur', onBlur)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    options.signal?.removeEventListener('abort', cancel)
  }

  function finish(result: MagnetProbeResult | null) {
    if (settled)
      return
    settled = true
    cleanup()
    resolvePromise(result)
  }

  function cancel() {
    finish(null)
  }

  if (options.signal?.aborted) {
    finish(null)
    return { probeId, promise, cancel }
  }

  if (typeof BroadcastChannel === 'function') {
    try {
      channel = new BroadcastChannel(MAGNET_PROBE_CHANNEL)
      channel.addEventListener('message', event => handleAck(event.data))
    }
    catch {}
  }

  window.addEventListener('storage', onStorage)
  window.addEventListener('blur', onBlur)
  document.addEventListener('visibilitychange', onVisibilityChange)
  options.signal?.addEventListener('abort', cancel, { once: true })

  timer = setTimeout(() => {
    finish({ kind: lostFocus ? 'hijacked' : 'blocked', checkedAt: Date.now() })
  }, timeoutMs)

  try {
    trigger(uri)
  }
  catch {
    finish({ kind: 'blocked', checkedAt: Date.now() })
  }

  return { probeId, promise, cancel }
}
