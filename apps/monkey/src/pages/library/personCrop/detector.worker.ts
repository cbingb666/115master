import { EXTERNAL_CDN_ASSETS, githubCdnUrl } from '@115master/shared/cdn'
import { fastestDetWasm } from './fastestDetWasm'
import { faceBoxes, faceCrop, faceProjection, personBoxes, posterPosition, scanCoverFaces } from './position'
import { yuNetWasm } from './yuNetWasm'

const size = 224
const faceModel = (import.meta.env.DEV ? import.meta.env.VITE_LOCAL_FACE_MODEL : undefined)
  ?? EXTERNAL_CDN_ASSETS.yuNetFaceModel
const personModel = (import.meta.env.DEV ? import.meta.env.VITE_LOCAL_PERSON_MODEL : undefined)
  ?? githubCdnUrl({
    owner: 'dog-qiuqiu',
    repo: 'FastestDet',
    ref: '50473cd155cb088aa4a99e64ff6a4b3c24fa07e1',
    path: 'example/ncnn/FastestDet.bin',
  })

async function loadDetector(wasm: string, model: string, length: number, integrity: string, outputLength: number) {
  if (!model)
    throw new Error('缺少本地模型权重')
  const bytes = Uint8Array.from(atob(wasm), byte => byte.charCodeAt(0))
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
    integrity,
  })
  const weights = await response.arrayBuffer()
  if (!response.ok || weights.byteLength !== length)
    throw new Error('无法加载权重')
  new Uint8Array(memory.buffer, binary(), length).set(new Uint8Array(weights))
  const pixels = new Uint8Array(memory.buffer, input(), size * size * 4)
  return (rgba: Uint8ClampedArray) => {
    pixels.set(rgba)
    return new Float32Array(memory.buffer, run(), outputLength)
  }
}

async function initialize() {
  const canvas = new OffscreenCanvas(size, size)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context)
    throw new Error('无法读取封面')

  const detectFaces = await loadDetector(
    yuNetWasm,
    faceModel,
    232589,
    'sha256-jyOD5N08+7RVPqhxgQf8BCMhDclk+fQoBgSATtJVL6Q=',
    6 * (28 ** 2 + 14 ** 2 + 7 ** 2),
  )
  let personDetector: ReturnType<typeof loadDetector> | undefined
  let personReady = false
  return async (blob: Blob, aspect: number) => {
    const faceImage = await createImageBitmap(blob, {
      // 给局部取景保留细节，检测画布和模型输入仍为 224 × 224。
      resizeWidth: size * 2,
      resizeHeight: Math.max(1, Math.round(size * 2 / aspect)),
      resizeQuality: 'high',
    })
    try {
      const { width, height } = faceImage
      const faces = scanCoverFaces(aspect, (view) => {
        const { cos, sin, scale, centerX, centerY, toSource } = faceProjection(width, height, size, view)
        context.resetTransform()
        context.clearRect(0, 0, size, size)
        context.setTransform(scale * cos, scale * sin, -scale * sin, scale * cos, size / 2, size / 2)
        context.drawImage(faceImage, -width * centerX, -height * centerY)
        const grid = detectFaces(context.getImageData(0, 0, size, size).data)
        return faceBoxes(grid, size).flatMap(toSource)
      })
      const crop = faceCrop(faces, aspect)
      if (crop && !crop.balance)
        return crop.position

      /** 首次加载人体权重可能较慢或失败，先显示人脸位置，不把临时结果写入缓存。 */
      if (crop && !personReady)
        globalThis.postMessage({ preview: crop.position })
      personDetector ??= loadDetector(
        fastestDetWasm,
        personModel,
        489260,
        'sha256-ug1dpx2fAXn0XHhft8BGUfZR8qnq/U4KvldXG/safgw=',
        14 * 14 * 85,
      )
      const detectPeople = await personDetector
      personReady = true
      context.resetTransform()
      context.clearRect(0, 0, size, size)
      context.drawImage(faceImage, 0, 0, size, size)
      const people = personBoxes(detectPeople(context.getImageData(0, 0, size, size).data))
      return crop?.balance?.(people) ?? posterPosition(people, aspect)
    }
    finally {
      faceImage.close()
    }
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
