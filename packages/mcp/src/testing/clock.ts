import type { SessionFormat } from '@115master/node-runtime/sessionStore'
import type { RequestClock, RequestControlOptions } from '../runtime/requestControl.ts'
import { clearImmediate as nativeClearImmediate, setImmediate as nativeSetImmediate } from 'node:timers'
import { RequestControl } from '../runtime/requestControl.ts'
import { Session } from '../session.ts'

export function createVirtualClock(initialNow?: number): RequestClock {
  let offset = 0
  return {
    now: () => (initialNow ?? Date.now()) + offset,
    async sleep(ms, signal) {
      signal?.throwIfAborted()
      await new Promise<void>((resolve, reject) => {
        let timer: ReturnType<typeof nativeSetImmediate> | undefined
        const onAbort = () => {
          if (timer !== undefined)
            nativeClearImmediate(timer)
          reject(signal!.reason)
        }
        timer = nativeSetImmediate(() => {
          signal?.removeEventListener('abort', onAbort)
          resolve()
        })
        signal?.addEventListener('abort', onAbort, { once: true })
      })
      signal?.throwIfAborted()
      offset += ms
    },
  }
}

export function createTestControl(dataDir: string, clock = createVirtualClock(), options?: RequestControlOptions): RequestControl {
  return new RequestControl(dataDir, clock, options)
}

export function createTestSession(dataDir: string, format: SessionFormat = 'plain', clock = createVirtualClock(), options?: RequestControlOptions): Session {
  return new Session(dataDir, format, clock, options)
}
