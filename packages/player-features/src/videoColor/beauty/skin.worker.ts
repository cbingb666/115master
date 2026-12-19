import type { ImageSegmenterResult } from '@mediapipe/tasks-vision'
import type { BeautyAnalysis, BeautyFrame, BeautyFrameIdentity, SemanticSkin } from './types.js'
import { createCdnModuleLoader, EXTERNAL_CDN_ASSETS, npmCdnUrl } from '@115master/shared/cdn'
import { dependencies } from '../../../package.json' with { type: 'json' }
import { segmentationMaskColors } from './debugMaskColors.js'
import { createFrameClock, createVisionTask } from './visionDelegate.js'

const skinModel = EXTERNAL_CDN_ASSETS.mediaPipeSkinModel
const modelSize = 256
const mediaPipePackage = '@mediapipe/tasks-vision'
const mediaPipeVersion = dependencies[mediaPipePackage]
const mediaPipeWasmUrl = npmCdnUrl({ pkg: mediaPipePackage, version: mediaPipeVersion, path: 'wasm' })
const loadMediaPipeVision = createCdnModuleLoader<typeof import('@mediapipe/tasks-vision')>({
  pkgName: mediaPipePackage,
  moduleUrl: npmCdnUrl({ pkg: mediaPipePackage, version: mediaPipeVersion, path: 'vision_bundle.mjs' }),
  local: import.meta.env.DEV ? () => import('@mediapipe/tasks-vision') : undefined,
})

export type SkinFrame = Pick<BeautyFrame, 'image' | 'skin' | 'debugSegmentation' | 'measurePerformance'>

type SkinOutput = Omit<Extract<BeautyAnalysis, { kind: 'mask' }>, keyof BeautyFrameIdentity>

export type SkinResult = SkinOutput | Extract<BeautyAnalysis, { kind: 'delegate' | 'error' }>

type PaintedMasks = Pick<SkinOutput, 'skin' | 'segmentation'>

interface ModelContent {
  x: number
  y: number
  width: number
  height: number
}

function getCategories(labels: string[]) {
  const colors = new Map<number, (typeof segmentationMaskColors)[number]['rgb']>()
  for (const { name, rgb } of segmentationMaskColors) {
    const category = labels.indexOf(name)
    if (category < 0)
      throw new Error(`分割模型缺少类别 ${name}`)
    colors.set(category, rgb)
  }
  return { faceCategory: labels.indexOf('face-skin'), colors }
}

function paint(
  { categoryMask }: ImageSegmenterResult,
  frame: SkinFrame,
  { x: offsetX, y: offsetY, width, height }: ModelContent,
  context: OffscreenCanvasRenderingContext2D,
  { faceCategory, colors }: ReturnType<typeof getCategories>,
): PaintedMasks {
  if (categoryMask?.width !== modelSize || categoryMask.height !== modelSize)
    throw new Error('分割模型未输出预期尺寸的分类遮罩')

  const categories = categoryMask.getAsUint8Array()
  const mask = frame.skin ? new ImageData(width, height) : undefined
  const raw = frame.debugSegmentation ? new ImageData(width, height) : undefined
  let left = width
  let top = height
  let right = 0
  let bottom = 0
  for (let y = 0; y < height; y++) {
    const row = (y + offsetY) * modelSize + offsetX
    for (let x = 0; x < width; x++) {
      const category = categories[row + x]
      const pixel = 4 * (y * width + x)
      if (mask && category === faceCategory) {
        mask.data[pixel + 3] = 255
        left = Math.min(left, x)
        top = Math.min(top, y)
        right = Math.max(right, x + 1)
        bottom = Math.max(bottom, y + 1)
      }
      if (raw) {
        const rgb = colors.get(category)
        if (rgb) {
          raw.data[pixel] = rgb[0]
          raw.data[pixel + 1] = rgb[1]
          raw.data[pixel + 2] = rgb[2]
          raw.data[pixel + 3] = 255
        }
      }
    }
  }

  if (context.canvas.width !== width || context.canvas.height !== height) {
    context.canvas.width = width
    context.canvas.height = height
  }
  let skin: SemanticSkin | undefined
  try {
    if (mask && right > 0) {
      context.putImageData(mask, 0, 0)
      skin = {
        mask: context.canvas.transferToImageBitmap(),
        bounds: [left / width, top / height, right / width, bottom / height],
      }
    }
    if (raw) {
      context.putImageData(raw, 0, 0)
      return { skin, segmentation: { mask: context.canvas.transferToImageBitmap(), reference: frame.image } }
    }
    return { skin }
  }
  catch (error) {
    skin?.mask.close()
    throw error
  }
}

function closeOutputMasks({ skin, segmentation }: PaintedMasks) {
  skin?.mask.close()
  segmentation?.mask.close()
}

async function initialize() {
  const modelInput = new OffscreenCanvas(modelSize, modelSize)
  const input = modelInput.getContext('2d', { alpha: false })
  const paintContext = new OffscreenCanvas(1, 1).getContext('2d')
  if (!input || !paintContext)
    throw new Error('无法创建语义分割画布')

  const vision = await loadMediaPipeVision()
  const wasmFiles = await vision.FilesetResolver.forVisionTasks(
    mediaPipeWasmUrl,
    import.meta.env.DEV,
  )
  const { run } = await createVisionTask(wasmFiles, async (backendFiles, delegate, canvas) => {
    const segmenter = await vision.ImageSegmenter.createFromOptions(backendFiles, {
      baseOptions: { modelAssetPath: skinModel, delegate },
      canvas,
      runningMode: 'VIDEO',
      outputCategoryMask: true,
      outputConfidenceMasks: false,
    })
    try {
      const categories = getCategories(segmenter.getLabels())
      return { segmenter, categories, close: () => segmenter.close() }
    }
    catch (error) {
      segmenter.close()
      throw error
    }
  }, delegate => globalThis.postMessage({ kind: 'delegate', delegate } satisfies SkinResult))

  const nextTimestamp = createFrameClock()
  return async (frame: SkinFrame) => {
    const started = performance.now()
    const scale = modelSize / Math.max(frame.image.width, frame.image.height)
    const width = Math.max(1, Math.round(frame.image.width * scale))
    const height = Math.max(1, Math.round(frame.image.height * scale))
    const x = Math.floor((modelSize - width) / 2)
    const y = Math.floor((modelSize - height) / 2)
    input.clearRect(0, 0, modelSize, modelSize)
    input.drawImage(frame.image, x, y, width, height)

    const output = await run(({ segmenter, categories }) => {
      let painted: PaintedMasks | undefined
      try {
        segmenter.segmentForVideo(modelInput, nextTimestamp(), (masks) => {
          try {
            painted = paint(masks, frame, { x, y, width, height }, paintContext, categories)
          }
          finally {
            masks.close()
          }
        })
      }
      catch (error) {
        if (painted)
          closeOutputMasks(painted)
        throw error
      }
      if (!painted)
        throw new Error('分割模型未返回遮罩')
      const elapsedMs = frame.measurePerformance ? performance.now() - started : undefined
      return { kind: 'mask', ...painted, elapsedMs } satisfies SkinResult
    })
    const { skin, segmentation } = output
    const transfer: Transferable[] = []
    if (skin)
      transfer.push(skin.mask)
    if (segmentation)
      transfer.push(segmentation.mask, segmentation.reference)
    try {
      globalThis.postMessage(output, { transfer })
    }
    catch (error) {
      closeOutputMasks(output)
      throw error
    }
    return Boolean(segmentation)
  }
}

function reportError(error: unknown) {
  globalThis.postMessage({ kind: 'error', message: error instanceof Error ? error.message : String(error) } satisfies SkinResult)
}

const ready = initialize().catch(reportError)

globalThis.addEventListener('message', async ({ data }: MessageEvent<SkinFrame>) => {
  let transferred = false
  try {
    const segment = await ready
    if (segment)
      transferred = await segment(data)
  }
  catch (error) {
    reportError(error)
  }
  finally {
    if (!transferred)
      data.image.close()
  }
})
