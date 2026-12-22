// @vitest-environment jsdom
import type { BroadcastChannelLike, LockManagerLike } from '../coordination'
import { describe, expect, it, vi } from 'vitest'
import {
  createBrowserLeaderGuard,
  createBrowserMediaLibraryCoordinator,
  getFileIndexLockName,
  getMediaLibraryChannelName,
  getMediaLibraryLockName,
} from '../coordination'

function createFakeBroadcastBus() {
  const channels = new Map<string, Set<FakeChannel>>()

  class FakeChannel implements BroadcastChannelLike {
    readonly listeners = new Set<(event: { data: unknown }) => void>()
    closed = false

    constructor(readonly name: string) {
      let set = channels.get(name)
      if (!set) {
        set = new Set()
        channels.set(name, set)
      }
      set.add(this)
    }

    postMessage(message: unknown) {
      if (this.closed)
        throw new Error('Channel is closed')
      for (const peer of channels.get(this.name) ?? []) {
        if (peer === this || peer.closed)
          continue
        for (const listener of [...peer.listeners])
          listener({ data: message })
      }
    }

    addEventListener(_type: 'message', listener: (event: { data: unknown }) => void) {
      this.listeners.add(listener)
    }

    removeEventListener(_type: 'message', listener: (event: { data: unknown }) => void) {
      this.listeners.delete(listener)
    }

    close() {
      this.closed = true
      this.listeners.clear()
      channels.get(this.name)?.delete(this)
    }
  }

  return {
    ChannelCtor: FakeChannel,
    getActiveCount: (name: string) => channels.get(name)?.size ?? 0,
  }
}

function createFakeLockManager(): LockManagerLike & { activeHolders: Map<string, number> } {
  interface Waiter {
    signal?: AbortSignal
    onAbort?: () => void
    callback: () => Promise<void> | void
    resolve: () => void
    reject: (error: unknown) => void
  }

  const queues = new Map<string, Waiter[]>()
  const running = new Set<string>()
  const activeHolders = new Map<string, number>()

  function pump(name: string) {
    if (running.has(name))
      return
    const queue = queues.get(name)
    if (!queue || queue.length === 0)
      return
    while (queue.length > 0 && queue[0]!.signal?.aborted) {
      const skipped = queue.shift()!
      if (skipped.onAbort)
        skipped.signal?.removeEventListener('abort', skipped.onAbort)
      skipped.reject(skipped.signal?.reason ?? new DOMException('Aborted', 'AbortError'))
    }
    const next = queue.shift()
    if (!next)
      return
    if (next.onAbort)
      next.signal?.removeEventListener('abort', next.onAbort)
    running.add(name)
    activeHolders.set(name, (activeHolders.get(name) ?? 0) + 1)

    void Promise.resolve().then(() => next.callback()).then(
      () => {
        running.delete(name)
        activeHolders.set(name, Math.max(0, (activeHolders.get(name) ?? 1) - 1))
        next.resolve()
        pump(name)
      },
      (error) => {
        running.delete(name)
        activeHolders.set(name, Math.max(0, (activeHolders.get(name) ?? 1) - 1))
        next.reject(error)
        pump(name)
      },
    )
  }

  return {
    activeHolders,
    request(name, options, callback) {
      if (options.signal?.aborted)
        return Promise.reject(options.signal.reason ?? new DOMException('Aborted', 'AbortError'))
      return new Promise<void>((resolve, reject) => {
        let queue = queues.get(name)
        if (!queue) {
          queue = []
          queues.set(name, queue)
        }
        const waiter: Waiter = { signal: options.signal, callback, resolve, reject }
        if (options.signal) {
          waiter.onAbort = () => {
            const idx = queue!.indexOf(waiter)
            if (idx !== -1) {
              queue!.splice(idx, 1)
              reject(options.signal?.reason ?? new DOMException('Aborted', 'AbortError'))
            }
          }
          options.signal.addEventListener('abort', waiter.onAbort, { once: true })
        }
        queue.push(waiter)
        pump(name)
      })
    },
  }
}

describe('mediaLibrary browser coordination', () => {
  it('enforces single-tab exclusive leadership via navigator.locks and transfers on dispose', async () => {
    const locks = createFakeLockManager()
    const bus = createFakeBroadcastBus()
    const tabA = createBrowserMediaLibraryCoordinator('u100', { locks, channelCtor: bus.ChannelCtor })
    const tabB = createBrowserMediaLibraryCoordinator('u100', { locks, channelCtor: bus.ChannelCtor })

    expect(tabA.fileIndexLockKey).toBe(getFileIndexLockName('u100'))
    expect(tabA.mediaLibraryLockKey).toBe(getMediaLibraryLockName('u100'))
    expect(tabA.fileIndexLockKey).not.toBe(tabA.mediaLibraryLockKey)

    let tabALeader = false
    let tabBLeader = false
    const ctrlA = new AbortController()
    const ctrlB = new AbortController()

    tabA.leaderGuard.acquireLeader(tabA.mediaLibraryLockKey, ctrlA.signal, (leaderSignal) => {
      tabALeader = true
      leaderSignal.addEventListener('abort', () => {
        tabALeader = false
      }, { once: true })
    })
    tabB.leaderGuard.acquireLeader(tabB.mediaLibraryLockKey, ctrlB.signal, (leaderSignal) => {
      tabBLeader = true
      leaderSignal.addEventListener('abort', () => {
        tabBLeader = false
      }, { once: true })
    })

    await vi.waitFor(() => expect(tabALeader).toBe(true))
    expect(tabBLeader).toBe(false)
    expect(locks.activeHolders.get(tabA.mediaLibraryLockKey)).toBe(1)

    // 关闭 Tab A 后，锁立刻释放并由 Tab B 接管
    tabA.dispose()
    await vi.waitFor(() => expect(tabBLeader).toBe(true))
    expect(tabALeader).toBe(false)
    expect(locks.activeHolders.get(tabB.mediaLibraryLockKey)).toBe(1)

    tabB.dispose()
    await vi.waitFor(() => expect(locks.activeHolders.get(tabB.mediaLibraryLockKey)).toBe(0))
  })

  it('isolates BroadcastChannel notifications per uid, skips self, and closes channels cleanly on dispose', () => {
    const bus = createFakeBroadcastBus()
    const locks = createFakeLockManager()
    const tabA = createBrowserMediaLibraryCoordinator('u100', { locks, channelCtor: bus.ChannelCtor })
    const tabB = createBrowserMediaLibraryCoordinator('u100', { locks, channelCtor: bus.ChannelCtor })
    const otherAccount = createBrowserMediaLibraryCoordinator('u200', { locks, channelCtor: bus.ChannelCtor })

    expect(bus.getActiveCount(getMediaLibraryChannelName('u100'))).toBe(2)
    expect(bus.getActiveCount(getMediaLibraryChannelName('u200'))).toBe(1)

    const seenA = vi.fn()
    const seenB = vi.fn()
    const seenOther = vi.fn()
    tabA.subscribe(seenA)
    tabB.subscribe(seenB)
    otherAccount.subscribe(seenOther)

    tabA.broadcast({ type: 'record-updated', fileUid: '115:u100::200', mediaKey: 'douban:1' })

    expect(seenA).not.toHaveBeenCalled()
    expect(seenB).toHaveBeenCalledTimes(1)
    expect(seenB.mock.calls[0]![0]).toMatchObject({
      type: 'record-updated',
      uid: 'u100',
      fileUid: '115:u100::200',
      mediaKey: 'douban:1',
    })
    expect(seenOther).not.toHaveBeenCalled()

    tabA.dispose()
    tabB.dispose()
    otherAccount.dispose()
    expect(bus.getActiveCount(getMediaLibraryChannelName('u100'))).toBe(0)
    expect(bus.getActiveCount(getMediaLibraryChannelName('u200'))).toBe(0)

    // dispose 后再次广播不会抛错也不会投递
    tabA.broadcast({ type: 'cleared' })
    expect(seenB).toHaveBeenCalledTimes(1)
  })

  it('falls back to immediate pass-through when navigator.locks is unavailable', async () => {
    const guard = createBrowserLeaderGuard(null)
    const controller = new AbortController()
    let granted = false
    const release = guard.acquireLeader('test-lock', controller.signal, (leaderSignal) => {
      granted = true
      leaderSignal.addEventListener('abort', () => {
        granted = false
      }, { once: true })
    })
    expect(granted).toBe(true)
    release()
    expect(granted).toBe(false)
  })
})
