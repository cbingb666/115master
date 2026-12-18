import type { GifWorkerRequest, GifWorkerResponse } from './gif.worker.js'
import GifWorker from './gif.worker.js?worker&inline'
import { encodeGifFrames } from './gifEncoder.js'

export interface GifWorkerFrame {
  readonly rgba: Uint8ClampedArray
  readonly delayMs: number
}

export interface EncodeGifJob {
  readonly width: number
  readonly height: number
  readonly frames: readonly GifWorkerFrame[]
  readonly signal?: AbortSignal
  readonly onProgress?: (progress: number) => void
}

let nextJobId = 1

function createAbortError(): DOMException {
  return new DOMException('GIF 编码已取消', 'AbortError')
}

function encodeOnMainThread(job: EncodeGifJob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    if (job.signal?.aborted) {
      reject(createAbortError())
      return
    }
    globalThis.setTimeout(() => {
      try {
        const bytes = encodeGifFrames({
          width: job.width,
          height: job.height,
          frames: job.frames,
          onProgress: job.onProgress,
          isCancelled: () => Boolean(job.signal?.aborted),
        })
        resolve(bytes)
      }
      catch (error) {
        reject(error)
      }
    }, 0)
  })
}

/** 优先在独立 Web Worker 内编码 GIF，环境不支持 Worker 时回退主线程。 */
export function encodeGifInWorker(job: EncodeGifJob): Promise<Uint8Array> {
  if (job.signal?.aborted)
    return Promise.reject(createAbortError())

  if (typeof Worker === 'undefined')
    return encodeOnMainThread(job)

  let worker: Worker
  try {
    worker = new GifWorker()
  }
  catch {
    return encodeOnMainThread(job)
  }

  const jobId = nextJobId++

  return new Promise<Uint8Array>((resolve, reject) => {
    let settled = false

    function onAbort() {
      try {
        worker.postMessage({ kind: 'cancel', id: jobId } satisfies GifWorkerRequest)
      }
      catch {}
      fail(createAbortError())
    }

    function cleanup() {
      job.signal?.removeEventListener('abort', onAbort)
      worker.onmessage = null
      worker.onerror = null
      worker.onmessageerror = null
      worker.terminate()
    }

    function fail(error: unknown) {
      if (settled)
        return
      settled = true
      cleanup()
      reject(error)
    }

    job.signal?.addEventListener('abort', onAbort, { once: true })

    worker.onmessage = ({ data }: MessageEvent<GifWorkerResponse>) => {
      if (settled || data.id !== jobId)
        return
      if (data.kind === 'progress') {
        job.onProgress?.(data.progress)
        return
      }
      if (data.kind === 'done') {
        settled = true
        cleanup()
        resolve(new Uint8Array(data.bytes))
        return
      }
      fail(data.aborted ? createAbortError() : new Error(data.message || 'GIF 编码失败'))
    }

    worker.onerror = (event) => {
      fail(new Error(event.message || 'GIF 编码 Worker 异常退出'))
    }

    worker.onmessageerror = () => {
      fail(new Error('无法读取 GIF 编码结果'))
    }

    const transfer: Transferable[] = []
    const payloadFrames = job.frames.map((frame) => {
      const buffer: ArrayBuffer = frame.rgba.buffer instanceof ArrayBuffer
        && frame.rgba.byteOffset === 0
        && frame.rgba.byteLength === frame.rgba.buffer.byteLength
        ? frame.rgba.buffer
        : new Uint8Array(frame.rgba).buffer
      transfer.push(buffer)
      return { rgba: buffer, delayMs: frame.delayMs }
    })

    try {
      worker.postMessage(
        {
          kind: 'encode',
          id: jobId,
          width: job.width,
          height: job.height,
          frames: payloadFrames,
        } satisfies GifWorkerRequest,
        transfer,
      )
    }
    catch (error) {
      fail(error)
    }
  })
}
