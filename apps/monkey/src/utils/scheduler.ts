/** 排队中的任务可直接撤销，执行中的任务在自身结束后才归还并发名额。 */
export function createScheduler(maxConcurrent: number) {
  if (!Number.isSafeInteger(maxConcurrent) || maxConcurrent < 1)
    throw new RangeError('并发数必须为正整数')

  const pending = new Map<() => void, (() => boolean) | undefined>()
  let running = 0

  return function schedule<T>(execute: () => Promise<T>, signal: AbortSignal, background?: () => boolean): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      signal.throwIfAborted()

      function cancel() {
        pending.delete(start)
        reject(signal.reason)
      }

      async function start() {
        pending.delete(start)
        signal.removeEventListener('abort', cancel)
        running++
        try {
          resolve(await execute())
        }
        catch (error) {
          reject(error)
        }
        finally {
          running--
          const next = [...pending].find(([, deferred]) => !deferred?.())?.[0] ?? pending.keys().next().value
          next?.()
        }
      }

      if (running < maxConcurrent) {
        void start()
      }
      else {
        pending.set(start, background)
        signal.addEventListener('abort', cancel, { once: true })
      }
    })
  }
}
