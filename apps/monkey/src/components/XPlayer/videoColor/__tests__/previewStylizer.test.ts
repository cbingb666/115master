// @vitest-environment jsdom
import type { GanInferenceClient, GanPrediction } from '../beauty'
import type { SkinFrame, SkinResult } from '../beauty/skin.worker'
import type { RenderFrameInput, SkinMaskInput, VideoColorRenderer } from '../engine'
import type { PreviewSkinWorkerLike, PreviewStylizerConfig } from '../previewStylizer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { compileColorGrade, DEFAULT_COLOR_GRADING, NEUTRAL_COLOR_GRADE } from '../engine'
import { IDLE_DISPOSE_DELAY_MS } from '../pipeline'
import { createPreviewStylizer, MAX_PREVIEW_BEAUTY_CACHE } from '../previewStylizer'

function createBitmap(id: number, width = 320, height = 180) {
  return {
    id,
    width,
    height,
    close: vi.fn(),
  } as unknown as ImageBitmap & { close: ReturnType<typeof vi.fn> }
}

function createConfig(overrides: {
  brightness?: number
  skinWhitening?: number
  sharpness?: number
  disabledHDR?: boolean
  panelOpen?: boolean
  beautySupported?: boolean
  beautyMode?: 'guided' | 'gan'
  beautySmoothing?: number
} = {}): PreviewStylizerConfig {
  const grade = compileColorGrade({
    ...DEFAULT_COLOR_GRADING,
    brightness: overrides.brightness ?? 0,
    skinWhitening: overrides.skinWhitening ?? 0,
    sharpness: overrides.sharpness ?? 0,
  })
  return {
    colorGrade: grade.isEffective ? grade : NEUTRAL_COLOR_GRADE,
    disabledHDR: overrides.disabledHDR ?? false,
    panelOpen: overrides.panelOpen ?? false,
    beauty: {
      supported: overrides.beautySupported ?? true,
      mode: overrides.beautyMode ?? 'guided',
      smoothing: overrides.beautySmoothing ?? 0,
    },
  }
}

describe('createPreviewStylizer', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns the original bitmap with zero WebGL or worker allocations when effects are neutral', () => {
    const createRenderer = vi.fn()
    const createSkinWorker = vi.fn()
    const createGanClient = vi.fn()
    const onInvalidate = vi.fn()
    const stylizer = createPreviewStylizer(
      { onInvalidate },
      { createRenderer, createSkinWorker, createGanClient },
    )

    stylizer.reconcile(createConfig({ beautySupported: true }))
    const img = createBitmap(1)
    expect(stylizer.renderSource(img)).toBe(img)
    expect(createRenderer).not.toHaveBeenCalled()
    expect(createSkinWorker).not.toHaveBeenCalled()
    expect(createGanClient).not.toHaveBeenCalled()

    stylizer.dispose()
  })

  it('applies color grading, skinWhitening, sharpness, and disabledHDR synchronously and disposes idle WebGL', () => {
    const draws: RenderFrameInput[] = []
    const trimMemory = vi.fn()
    const disposeRenderer = vi.fn()
    let surfaceCanvas: HTMLCanvasElement | undefined
    let invalidations = 0

    const stylizer = createPreviewStylizer(
      { onInvalidate: () => invalidations++ },
      {
        createRenderer(canvas) {
          surfaceCanvas = canvas
          return {
            setSkin: vi.fn(),
            draw(frame) {
              draws.push(frame)
              return { x: 0, y: 0, width: frame.width, height: frame.height }
            },
            trimMemory,
            restore: vi.fn(),
            dispose: disposeRenderer,
          } satisfies VideoColorRenderer
        },
      },
    )

    stylizer.reconcile(createConfig({ brightness: 40, skinWhitening: 50, sharpness: 30 }))
    expect(invalidations).toBe(1)

    const img = createBitmap(1, 480, 270)
    const rendered = stylizer.renderSource(img)
    expect(rendered).toBe(surfaceCanvas)
    expect(draws).toHaveLength(1)
    expect(draws[0]).toMatchObject({
      source: img,
      width: 480,
      height: 270,
      matchMacVideoOverlay: false,
      beauty: undefined,
    })
    expect(draws[0].colorGrade.skinWhiteningAmount).toBeCloseTo(0.5, 6)
    expect(draws[0].colorGrade.sharpnessAmount).toBeGreaterThan(0)

    stylizer.reconcile(createConfig({ disabledHDR: true }))
    const hdrImg = createBitmap(2, 320, 180)
    expect(stylizer.renderSource(hdrImg)).toBe(surfaceCanvas)
    expect(draws[draws.length - 1]?.colorGrade).toBe(NEUTRAL_COLOR_GRADE)

    stylizer.reconcile(createConfig({ disabledHDR: false, panelOpen: false }))
    expect(trimMemory).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(IDLE_DISPOSE_DELAY_MS)
    expect(disposeRenderer).toHaveBeenCalledTimes(1)

    stylizer.dispose()
  })

  it('coalesces rapid scrubbing, upgrades previews from color to guided to GAN, and evicts LRU masks cleanly', async () => {
    const draws: RenderFrameInput[] = []
    const setSkinCalls: Array<SkinMaskInput | undefined> = []
    const skinMessages: SkinFrame[] = []
    let workerInstance: PreviewSkinWorkerLike | undefined
    const ganCalls: Array<{
      image: CanvasImageSource
      resolve: (prediction: GanPrediction) => void
    }> = []
    let invalidations = 0

    const stylizer = createPreviewStylizer(
      { onInvalidate: () => invalidations++ },
      {
        scaleForSkin: image => createBitmap(9000, Math.min(480, image.width), Math.min(270, image.height)),
        createRenderer() {
          return {
            setSkin(skin) {
              setSkinCalls.push(skin)
            },
            draw(frame) {
              draws.push(frame)
              return { x: 0, y: 0, width: frame.width, height: frame.height }
            },
            trimMemory: vi.fn(),
            restore: vi.fn(),
            dispose: vi.fn(),
          }
        },
        createSkinWorker() {
          workerInstance = {
            onmessage: null,
            onerror: null,
            onmessageerror: null,
            postMessage(message) {
              skinMessages.push(message)
            },
            terminate: vi.fn(),
          }
          return workerInstance
        },
        createGanClient() {
          return {
            load: vi.fn(async () => {}),
            predict: vi.fn((image) => {
              return new Promise<GanPrediction>((resolve) => {
                ganCalls.push({ image, resolve })
              })
            }),
            dispose: vi.fn(),
          } satisfies GanInferenceClient
        },
      },
    )

    stylizer.reconcile(createConfig({ brightness: 20, beautyMode: 'gan', beautySmoothing: 0.7 }))

    const img1 = createBitmap(1)
    const img2 = createBitmap(2)
    const img3 = createBitmap(3)

    stylizer.renderSource(img1)
    stylizer.renderSource(img2)
    stylizer.renderSource(img3)
    expect(draws[draws.length - 1]?.beauty).toBeUndefined()
    expect(skinMessages).toHaveLength(1)

    const mask1 = createBitmap(101, 128, 128)
    workerInstance!.onmessage?.(new MessageEvent<SkinResult>('message', {
      data: { kind: 'mask', skin: { mask: mask1, bounds: [0.2, 0.1, 0.8, 0.9] } },
    }))

    expect(skinMessages).toHaveLength(2)
    expect(ganCalls).toHaveLength(1)
    expect(ganCalls[0].image).toBe(img1)

    const mask3 = createBitmap(103, 128, 128)
    const invalidationsBeforeMask3 = invalidations
    workerInstance!.onmessage?.(new MessageEvent<SkinResult>('message', {
      data: { kind: 'mask', skin: { mask: mask3, bounds: [0.25, 0.15, 0.75, 0.85] } },
    }))
    expect(invalidations).toBeGreaterThan(invalidationsBeforeMask3)

    stylizer.renderSource(img3)
    expect(draws[draws.length - 1]?.beauty).toEqual({ kind: 'guided', strength: 0.7 })

    const residual1: GanPrediction = { roi: [10, 10, 120], rgbDeltas: new Float32Array(12), size: 2, inferenceMs: 5 }
    ganCalls[0].resolve(residual1)
    await Promise.resolve()
    await Promise.resolve()

    expect(ganCalls).toHaveLength(2)
    expect(ganCalls[1].image).toBe(img3)

    const residual3: GanPrediction = { roi: [20, 20, 140], rgbDeltas: new Float32Array(12), size: 2, inferenceMs: 6 }
    const invalidationsBeforeGan3 = invalidations
    ganCalls[1].resolve(residual3)
    await Promise.resolve()
    await Promise.resolve()
    expect(invalidations).toBeGreaterThan(invalidationsBeforeGan3)

    stylizer.renderSource(img3)
    expect(draws[draws.length - 1]?.beauty).toEqual({
      kind: 'gan',
      strength: 0.7,
      residual: { roi: residual3.roi, rgbDeltas: residual3.rgbDeltas, size: residual3.size },
    })

    stylizer.reconcile(createConfig({ brightness: 35, beautyMode: 'gan', beautySmoothing: 0.9 }))
    stylizer.renderSource(img3)
    expect(draws[draws.length - 1]?.beauty).toEqual({
      kind: 'gan',
      strength: 0.9,
      residual: { roi: residual3.roi, rgbDeltas: residual3.rgbDeltas, size: residual3.size },
    })

    for (let i = 0; i < MAX_PREVIEW_BEAUTY_CACHE + 2; i++) {
      const extra = createBitmap(500 + i)
      stylizer.renderSource(extra)
      workerInstance!.onmessage?.(new MessageEvent<SkinResult>('message', {
        data: { kind: 'mask', skin: undefined },
      }))
    }
    expect(mask1.close).toHaveBeenCalledTimes(1)

    stylizer.dispose()
    expect(mask3.close).toHaveBeenCalledTimes(1)
  })

  it('skips closed zero-sized queued thumbnails without disabling beauty for subsequent valid thumbnails', async () => {
    const draws: RenderFrameInput[] = []
    let workerInstance: PreviewSkinWorkerLike | undefined
    const skinMessages: SkinFrame[] = []
    const ganCalls: Array<{
      image: CanvasImageSource
      resolve: (prediction: GanPrediction) => void
    }> = []
    const logWarn = vi.fn()

    const stylizer = createPreviewStylizer(
      { logWarn },
      {
        createRenderer: () => ({
          setSkin: vi.fn(),
          draw(input) {
            draws.push(input)
            return { x: 0, y: 0, width: input.width, height: input.height }
          },
          trimMemory: vi.fn(),
          restore: vi.fn(),
          dispose: vi.fn(),
        }),
        scaleForSkin(image) {
          if (image.width <= 0 || image.height <= 0)
            return undefined
          return createBitmap(900 + (image as unknown as { id: number }).id, 128, 72)
        },
        createSkinWorker() {
          workerInstance = {
            onmessage: null,
            onerror: null,
            onmessageerror: null,
            postMessage(msg) {
              skinMessages.push(msg)
            },
            terminate: vi.fn(),
          }
          return workerInstance
        },
        createGanClient: (): GanInferenceClient => ({
          load: () => Promise.resolve(),
          predict: image => new Promise<GanPrediction>((resolve) => {
            ganCalls.push({ image, resolve })
          }),
          dispose: vi.fn(),
        }),
      },
    )

    stylizer.reconcile(createConfig({ beautyMode: 'gan', beautySmoothing: 0.8 }))

    const inFlightImg = createBitmap(1)
    const evictedSkinImg = createBitmap(2)
    stylizer.renderSource(inFlightImg)
    stylizer.renderSource(evictedSkinImg)
    ;(evictedSkinImg as { width: number, height: number }).width = 0
    ;(evictedSkinImg as { width: number, height: number }).height = 0

    const mask1 = createBitmap(101, 128, 128)
    workerInstance!.onmessage?.(new MessageEvent<SkinResult>('message', {
      data: { kind: 'mask', skin: { mask: mask1, bounds: [0.2, 0.2, 0.8, 0.8] } },
    }))
    expect(logWarn).not.toHaveBeenCalled()
    expect(skinMessages).toHaveLength(1)

    const evictedGanImg = createBitmap(3)
    stylizer.renderSource(evictedGanImg)
    expect(skinMessages).toHaveLength(2)
    const mask3 = createBitmap(103, 128, 128)
    workerInstance!.onmessage?.(new MessageEvent<SkinResult>('message', {
      data: { kind: 'mask', skin: { mask: mask3, bounds: [0.2, 0.2, 0.8, 0.8] } },
    }))
    ;(evictedGanImg as { width: number, height: number }).width = 0
    ;(evictedGanImg as { width: number, height: number }).height = 0

    ganCalls[0].resolve({ roi: [10, 10, 100], rgbDeltas: new Float32Array(12), size: 2, inferenceMs: 4 })
    await Promise.resolve()
    await Promise.resolve()
    expect(logWarn).not.toHaveBeenCalled()
    expect(ganCalls).toHaveLength(1)

    const validImg = createBitmap(4)
    stylizer.renderSource(validImg)
    expect(skinMessages).toHaveLength(3)
    const mask4 = createBitmap(104, 128, 128)
    workerInstance!.onmessage?.(new MessageEvent<SkinResult>('message', {
      data: { kind: 'mask', skin: { mask: mask4, bounds: [0.25, 0.25, 0.75, 0.75] } },
    }))
    expect(ganCalls).toHaveLength(2)
    expect(ganCalls[1].image).toBe(validImg)

    ganCalls[1].resolve({ roi: [12, 12, 96], rgbDeltas: new Float32Array(12), size: 2, inferenceMs: 5 })
    await Promise.resolve()
    await Promise.resolve()

    stylizer.renderSource(validImg)
    expect(draws[draws.length - 1]?.beauty?.kind).toBe('gan')
    expect(logWarn).not.toHaveBeenCalled()

    stylizer.dispose()
  })
})
