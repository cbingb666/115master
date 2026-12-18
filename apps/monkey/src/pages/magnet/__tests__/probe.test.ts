// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MAGNET_PROBE_CHANNEL,
  MAGNET_PROBE_STORAGE_KEY,
  respondToMagnetProbe,
  startMagnetProbe,
} from '../probe'

class FakeBroadcastChannel {
  static channels = new Map<string, Set<FakeBroadcastChannel>>()
  private listeners = new Set<(event: MessageEvent) => void>()

  constructor(readonly name: string) {
    let set = FakeBroadcastChannel.channels.get(name)
    if (!set) {
      set = new Set()
      FakeBroadcastChannel.channels.set(name, set)
    }
    set.add(this)
  }

  addEventListener(type: string, listener: (event: MessageEvent) => void) {
    if (type === 'message')
      this.listeners.add(listener)
  }

  postMessage(data: unknown) {
    const peers = FakeBroadcastChannel.channels.get(this.name) ?? new Set()
    for (const peer of peers) {
      if (peer === this)
        continue
      const event = new MessageEvent('message', { data })
      for (const listener of peer.listeners)
        listener(event)
    }
  }

  close() {
    this.listeners.clear()
    FakeBroadcastChannel.channels.get(this.name)?.delete(this)
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  FakeBroadcastChannel.channels.clear()
  vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('magnet loopback probe', () => {
  it('resolves active when matching ack arrives via BroadcastChannel and ignores mismatched ids', async () => {
    const triggered: string[] = []
    const session = startMagnetProbe({
      probeId: '11111111-1111-4111-8111-111111111111',
      timeoutMs: 4000,
      trigger: uri => triggered.push(uri),
    })

    expect(triggered).toHaveLength(1)
    expect(triggered[0]).toContain('x.115master_probe=11111111-1111-4111-8111-111111111111')
    expect(triggered[0]).not.toContain('xt=')

    // Unrelated probe id must not settle the active probe.
    respondToMagnetProbe('22222222-2222-4222-8222-222222222222')
    vi.advanceTimersByTime(500)

    respondToMagnetProbe('11111111-1111-4111-8111-111111111111')
    const result = await session.promise
    expect(result?.kind).toBe('active')
    expect(FakeBroadcastChannel.channels.get(MAGNET_PROBE_CHANNEL)?.size ?? 0).toBe(0)
  })

  it('falls back to localStorage storage event when BroadcastChannel is unavailable', async () => {
    vi.stubGlobal('BroadcastChannel', undefined)
    const session = startMagnetProbe({
      probeId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      timeoutMs: 4000,
      trigger: () => {},
    })

    window.dispatchEvent(new StorageEvent('storage', {
      key: MAGNET_PROBE_STORAGE_KEY,
      newValue: JSON.stringify({ probeId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', ts: Date.now() }),
    }))

    const result = await session.promise
    expect(result?.kind).toBe('active')
  })

  it('classifies timeout with window blur as hijacked', async () => {
    const session = startMagnetProbe({
      probeId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      timeoutMs: 4000,
      trigger: () => {
        window.dispatchEvent(new Event('blur'))
      },
    })

    vi.advanceTimersByTime(4000)
    const result = await session.promise
    expect(result?.kind).toBe('hijacked')
  })

  it('classifies timeout with document hidden visibilitychange as hijacked', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    const session = startMagnetProbe({
      probeId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      timeoutMs: 4000,
      trigger: () => {
        document.dispatchEvent(new Event('visibilitychange'))
      },
    })

    vi.advanceTimersByTime(4000)
    const result = await session.promise
    expect(result?.kind).toBe('hijacked')
    hidden.mockRestore()
  })

  it('classifies timeout without focus loss as blocked', async () => {
    const session = startMagnetProbe({
      probeId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      timeoutMs: 4000,
      trigger: () => {},
    })

    vi.advanceTimersByTime(4000)
    const result = await session.promise
    expect(result?.kind).toBe('blocked')
  })

  it('returns null and cleans up when cancelled or aborted', async () => {
    const controller = new AbortController()
    const session = startMagnetProbe({
      probeId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      timeoutMs: 4000,
      signal: controller.signal,
      trigger: () => {},
    })

    controller.abort()
    const result = await session.promise
    expect(result).toBeNull()
    expect(FakeBroadcastChannel.channels.get(MAGNET_PROBE_CHANNEL)?.size ?? 0).toBe(0)
  })
})
