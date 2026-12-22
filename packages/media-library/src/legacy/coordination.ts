import type { LibraryBroadcastMessage, LibraryBroadcastPort, LibraryLockPort } from './types.ts'

export function getMediaLibraryChannelName(uid: string): string {
  return `115master-media-library-${uid}`
}

export function getMediaLibraryLockName(uid: string): string {
  return `media-library-bg-worker-${uid}`
}

interface BroadcastChannelLike {
  postMessage: (message: unknown) => void
  addEventListener: (type: 'message', listener: (event: { data: unknown }) => void) => void
  removeEventListener: (type: 'message', listener: (event: { data: unknown }) => void) => void
  close: () => void
}

interface LockManagerLike {
  request: (
    name: string,
    options: { mode?: 'exclusive' | 'shared', signal?: AbortSignal },
    callback: () => Promise<void> | void,
  ) => Promise<void>
}

export function createDefaultBroadcastPort(uid: string): LibraryBroadcastPort {
  const Ctor = (globalThis as { BroadcastChannel?: new (name: string) => BroadcastChannelLike }).BroadcastChannel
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

  const onMessage = (event: { data: unknown }) => {
    const data = event.data as LibraryBroadcastMessage | null
    if (!data || typeof data !== 'object' || data.uid !== uid)
      return
    for (const listener of listeners)
      listener(data)
  }
  channel.addEventListener('message', onMessage)

  return {
    postMessage(message) {
      try {
        channel.postMessage(message)
      }
      catch {
        // Ignore closed channel errors during teardown
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    close() {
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

export function createDefaultLockPort(): LibraryLockPort {
  const nav = (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator
  const locks = nav?.locks
  if (!locks || typeof locks.request !== 'function') {
    return {
      acquireLeader(_name, signal, onGranted) {
        if (signal.aborted)
          return () => {}
        const leaderController = new AbortController()
        const onAbort = () => leaderController.abort(signal.reason)
        signal.addEventListener('abort', onAbort, { once: true })
        void Promise.resolve(onGranted(leaderController.signal))
        return () => {
          signal.removeEventListener('abort', onAbort)
          leaderController.abort()
        }
      },
    }
  }

  return {
    acquireLeader(name, signal, onGranted) {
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
        name,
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
        requestController.abort()
        releaseController.abort()
      }
    },
  }
}

export interface LibraryCoordinator {
  readonly senderId: string
  readonly isLeader: () => boolean
  startLeaderElection: (signal: AbortSignal, onLeaderChange: (isLeader: boolean, leaderSignal?: AbortSignal) => void) => () => void
  broadcast: (payload: Omit<LibraryBroadcastMessage, 'uid' | 'senderId'>) => void
  subscribe: (listener: (message: LibraryBroadcastMessage) => void) => () => void
  dispose: () => void
}

export function createLibraryCoordinator(
  uid: string,
  options: { locks?: LibraryLockPort, broadcast?: LibraryBroadcastPort } = {},
): LibraryCoordinator {
  const senderId = `tab_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`
  const broadcastPort = options.broadcast ?? createDefaultBroadcastPort(uid)
  const lockPort = options.locks ?? createDefaultLockPort()
  let leader = false
  let releaseLock: (() => void) | undefined

  return {
    senderId,
    isLeader: () => leader,

    startLeaderElection(signal, onLeaderChange) {
      releaseLock?.()
      leader = false
      const lockName = getMediaLibraryLockName(uid)
      const acquire = lockPort.acquireLeader ?? createDefaultLockPort().acquireLeader!
      releaseLock = acquire(lockName, signal, (leaderSignal) => {
        if (leaderSignal.aborted)
          return
        leader = true
        onLeaderChange(true, leaderSignal)
        leaderSignal.addEventListener('abort', () => {
          if (leader) {
            leader = false
            onLeaderChange(false)
          }
        }, { once: true })
      })
      return () => {
        releaseLock?.()
        releaseLock = undefined
        if (leader) {
          leader = false
          onLeaderChange(false)
        }
      }
    },

    broadcast(payload) {
      broadcastPort.postMessage({
        ...payload,
        uid,
        senderId,
      })
    },

    subscribe(listener) {
      return broadcastPort.subscribe((message) => {
        if (message.senderId === senderId)
          return
        listener(message)
      })
    },

    dispose() {
      releaseLock?.()
      releaseLock = undefined
      leader = false
      broadcastPort.close()
    },
  }
}
