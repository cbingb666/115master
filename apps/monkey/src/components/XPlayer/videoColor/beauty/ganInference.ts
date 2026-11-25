import type { GanResidualInput, NormalizedBounds } from '../engine/types'
import type { GanReply, GanRequest } from './ganProtocol'
import GanWorker from './gan.worker?worker&inline'
import { ganPlaneSize, ganSize } from './ganProtocol'

export interface GanPrediction extends GanResidualInput {
  readonly inferenceMs: number
}

export interface GanInferenceClient {
  load: () => Promise<void>
  predict: (
    frame: CanvasImageSource,
    width: number,
    height: number,
    bounds: NormalizedBounds,
  ) => Promise<GanPrediction>
  dispose: () => void
}

type GanSuccess = Exclude<GanReply, { kind: 'error' }>

const loadTimeoutMs = 30_000
const predictionTimeoutMs = 1_000

export function createGanInference(): GanInferenceClient {
  let worker: Worker | undefined
  let crop: OffscreenCanvasRenderingContext2D | undefined
  let loading: Promise<void> | undefined
  let stopped: Error | undefined
  let pending: {
    resolve: (reply: GanSuccess) => void
    reject: (reason: Error) => void
    timer: ReturnType<typeof setTimeout>
  } | undefined

  function stop(error: Error) {
    if (stopped)
      return
    stopped = error
    worker?.terminate()
    worker = undefined
    crop = undefined
    if (pending) {
      clearTimeout(pending.timer)
      pending.reject(error)
      pending = undefined
    }
  }

  function getWorker() {
    if (worker)
      return worker
    worker = new GanWorker()
    worker.addEventListener('message', ({ data }: MessageEvent<GanReply>) => {
      if (data.kind === 'error') {
        stop(new Error(data.message))
        return
      }
      if (pending) {
        clearTimeout(pending.timer)
        pending.resolve(data)
        pending = undefined
      }
    })
    worker.addEventListener('error', event => stop(new Error(event.message || '无法运行 GAN 推理 Worker')))
    worker.addEventListener('messageerror', () => stop(new Error('无法读取 GAN 推理结果')))
    return worker
  }

  function request(data: GanRequest, transfer: Transferable[] = []) {
    return new Promise<GanSuccess>((resolve, reject) => {
      if (stopped)
        return reject(stopped)
      if (pending)
        return reject(new Error('GAN 推理正在进行'))
      const timeout = data.kind === 'load' ? loadTimeoutMs : predictionTimeoutMs
      const timer = setTimeout(() => stop(new Error('GAN 推理 Worker 响应超时')), timeout)
      pending = { resolve, reject, timer }
      try {
        getWorker().postMessage(data, transfer)
      }
      catch (error) {
        stop(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  function load() {
    if (stopped)
      return Promise.reject(stopped)
    if (typeof OffscreenCanvas === 'undefined')
      return Promise.reject(new Error('无法创建 GAN 脸部裁剪画布'))
    return loading ??= request({ kind: 'load' }).then((reply) => {
      if (reply.kind !== 'ready')
        throw new Error('GAN 推理 Worker 未确认模型加载')
    })
  }

  async function predict(
    frame: CanvasImageSource,
    width: number,
    height: number,
    bounds: NormalizedBounds,
  ): Promise<GanPrediction> {
    if (stopped)
      throw stopped
    if (typeof OffscreenCanvas === 'undefined')
      throw new Error('无法创建 GAN 脸部裁剪画布')
    const options = { alpha: false, willReadFrequently: true, colorSpace: 'srgb' } satisfies CanvasRenderingContext2DSettings
    const context = crop ?? new OffscreenCanvas(ganSize, ganSize).getContext('2d', options)
    if (!context)
      throw new Error('无法创建 GAN 脸部裁剪画布')
    crop = context

    const [left, top, right, bottom] = bounds
    const edge = Math.max(32, Math.max((right - left) * width, (bottom - top) * height) * 1.32)
    const x = (left + right) * width / 2 - edge / 2
    const y = (top + bottom) * height / 2 - edge / 2
    context.fillRect(0, 0, ganSize, ganSize)
    context.drawImage(frame, x, y, edge, edge, 0, 0, ganSize, ganSize)
    const { data: rgba } = context.getImageData(0, 0, ganSize, ganSize)
    const rgb = new Float32Array(3 * ganPlaneSize)
    for (let index = 0, offset = 0; index < ganPlaneSize; index++, offset += 4) {
      rgb[index] = rgba[offset] / 255
      rgb[index + ganPlaneSize] = rgba[offset + 1] / 255
      rgb[index + 2 * ganPlaneSize] = rgba[offset + 2] / 255
    }

    await load()
    if (stopped)
      throw stopped

    const reply = await request({ kind: 'predict', rgb }, [rgb.buffer])
    if (reply.kind !== 'correction')
      throw new Error('GAN 推理 Worker 未返回颜色残差')
    return { roi: [x, y, edge], rgbDeltas: reply.rgbDeltas, size: ganSize, inferenceMs: reply.inferenceMs }
  }

  return {
    load,
    predict,
    dispose: () => stop(new DOMException('GAN 推理已结束', 'AbortError')),
  }
}
