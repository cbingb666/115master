import { RequestControlError } from './requestControl.ts'

interface Pending {
  start: () => void
}

/** A bounded session transition queue. Cancelled work must never run later. */
export class SerialQueue {
  private active = false
  private readonly waiting: Pending[] = []

  run<T>(action: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted)
      return Promise.reject(signal.reason)
    if (this.active && this.waiting.length >= 20)
      return Promise.reject(new RequestControlError('TOOL_QUEUE_FULL', '工具等待队列已满', { action: 'retry', retryable: true }))

    return new Promise<T>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      function cleanup() {
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
      }
      const pending: Pending = { start: () => {} }
      const remove = (error: unknown) => {
        const index = this.waiting.indexOf(pending)
        if (index < 0)
          return
        this.waiting.splice(index, 1)
        cleanup()
        reject(error)
      }
      function abort() {
        remove(signal?.reason)
      }
      pending.start = () => {
        cleanup()
        this.active = true
        void (async () => {
          try {
            signal?.throwIfAborted()
            resolve(await action())
          }
          catch (error) {
            reject(error)
          }
          finally {
            this.active = false
            this.waiting.shift()?.start()
          }
        })()
      }
      if (!this.active) {
        pending.start()
        return
      }
      this.waiting.push(pending)
      signal?.addEventListener('abort', abort, { once: true })
      timer = setTimeout(() => remove(new RequestControlError('TOOL_QUEUE_TIMEOUT', '工具排队已超时', { action: 'retry', retryable: true })), 30000)
    })
  }
}
