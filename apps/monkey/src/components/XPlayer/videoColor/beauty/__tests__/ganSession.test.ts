import type { NormalizedBounds } from '../../engine/types'
import type { BeautyGanStatus, GanInferenceClient, GanPrediction, SkinHandle } from '../index'
import { describe, expect, it, vi } from 'vitest'
import { createGanSession, GAN_RESIDUAL_LIFETIME_SEC } from '../index'

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: unknown) => void
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function createFakeVideoFrame() {
  const clones: Array<{ close: ReturnType<typeof vi.fn> }> = []
  const frame = {
    clone: vi.fn(() => {
      const cloned = {
        close: vi.fn(),
        clone: vi.fn(),
      }
      clones.push(cloned)
      return cloned
    }),
    close: vi.fn(),
  }
  return { frame: frame as unknown as VideoFrame, clones, raw: frame }
}

function createFakeSkinHandle(version = 1, bounds: NormalizedBounds = [0.25, 0.2, 0.75, 0.8]) {
  const retain = vi.fn()
  const release = vi.fn()
  const maskClose = vi.fn()
  const handle: SkinHandle = {
    source: {
      mask: { width: 128, height: 128, close: maskClose } as unknown as ImageBitmap,
      bounds,
    },
    mediaTime: 1.0,
    version,
    retain,
    release,
  }
  return { handle, retain, release, maskClose }
}

function createPrediction(tag: number, inferenceMs = 12): GanPrediction {
  return {
    roi: [tag * 10, tag * 5, 128],
    rgbDeltas: new Float32Array([tag * 0.1, 0, -tag * 0.1]),
    size: 256,
    inferenceMs,
  }
}

function createFakeClient() {
  const loadDeferred = createDeferred<void>()
  const predictCalls: Array<{
    frame: CanvasImageSource
    width: number
    height: number
    bounds: NormalizedBounds
    deferred: Deferred<GanPrediction>
  }> = []
  const dispose = vi.fn()
  const client: GanInferenceClient = {
    load: vi.fn(() => loadDeferred.promise),
    predict: vi.fn((frame, width, height, bounds) => {
      const deferred = createDeferred<GanPrediction>()
      predictCalls.push({ frame, width, height, bounds, deferred })
      return deferred.promise
    }),
    dispose,
  }
  return { client, loadDeferred, predictCalls, dispose }
}

async function flushMicrotasks() {
  await Promise.resolve()
  await Promise.resolve()
}

describe('ganSession', () => {
  it('transitions from loading to ready and ignores resolveOrSchedule until ready', async () => {
    const statuses: BeautyGanStatus[] = []
    const onFallback = vi.fn()
    const fake = createFakeClient()
    const { frame } = createFakeVideoFrame()
    const { handle } = createFakeSkinHandle()

    const session = createGanSession({ onStatus: s => statuses.push(s), onFallback }, () => fake.client)
    expect(statuses).toEqual(['loading'])
    expect(session.getStatus()).toBe('loading')

    const beforeReady = session.resolveOrSchedule({
      videoFrame: frame,
      width: 1280,
      height: 720,
      mediaTime: 1.0,
      skinHandle: handle,
      revision: 0,
      paused: false,
    })
    expect(beforeReady).toBeUndefined()
    expect(fake.predictCalls).toHaveLength(0)

    fake.loadDeferred.resolve()
    await flushMicrotasks()

    expect(statuses).toEqual(['loading', 'ready'])
    expect(session.getStatus()).toBe('ready')
    expect(onFallback).not.toHaveBeenCalled()
    session.dispose()
  })

  it('reuses recent residual synchronously during playback without stacking concurrent predictions', async () => {
    const fake = createFakeClient()
    const onTimings = vi.fn()
    const onPausedReady = vi.fn()
    const session = createGanSession(
      { onStatus: vi.fn(), onFallback: vi.fn(), onTimings, onPausedReady },
      () => fake.client,
    )
    fake.loadDeferred.resolve()
    await flushMicrotasks()

    const skin = createFakeSkinHandle(1)
    const vf1 = createFakeVideoFrame()
    const vf2 = createFakeVideoFrame()
    const vf3 = createFakeVideoFrame()

    const cold = session.resolveOrSchedule({
      videoFrame: vf1.frame,
      width: 1920,
      height: 1080,
      mediaTime: 2.0,
      skinHandle: skin.handle,
      revision: 1,
      paused: false,
    })
    expect(cold).toBeUndefined()
    expect(fake.predictCalls).toHaveLength(1)
    expect(skin.retain).toHaveBeenCalledTimes(1)
    expect(skin.release).not.toHaveBeenCalled()
    expect(vf1.clones[0].close).not.toHaveBeenCalled()

    const whilePending = session.resolveOrSchedule({
      videoFrame: vf2.frame,
      width: 1920,
      height: 1080,
      mediaTime: 2.04,
      skinHandle: skin.handle,
      revision: 1,
      paused: false,
    })
    expect(whilePending).toBeUndefined()
    expect(fake.predictCalls).toHaveLength(1)

    const pred1 = createPrediction(1, 14.5)
    fake.predictCalls[0].deferred.resolve(pred1)
    await flushMicrotasks()

    expect(skin.release).toHaveBeenCalledTimes(1)
    expect(vf1.clones[0].close).toHaveBeenCalledTimes(1)
    expect(onTimings).toHaveBeenCalledTimes(1)
    expect(onTimings.mock.calls[0][0]).toBe(14.5)
    expect(onTimings.mock.calls[0][1]).toBeGreaterThanOrEqual(0)
    expect(onPausedReady).not.toHaveBeenCalled()

    const reused = session.resolveOrSchedule({
      videoFrame: vf3.frame,
      width: 1920,
      height: 1080,
      mediaTime: 2.0 + GAN_RESIDUAL_LIFETIME_SEC - 0.05,
      skinHandle: skin.handle,
      revision: 1,
      paused: false,
    })
    expect(reused).toEqual({ roi: pred1.roi, rgbDeltas: pred1.rgbDeltas, size: pred1.size })
    expect(fake.predictCalls).toHaveLength(2)

    const expired = session.resolveOrSchedule({
      videoFrame: vf3.frame,
      width: 1920,
      height: 1080,
      mediaTime: 2.0 + GAN_RESIDUAL_LIFETIME_SEC + 0.05,
      skinHandle: skin.handle,
      revision: 1,
      paused: false,
    })
    expect(expired).toBeUndefined()

    fake.predictCalls[1].deferred.resolve(createPrediction(2, 11))
    await flushMicrotasks()
    expect(skin.release).toHaveBeenCalledTimes(2)
    expect(vf3.clones[0].close).toHaveBeenCalledTimes(1)
    session.dispose()
  })

  it('drops cached and in-flight residuals on invalidate and revision mismatch', async () => {
    const fake = createFakeClient()
    const onTimings = vi.fn()
    const session = createGanSession(
      { onStatus: vi.fn(), onFallback: vi.fn(), onTimings },
      () => fake.client,
    )
    fake.loadDeferred.resolve()
    await flushMicrotasks()

    const skin = createFakeSkinHandle(1)
    const vf = createFakeVideoFrame()

    session.resolveOrSchedule({
      videoFrame: vf.frame,
      width: 1280,
      height: 720,
      mediaTime: 3.0,
      skinHandle: skin.handle,
      revision: 1,
      paused: false,
    })
    session.invalidate()

    fake.predictCalls[0].deferred.resolve(createPrediction(1))
    await flushMicrotasks()

    expect(skin.release).toHaveBeenCalledTimes(1)
    expect(vf.clones[0].close).toHaveBeenCalledTimes(1)
    expect(onTimings).not.toHaveBeenCalled()

    const afterInvalidate = session.resolveOrSchedule({
      videoFrame: undefined,
      width: 1280,
      height: 720,
      mediaTime: 3.0,
      skinHandle: skin.handle,
      revision: 1,
      paused: false,
    })
    expect(afterInvalidate).toBeUndefined()

    session.resolveOrSchedule({
      videoFrame: vf.frame,
      width: 1280,
      height: 720,
      mediaTime: 4.0,
      skinHandle: skin.handle,
      revision: 2,
      paused: false,
    })
    fake.predictCalls[1].deferred.resolve(createPrediction(2))
    await flushMicrotasks()

    const wrongRevision = session.resolveOrSchedule({
      videoFrame: undefined,
      width: 1280,
      height: 720,
      mediaTime: 4.0,
      skinHandle: skin.handle,
      revision: 3,
      paused: false,
    })
    expect(wrongRevision).toBeUndefined()
    session.dispose()
  })

  it('caches exact paused frame by revision, mediaTime, and skin version and triggers onPausedReady', async () => {
    const fake = createFakeClient()
    const onTimings = vi.fn()
    const onPausedReady = vi.fn()
    const session = createGanSession(
      { onStatus: vi.fn(), onFallback: vi.fn(), onTimings, onPausedReady },
      () => fake.client,
    )
    fake.loadDeferred.resolve()
    await flushMicrotasks()

    const skinV1 = createFakeSkinHandle(1)
    const skinV2 = createFakeSkinHandle(2)
    const vf = createFakeVideoFrame()

    const first = session.resolveOrSchedule({
      videoFrame: vf.frame,
      width: 1280,
      height: 720,
      mediaTime: 5.0,
      skinHandle: skinV1.handle,
      revision: 2,
      paused: true,
    })
    expect(first).toBeUndefined()
    expect(fake.predictCalls).toHaveLength(1)

    const pred = createPrediction(3, 18)
    fake.predictCalls[0].deferred.resolve(pred)
    await flushMicrotasks()

    expect(onPausedReady).toHaveBeenCalledTimes(1)
    expect(onTimings).toHaveBeenCalledTimes(1)
    expect(skinV1.release).toHaveBeenCalledTimes(1)
    expect(vf.clones[0].close).toHaveBeenCalledTimes(1)

    const exactHit = session.resolveOrSchedule({
      videoFrame: vf.frame,
      width: 1280,
      height: 720,
      mediaTime: 5.0,
      skinHandle: skinV1.handle,
      revision: 2,
      paused: true,
    })
    expect(exactHit).toEqual({ roi: pred.roi, rgbDeltas: pred.rgbDeltas, size: pred.size })
    expect(fake.predictCalls).toHaveLength(1)

    const newSkinVersion = session.resolveOrSchedule({
      videoFrame: vf.frame,
      width: 1280,
      height: 720,
      mediaTime: 5.0,
      skinHandle: skinV2.handle,
      revision: 2,
      paused: true,
    })
    expect(newSkinVersion).toBeUndefined()
    expect(fake.predictCalls).toHaveLength(2)

    fake.predictCalls[1].deferred.resolve(createPrediction(4, 16))
    await flushMicrotasks()
    expect(onPausedReady).toHaveBeenCalledTimes(2)
    expect(skinV2.release).toHaveBeenCalledTimes(1)
    session.dispose()
  })

  it('notifies onPausedReady when a paused request arrived while an earlier invalidated prediction was in flight', async () => {
    const fake = createFakeClient()
    const onPausedReady = vi.fn()
    const session = createGanSession(
      { onStatus: vi.fn(), onFallback: vi.fn(), onPausedReady },
      () => fake.client,
    )
    fake.loadDeferred.resolve()
    await flushMicrotasks()

    const skin1 = createFakeSkinHandle(1)
    const skin2 = createFakeSkinHandle(2)
    const vf = createFakeVideoFrame()

    session.resolveOrSchedule({
      videoFrame: vf.frame,
      width: 1280,
      height: 720,
      mediaTime: 1.0,
      skinHandle: skin1.handle,
      revision: 1,
      paused: false,
    })
    session.invalidate()

    const blockedPaused = session.resolveOrSchedule({
      videoFrame: vf.frame,
      width: 1280,
      height: 720,
      mediaTime: 8.0,
      skinHandle: skin2.handle,
      revision: 2,
      paused: true,
    })
    expect(blockedPaused).toBeUndefined()
    expect(fake.predictCalls).toHaveLength(1)

    fake.predictCalls[0].deferred.resolve(createPrediction(1))
    await flushMicrotasks()

    expect(onPausedReady).toHaveBeenCalledTimes(1)
    expect(skin1.release).toHaveBeenCalledTimes(1)
    expect(vf.clones[0].close).toHaveBeenCalledTimes(1)
    session.dispose()
  })

  it('falls back and cleans up resources on load failure, predict failure, and frame clone failure', async () => {
    const loadStatuses: BeautyGanStatus[] = []
    const loadFallback = vi.fn()
    const fakeLoad = createFakeClient()
    const loadSession = createGanSession(
      { onStatus: s => loadStatuses.push(s), onFallback: loadFallback },
      () => fakeLoad.client,
    )
    const loadError = new Error('wasm blocked')
    fakeLoad.loadDeferred.reject(loadError)
    await flushMicrotasks()

    expect(loadStatuses).toEqual(['loading', 'fallback'])
    expect(loadSession.getStatus()).toBe('fallback')
    expect(loadFallback).toHaveBeenCalledWith(loadError)
    expect(fakeLoad.dispose).toHaveBeenCalledTimes(1)

    const predStatuses: BeautyGanStatus[] = []
    const predFallback = vi.fn()
    const fakePred = createFakeClient()
    const predSession = createGanSession(
      { onStatus: s => predStatuses.push(s), onFallback: predFallback },
      () => fakePred.client,
    )
    fakePred.loadDeferred.resolve()
    await flushMicrotasks()

    const skin = createFakeSkinHandle(1)
    const vf = createFakeVideoFrame()
    predSession.resolveOrSchedule({
      videoFrame: vf.frame,
      width: 1280,
      height: 720,
      mediaTime: 1.0,
      skinHandle: skin.handle,
      revision: 0,
      paused: false,
    })

    const predError = new Error('ort timeout')
    fakePred.predictCalls[0].deferred.reject(predError)
    await flushMicrotasks()

    expect(predStatuses).toEqual(['loading', 'ready', 'fallback'])
    expect(predSession.getStatus()).toBe('fallback')
    expect(predFallback).toHaveBeenCalledWith(predError)
    expect(fakePred.dispose).toHaveBeenCalledTimes(1)
    expect(skin.release).toHaveBeenCalledTimes(1)
    expect(vf.clones[0].close).toHaveBeenCalledTimes(1)

    const cloneFallback = vi.fn()
    const fakeClone = createFakeClient()
    const cloneSession = createGanSession(
      { onStatus: vi.fn(), onFallback: cloneFallback },
      () => fakeClone.client,
    )
    fakeClone.loadDeferred.resolve()
    await flushMicrotasks()

    const skin2 = createFakeSkinHandle(2)
    const brokenFrame = {
      clone: () => {
        throw new Error('closed frame')
      },
      close: vi.fn(),
    } as unknown as VideoFrame

    const res = cloneSession.resolveOrSchedule({
      videoFrame: brokenFrame,
      width: 1280,
      height: 720,
      mediaTime: 2.0,
      skinHandle: skin2.handle,
      revision: 0,
      paused: false,
    })
    expect(res).toBeUndefined()
    expect(skin2.retain).not.toHaveBeenCalled()
    expect(cloneSession.getStatus()).toBe('fallback')
    expect(cloneFallback).toHaveBeenCalledTimes(1)
    expect(fakeClone.dispose).toHaveBeenCalledTimes(1)
  })

  it('is idempotent on dispose and releases in-flight handles without firing post-dispose callbacks', async () => {
    const statuses: BeautyGanStatus[] = []
    const onFallback = vi.fn()
    const onTimings = vi.fn()
    const onPausedReady = vi.fn()
    const fake = createFakeClient()
    const session = createGanSession(
      { onStatus: s => statuses.push(s), onFallback, onTimings, onPausedReady },
      () => fake.client,
    )
    fake.loadDeferred.resolve()
    await flushMicrotasks()

    const skin = createFakeSkinHandle(1)
    const vf = createFakeVideoFrame()
    session.resolveOrSchedule({
      videoFrame: vf.frame,
      width: 1280,
      height: 720,
      mediaTime: 1.0,
      skinHandle: skin.handle,
      revision: 0,
      paused: true,
    })

    session.dispose()
    session.dispose()
    expect(fake.dispose).toHaveBeenCalledTimes(1)

    fake.predictCalls[0].deferred.resolve(createPrediction(1))
    await flushMicrotasks()

    expect(skin.release).toHaveBeenCalledTimes(1)
    expect(vf.clones[0].close).toHaveBeenCalledTimes(1)
    expect(statuses).toEqual(['loading', 'ready'])
    expect(onFallback).not.toHaveBeenCalled()
    expect(onTimings).not.toHaveBeenCalled()
    expect(onPausedReady).not.toHaveBeenCalled()
  })

  it('supports CanvasImageSource frames with maskPresentationTime and invalidates on backing-size changes', async () => {
    const fake = createFakeClient()
    const onPausedReady = vi.fn()
    const session = createGanSession(
      { onStatus: vi.fn(), onFallback: vi.fn(), onPausedReady },
      () => fake.client,
    )
    fake.loadDeferred.resolve()
    await flushMicrotasks()

    const canvas = { width: 1280, height: 720 } as unknown as HTMLCanvasElement
    const skin = createFakeSkinHandle(1)

    const cold = session.resolveOrSchedule({
      source: canvas,
      width: 1280,
      height: 720,
      mediaTime: 0.45,
      maskPresentationTime: 0.1,
      skinHandle: skin.handle,
      revision: 1,
      paused: false,
    })
    expect(cold).toBeUndefined()
    expect(fake.predictCalls).toHaveLength(1)
    expect(fake.predictCalls[0].frame).toBe(canvas)

    const pred1 = createPrediction(1, 10)
    fake.predictCalls[0].deferred.resolve(pred1)
    await flushMicrotasks()

    const acrossStatsBatchJump = session.resolveOrSchedule({
      source: canvas,
      width: 1280,
      height: 720,
      mediaTime: 1.45,
      maskPresentationTime: 0.1 + GAN_RESIDUAL_LIFETIME_SEC - 0.05,
      skinHandle: skin.handle,
      revision: 1,
      paused: false,
    })
    expect(acrossStatsBatchJump).toEqual({ roi: pred1.roi, rgbDeltas: pred1.rgbDeltas, size: pred1.size })

    const resized = session.resolveOrSchedule({
      source: canvas,
      width: 960,
      height: 540,
      mediaTime: 1.45,
      maskPresentationTime: 0.2,
      skinHandle: skin.handle,
      revision: 1,
      paused: false,
    })
    expect(resized).toBeUndefined()

    fake.predictCalls[1].deferred.resolve(createPrediction(2, 9))
    await flushMicrotasks()

    const skinPaused = createFakeSkinHandle(2)
    expect(session.resolveOrSchedule({
      source: canvas,
      width: 960,
      height: 540,
      mediaTime: 1.45,
      maskPresentationTime: 0.25,
      skinHandle: skinPaused.handle,
      revision: 1,
      paused: true,
    })).toBeUndefined()
    const predPaused = createPrediction(3, 8)
    fake.predictCalls[2].deferred.resolve(predPaused)
    await flushMicrotasks()
    expect(onPausedReady).toHaveBeenCalledTimes(1)

    expect(session.resolveOrSchedule({
      source: canvas,
      width: 960,
      height: 540,
      mediaTime: 2.0,
      maskPresentationTime: 0.25,
      skinHandle: skinPaused.handle,
      revision: 1,
      paused: true,
    })).toEqual({ roi: predPaused.roi, rgbDeltas: predPaused.rgbDeltas, size: predPaused.size })

    session.dispose()
  })
})
