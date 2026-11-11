import { expect, it, vi } from 'vitest'
import { getAvPlayerRuntimeItems, readAvPlayerRuntimeInfo } from '../playerCore/avPlayerRuntimeInfo'

it('使用正式运行信息接口，保留真实后端和解码偏好', async () => {
  const runtime = {
    mode: 'custom',
    videoDecoder: { backend: 'webcodecs', hardwareAcceleration: 'prefer-software' },
    audioDecoder: { backend: 'wasm', wasm: { variant: 'unknown', variantSource: 'unknown', threadCount: 0 } },
    videoRenderer: 'webgpu',
  } as const
  const getRuntimeInfo = vi.fn(async () => runtime)
  const player = { isMSE: () => false, hasVideo: () => true, getRuntimeInfo }
  const info = await readAvPlayerRuntimeInfo(player)
  expect(info).toEqual(runtime)
  expect(getRuntimeInfo).toHaveBeenCalledOnce()
  expect(getAvPlayerRuntimeItems(info)).toEqual({
    'mode': 'custom',
    'videoDecoder.backend': 'webcodecs',
    'videoDecoder.hardwareAcceleration': 'prefer-software',
    'audioDecoder.backend': 'wasm',
    'audioDecoder.wasm.variant': 'unknown',
    'audioDecoder.wasm.variantSource': 'unknown',
    'audioDecoder.wasm.threadCount': '0',
    'videoRenderer': 'webgpu',
  })
})

it('旧内核缺少正式接口时仅保留可以确认的 MSE 信息', async () => {
  const getTasksInfo = vi.fn()
  const player = { isMSE: () => true, hasVideo: () => true, hasAudio: () => true, VideoDecoderThread: { getTasksInfo } }
  expect(await readAvPlayerRuntimeInfo(player)).toEqual({
    mode: 'mse',
    videoDecoder: { backend: 'browser' },
    audioDecoder: { backend: 'browser' },
    videoRenderer: 'browser',
  })
  expect(getTasksInfo).not.toHaveBeenCalled()
})

it('旧内核不再使用私有硬件标志推测软硬解', async () => {
  const getTasksInfo = vi.fn(async () => [{ hardware: false }])
  const player = { isMSE: () => false, hasVideo: () => true, hasAudio: () => false, VideoDecoderThread: { getTasksInfo } }
  expect(await readAvPlayerRuntimeInfo(player)).toEqual({
    mode: 'custom',
    videoDecoder: { backend: 'unknown' },
    videoRenderer: 'unknown',
  })
  expect(getTasksInfo).not.toHaveBeenCalled()
})

it('未就绪时不显示上次播放的解码与渲染信息', async () => {
  const player = { isMSE: () => true, hasVideo: () => true, getRuntimeInfo: async () => ({ mode: 'unknown' as const }) }
  expect(getAvPlayerRuntimeItems(await readAvPlayerRuntimeInfo(player))).toEqual({ mode: 'unknown' })
})

it('纯音频只展示音频后端', async () => {
  const player = { isMSE: () => false, hasVideo: () => false, hasAudio: () => true }
  expect(await readAvPlayerRuntimeInfo(player)).toEqual({ mode: 'custom', audioDecoder: { backend: 'unknown' } })
})

it('按原始字段路径显示数据，不推导软硬解、多线程或执行位置', () => {
  expect(getAvPlayerRuntimeItems({
    mode: 'custom',
    videoDecoder: { backend: 'wasm', wasm: { variant: 'simd', variantSource: 'filename', threadCount: 5 } },
    audioDecoder: { backend: 'webcodecs' },
    videoRenderer: 'webgl',
    workers: { videoDecoder: true, audioDecoder: false },
  })).toEqual({
    'mode': 'custom',
    'videoDecoder.backend': 'wasm',
    'videoDecoder.wasm.variant': 'simd',
    'videoDecoder.wasm.variantSource': 'filename',
    'videoDecoder.wasm.threadCount': '5',
    'audioDecoder.backend': 'webcodecs',
    'videoRenderer': 'webgl',
    'workers.videoDecoder': 'true',
    'workers.audioDecoder': 'false',
  })
})

it('保留新的字段、枚举值和异常数值，缺失字段不补推测值', () => {
  const info = {
    mode: 'custom' as const,
    videoDecoder: { backend: 'wasm' as const, wasm: { variant: 'unknown' as const, variantSource: 'unknown' as const, threadCount: Number.NaN } },
    diagnostic: { backend: 'future-backend', pending: false, count: 0, missing: undefined, empty: null },
  }
  expect(getAvPlayerRuntimeItems(info)).toEqual({
    'mode': 'custom',
    'videoDecoder.backend': 'wasm',
    'videoDecoder.wasm.variant': 'unknown',
    'videoDecoder.wasm.variantSource': 'unknown',
    'videoDecoder.wasm.threadCount': 'NaN',
    'diagnostic.backend': 'future-backend',
    'diagnostic.pending': 'false',
    'diagnostic.count': '0',
    'diagnostic.missing': 'undefined',
    'diagnostic.empty': 'null',
  })
})

it('旧内核在首次播放完成前不使用可能残留的 MSE 标志', async () => {
  const isMSE = vi.fn(() => true)
  const player = { isMSE, hasVideo: () => true }
  expect(await readAvPlayerRuntimeInfo(player, false)).toEqual({ mode: 'unknown' })
  expect(isMSE).not.toHaveBeenCalled()
})
