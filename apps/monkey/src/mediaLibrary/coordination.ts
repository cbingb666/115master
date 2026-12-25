import type { LeaderGuardPort } from '@115master/file-index'
import type { HostLibraryErrorInfo, LibraryIndexPhase } from './types'

export interface LibraryBroadcastMessage {
  type: 'record-updated' | 'state-changed' | 'policy-updated' | 'cleared' | 'retry-requested'
  uid: string
  senderId: string
  fileUid?: string
  mediaKey?: string
  policyVersion?: number
  /** 仅由正在执行索引同步的标签页附带，避免其他标签页把「尚未同步」误判为已就绪 */
  syncing?: boolean
  /** 全量索引对账完成后广播权威总量已确定，供其他标签页同步 totalKnown */
  totalKnown?: boolean
  /** 同步错误（含类型、说明与不可用目录）；null 表示已恢复并清除其他标签页的错误态 */
  error?: HostLibraryErrorInfo | null
  /** 发起同步标签页的索引阶段，随错误/恢复一起同步 */
  indexPhase?: LibraryIndexPhase
}

export interface LibraryBroadcastPort {
  postMessage: (message: LibraryBroadcastMessage) => void
  subscribe: (listener: (message: LibraryBroadcastMessage) => void) => () => void
  close: () => void
}

export interface BroadcastChannelLike {
  postMessage: (message: unknown) => void
  addEventListener: (type: 'message', listener: (event: { data: unknown }) => void) => void
  removeEventListener: (type: 'message', listener: (event: { data: unknown }) => void) => void
  close: () => void
}

export interface LockManagerLike {
  request: (
    name: string,
    options: { mode?: 'exclusive' | 'shared', signal?: AbortSignal },
    callback: () => Promise<void> | void,
  ) => Promise<void>
}

export function getMediaLibraryChannelName(uid: string): string {
  return `115master-media-library-${uid}`
}

export function getMediaLibraryLockName(uid: string): string {
  return `115master-media-library-writer-${uid}`
}

export function getFileIndexLockName(uid: string): string {
  return `115master-file-index-writer-${uid}`
}

export function createBrowserBroadcastPort(
  uid: string,
  ChannelCtor?: new (name: string) => BroadcastChannelLike,
): LibraryBroadcastPort {
  const Ctor = ChannelCtor ?? (globalThis as { BroadcastChannel?: new (name: string) => BroadcastChannelLike }).BroadcastChannel
  if (!Ctor) {
    return {
      postMessage() {},
      subscribe() {
        return () => {}
      },
      close() {},
    }
  }

  const channel = new Ctor(getMediaLibraryChannelName(uid))
  const listeners = new Set<(message: LibraryBroadcastMessage) => void>()
  let closed = false

  const onMessage = (event: { data: unknown }) => {
    const data = event.data as LibraryBroadcastMessage | null
    if (!data || typeof data !== 'object' || data.uid !== uid)
      return
    for (const listener of [...listeners])
      listener(data)
  }
  channel.addEventListener('message', onMessage)

  return {
    postMessage(message) {
      if (closed)
        return
      try {
        channel.postMessage(message)
      }
      catch {
        // Ignore closed channel errors during teardown
      }
    },
    subscribe(listener) {
      if (closed)
        return () => {}
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    close() {
      if (closed)
        return
      closed = true
      channel.removeEventListener('message', onMessage)
      listeners.clear()
      try {
        channel.close()
      }
      catch {
        // Ignore
      }
    },
  }
}

export function createBrowserLeaderGuard(locksOverride?: LockManagerLike | null): LeaderGuardPort {
  const locks = locksOverride !== undefined
    ? locksOverride
    : (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator?.locks

  if (!locks || typeof locks.request !== 'function') {
    return {
      acquireLeader(_lockKey, signal, onGranted) {
        if (signal.aborted)
          return () => {}
        const leaderController = new AbortController()
        const onAbort = () => leaderController.abort(signal.reason)
        signal.addEventListener('abort', onAbort, { once: true })
        void Promise.resolve(onGranted(leaderController.signal))
        return () => {
          signal.removeEventListener('abort', onAbort)
          if (!leaderController.signal.aborted)
            leaderController.abort()
        }
      },
    }
  }

  return {
    acquireLeader(lockKey, signal, onGranted) {
      const releaseController = new AbortController()
      const requestController = new AbortController()
      const onParentAbort = () => {
        requestController.abort(signal.reason)
        releaseController.abort(signal.reason)
      }
      if (signal.aborted) {
        onParentAbort()
        return () => {}
      }
      signal.addEventListener('abort', onParentAbort, { once: true })

      void locks.request(
        lockKey,
        { mode: 'exclusive', signal: requestController.signal },
        async () => {
          if (releaseController.signal.aborted)
            return
          await onGranted(releaseController.signal)
          if (!releaseController.signal.aborted) {
            await new Promise<void>((resolve) => {
              releaseController.signal.addEventListener('abort', () => resolve(), { once: true })
            })
          }
        },
      ).catch(() => {
        // Lock request aborted on dispose or account switch
      })

      return () => {
        signal.removeEventListener('abort', onParentAbort)
        if (!requestController.signal.aborted)
          requestController.abort()
        if (!releaseController.signal.aborted)
          releaseController.abort()
      }
    },
  }
}

export interface BrowserMediaLibraryCoordinator {
  readonly uid: string
  readonly senderId: string
  readonly fileIndexLockKey: string
  readonly mediaLibraryLockKey: string
  readonly leaderGuard: LeaderGuardPort
  broadcast: (payload: Omit<LibraryBroadcastMessage, 'uid' | 'senderId'>) => void
  subscribe: (listener: (message: LibraryBroadcastMessage) => void) => () => void
  dispose: () => void
}

/**
 * 浏览器多标签页写协调器（按账号隔离 `navigator.locks` + `BroadcastChannel`）：
 * - 对外提供 `LeaderGuardPort` 供 `FileIndexEngine` 与 `MediaLibraryEngine` 共同防并发写冲突
 * - 任一标签写完记录/状态/策略/清空后广播，通知其余只读标签即时刷新快照
 * - `dispose()` 释放全部在途锁并关闭频道，确保切号与卸载零泄漏
 */
export function createBrowserMediaLibraryCoordinator(
  uid: string,
  options: {
    locks?: LeaderGuardPort | LockManagerLike | null
    broadcast?: LibraryBroadcastPort
    channelCtor?: new (name: string) => BroadcastChannelLike
  } = {},
): BrowserMediaLibraryCoordinator {
  const senderId = `tab_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`
  const broadcastPort = options.broadcast ?? createBrowserBroadcastPort(uid, options.channelCtor)
  const baseGuard: LeaderGuardPort = options.locks && 'acquireLeader' in options.locks
    ? options.locks
    : createBrowserLeaderGuard(options.locks)

  const activeReleases = new Set<() => void>()
  let disposed = false

  const leaderGuard: LeaderGuardPort = {
    acquireLeader(lockKey, signal, onGranted) {
      if (disposed || signal.aborted)
        return () => {}
      let released = false
      const innerRelease = baseGuard.acquireLeader(lockKey, signal, onGranted)
      const wrappedRelease = () => {
        if (released)
          return
        released = true
        activeReleases.delete(wrappedRelease)
        innerRelease()
      }
      activeReleases.add(wrappedRelease)
      return wrappedRelease
    },
  }

  return {
    uid,
    senderId,
    fileIndexLockKey: getFileIndexLockName(uid),
    mediaLibraryLockKey: getMediaLibraryLockName(uid),
    leaderGuard,

    broadcast(payload) {
      if (disposed)
        return
      broadcastPort.postMessage({
        ...payload,
        uid,
        senderId,
      })
    },

    subscribe(listener) {
      if (disposed)
        return () => {}
      return broadcastPort.subscribe((message) => {
        if (message.senderId === senderId)
          return
        listener(message)
      })
    },

    dispose() {
      if (disposed)
        return
      disposed = true
      for (const release of [...activeReleases]) {
        try {
          release()
        }
        catch {
          // Ignore release error on teardown
        }
      }
      activeReleases.clear()
      broadcastPort.close()
    },
  }
}
