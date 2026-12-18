import { encodeGifFrames } from './gifEncoder.js'

export interface GifWorkerEncodeRequest {
  readonly kind: 'encode'
  readonly id: number
  readonly width: number
  readonly height: number
  readonly frames: ReadonlyArray<{
    readonly rgba: ArrayBuffer
    readonly delayMs: number
  }>
}

export interface GifWorkerCancelRequest {
  readonly kind: 'cancel'
  readonly id: number
}

export type GifWorkerRequest = GifWorkerEncodeRequest | GifWorkerCancelRequest

export type GifWorkerResponse
  = | { readonly kind: 'progress', readonly id: number, readonly progress: number }
    | { readonly kind: 'done', readonly id: number, readonly bytes: ArrayBuffer }
    | { readonly kind: 'error', readonly id: number, readonly message: string, readonly aborted?: boolean }

const cancelledIds = new Set<number>()

globalThis.addEventListener('message', ({ data }: MessageEvent<GifWorkerRequest>) => {
  if (data.kind === 'cancel') {
    cancelledIds.add(data.id)
    return
  }

  const { id, width, height, frames } = data
  try {
    const encoded = encodeGifFrames({
      width,
      height,
      frames: frames.map(frame => ({
        rgba: new Uint8Array(frame.rgba),
        delayMs: frame.delayMs,
      })),
      onProgress(progress) {
        globalThis.postMessage({ kind: 'progress', id, progress } satisfies GifWorkerResponse)
      },
      isCancelled: () => cancelledIds.has(id),
    })

    const buffer = encoded.buffer instanceof ArrayBuffer && encoded.byteOffset === 0 && encoded.byteLength === encoded.buffer.byteLength
      ? encoded.buffer
      : encoded.slice().buffer

    globalThis.postMessage(
      { kind: 'done', id, bytes: buffer } satisfies GifWorkerResponse,
      { transfer: [buffer] },
    )
  }
  catch (error) {
    const aborted = error instanceof DOMException && error.name === 'AbortError'
    globalThis.postMessage({
      kind: 'error',
      id,
      message: error instanceof Error ? error.message : String(error),
      aborted,
    } satisfies GifWorkerResponse)
  }
  finally {
    cancelledIds.delete(id)
  }
})
