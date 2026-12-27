import { githubCdnUrl } from '@115master/shared/cdn'
import { fastestDetWasm } from './fastestDetWasm'
import { personBoxes, posterPosition } from './position'

const size = 224
const model = (import.meta.env.DEV && import.meta.env.VITE_LOCAL_PERSON_MODEL) || githubCdnUrl({
  owner: 'dog-qiuqiu',
  repo: 'FastestDet',
  ref: '50473cd155cb088aa4a99e64ff6a4b3c24fa07e1',
  path: 'example/ncnn/FastestDet.bin',
})

async function initialize() {
  const canvas = new OffscreenCanvas(size, size)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context)
    throw new Error('无法读取封面')
  const bytes = Uint8Array.from(atob(fastestDetWasm), byte => byte.charCodeAt(0))
  const { instance } = await WebAssembly.instantiate(bytes)
  const { memory, binary, input, run } = instance.exports
  if (!(memory instanceof WebAssembly.Memory) || typeof binary !== 'function' || typeof input !== 'function' || typeof run !== 'function')
    throw new TypeError('检测器不可用')

  /** 仅请求固定版本的公开权重，不携带当前页面或图片信息。 */
  const response = await fetch(model, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    cache: 'force-cache',
    integrity: 'sha256-ug1dpx2fAXn0XHhft8BGUfZR8qnq/U4KvldXG/safgw=',
  })
  const weights = await response.arrayBuffer()
  if (!response.ok || weights.byteLength !== 489260)
    throw new Error('无法加载权重')
  new Uint8Array(memory.buffer, binary(), weights.byteLength).set(new Uint8Array(weights))
  const pixels = new Uint8Array(memory.buffer, input(), size * size * 4)
  return async (blob: Blob, aspect: number) => {
    const image = await createImageBitmap(blob, { resizeWidth: size, resizeHeight: size, resizeQuality: 'high' })
    try {
      context.clearRect(0, 0, size, size)
      context.drawImage(image, 0, 0)
      pixels.set(context.getImageData(0, 0, size, size).data)
    }
    finally {
      image.close()
    }
    const grid = new Float32Array(memory.buffer, run(), 14 * 14 * 85)
    return posterPosition(personBoxes(grid), aspect)
  }
}

let detector: Awaited<ReturnType<typeof initialize>> | undefined
globalThis.onmessage = async ({ data }: MessageEvent<{ blob: Blob, aspect: number }>) => {
  try {
    detector ??= await initialize()
    globalThis.postMessage(await detector(data.blob, data.aspect))
  }
  catch {
    globalThis.postMessage(detector ? 'unreadable' : 'unavailable')
  }
}
