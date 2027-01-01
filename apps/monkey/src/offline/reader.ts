import ReadWorker from './read.worker?worker&inline'

interface Request {
  resolve: (rows: unknown[][]) => void
  reject: (error: Error) => void
}

/** Each generation owns one lazy reader. Cancelling one request leaves its peers running. */
export function createReader(index: File, data: File) {
  let worker: Worker | undefined
  let next = 0
  const pending = new Map<number, Request>()
  function close() {
    worker?.terminate()
    worker = undefined
    for (const request of pending.values())
      request.reject(new Error('离线资料读取中断'))
    pending.clear()
  }
  async function lookupMany(keys: string[], signal: AbortSignal) {
    signal.throwIfAborted()
    const id = next++
    const files = worker ? {} : { index, data }
    if (!worker) {
      worker = new ReadWorker()
      worker.onerror = close
      worker.onmessageerror = close
      worker.onmessage = ({ data }) => {
        const entry = pending.get(data.id)
        if (data.error)
          entry?.reject(new Error('离线资料损坏'))
        else
          entry?.resolve(data.rows)
      }
    }
    const abort = () => pending.get(id)?.reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    try {
      return await new Promise<unknown[][]>((resolve, reject) => {
        pending.set(id, { resolve, reject })
        worker!.postMessage({ ...files, id, keys })
      })
    }
    finally {
      signal.removeEventListener('abort', abort)
      pending.delete(id)
      if (signal.aborted && !pending.size)
        close()
    }
  }
  return { close, lookupMany }
}
