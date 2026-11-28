import type { InferenceSession } from 'onnxruntime-web/wasm'
import type { GanReply, GanRequest } from './ganProtocol'
import { npmCdnModule, npmCdnUrl } from '@/constants/cdn'
import { createCdnModuleLoader } from '@/utils/cdn'
import modelUrl from './gan256.onnx?url&inline'
import { ganPlaneSize, ganSize } from './ganProtocol'

type OnnxRuntime = typeof import('onnxruntime-web/wasm')
type GanCorrection = Omit<Extract<GanReply, { kind: 'correction' }>, 'kind'>

const rgbShape = [1, 3, ganSize, ganSize]
const onnxRuntimePackage = 'onnxruntime-web'
const loadOnnxRuntime = createCdnModuleLoader<OnnxRuntime>({
  source: npmCdnModule(onnxRuntimePackage, 'dist/ort.wasm.min.mjs'),
  local: import.meta.env.DEV ? () => import('onnxruntime-web/wasm') : undefined,
})

async function runInference(
  Tensor: OnnxRuntime['Tensor'],
  session: InferenceSession,
  rgb: Float32Array,
): Promise<GanCorrection> {
  const input = new Tensor('float32', rgb, rgbShape)
  try {
    const start = performance.now()
    const { delta_rgb: delta } = await session.run({ rgb: input }, ['delta_rgb'])
    const inferenceMs = performance.now() - start
    try {
      const data = delta?.data
      if (!(data instanceof Float32Array) || delta.dims.length !== rgbShape.length
        || rgbShape.some((size, axis) => delta.dims[axis] !== size)) {
        throw new Error('GAN 模型未输出预期尺寸的颜色残差')
      }
      const rgbDeltas = new Float32Array(data.length)
      for (let index = 0, offset = 0; index < ganPlaneSize; index++, offset += 3) {
        const red = data[index]
        const green = data[index + ganPlaneSize]
        const blue = data[index + 2 * ganPlaneSize]
        if (!Number.isFinite(red) || !Number.isFinite(green) || !Number.isFinite(blue))
          throw new Error('GAN 模型输出了无效的颜色残差')
        rgbDeltas[offset] = red
        rgbDeltas[offset + 1] = green
        rgbDeltas[offset + 2] = blue
      }
      return { rgbDeltas, inferenceMs }
    }
    finally {
      delta?.dispose()
    }
  }
  finally {
    input.dispose()
  }
}

async function createPredictor(): Promise<(rgb: Float32Array) => Promise<GanCorrection>> {
  const { env, InferenceSession, Tensor } = await loadOnnxRuntime()
  env.wasm.wasmPaths = npmCdnUrl(onnxRuntimePackage, 'dist/')
  env.wasm.numThreads = 4
  const base64 = modelUrl.slice(modelUrl.indexOf(',') + 1)
  const weights = Uint8Array.from(atob(base64), character => character.charCodeAt(0))
  const session = await InferenceSession.create(weights, { executionProviders: ['wasm'] })
  function predict(rgb: Float32Array): Promise<GanCorrection> {
    return runInference(Tensor, session, rgb)
  }

  try {
    await predict(new Float32Array(3 * ganPlaneSize))
    return predict
  }
  catch (error) {
    await session.release()
    throw error
  }
}

let predictorPromise: ReturnType<typeof createPredictor> | undefined

globalThis.addEventListener('message', async ({ data }: MessageEvent<GanRequest>) => {
  try {
    if (data.kind === 'load') {
      await (predictorPromise ??= createPredictor())
      globalThis.postMessage({ kind: 'ready' } satisfies GanReply)
      return
    }
    if (!predictorPromise)
      throw new Error('GAN 模型尚未加载')
    const predict = await predictorPromise
    const { rgbDeltas, inferenceMs } = await predict(data.rgb)
    globalThis.postMessage({ kind: 'correction', rgbDeltas, inferenceMs } satisfies GanReply, { transfer: [rgbDeltas.buffer] })
  }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    globalThis.postMessage({ kind: 'error', message } satisfies GanReply)
  }
})
