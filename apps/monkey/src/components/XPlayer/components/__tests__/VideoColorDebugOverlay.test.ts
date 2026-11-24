// @vitest-environment jsdom

import type {
  BeautyDelegate,
  BeautyGanStatus,
  BeautySmoothingMode,
  BeautyStatus,
  SegmentationDebugInfo,
  VideoColorStatus,
  VideoColorTelemetry,
} from '../../videoColor'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref, shallowRef } from 'vue'

const mockVideoColor = {
  status: shallowRef<VideoColorStatus>({ kind: 'passthrough' }),
  beauty: {
    supported: ref(true),
    enabled: ref(false),
    status: ref<BeautyStatus>('off'),
    mode: ref<BeautySmoothingMode>('guided'),
    ganStatus: ref<BeautyGanStatus>('idle'),
    delegate: shallowRef<BeautyDelegate | undefined>(),
  },
  debug: {
    visible: ref(false),
    snapshot: shallowRef<VideoColorTelemetry | undefined>(),
    segmentationCanvas: shallowRef<HTMLCanvasElement | undefined>(),
    segmentationInfo: shallowRef<SegmentationDebugInfo | undefined>(),
  },
}

vi.mock('../../hooks/usePlayerProvide', () => ({
  usePlayerContext: () => ({
    videoColor: mockVideoColor,
  }),
}))

const { default: VideoColorDebugOverlay } = await import('../VideoColorDebugOverlay')

afterEach(() => {
  mockVideoColor.status.value = { kind: 'passthrough' }
  mockVideoColor.beauty.supported.value = true
  mockVideoColor.beauty.enabled.value = false
  mockVideoColor.beauty.status.value = 'off'
  mockVideoColor.beauty.mode.value = 'guided'
  mockVideoColor.beauty.ganStatus.value = 'idle'
  mockVideoColor.beauty.delegate.value = undefined
  mockVideoColor.debug.visible.value = false
  mockVideoColor.debug.snapshot.value = undefined
  mockVideoColor.debug.segmentationCanvas.value = undefined
  mockVideoColor.debug.segmentationInfo.value = undefined
})

it('关闭调试面板时不渲染', () => {
  const host = document.createElement('div')
  const app = createApp({ setup: () => () => h(VideoColorDebugOverlay) })
  app.mount(host)
  try {
    expect(host.querySelector('section[aria-label="视频色彩调试面板"]')).toBeNull()
  }
  finally {
    app.unmount()
  }
})

it('支持人像美颜的内核按状态展示分割预览、引导滤波、GAN 指标与告警', async () => {
  mockVideoColor.debug.visible.value = true
  const host = document.createElement('div')
  const app = createApp({ setup: () => () => h(VideoColorDebugOverlay) })
  app.mount(host)
  try {
    const panel = host.querySelector('section[aria-label="视频色彩调试面板"]')
    expect(panel).not.toBeNull()
    expect(panel?.textContent).toContain('视频色彩调试面板')
    expect(panel?.textContent).toContain('仅分割')
    expect(panel?.textContent).toContain('采样中')
    expect(panel?.querySelector('[aria-label="等待分割结果"].skeleton')).not.toBeNull()
    expect(panel?.querySelectorAll('dd .skeleton')).toHaveLength(3)
    expect(panel?.querySelector('ul[aria-label="语义分割图例"]')).not.toBeNull()
    expect(mockVideoColor.debug.segmentationCanvas.value).toBeInstanceOf(HTMLCanvasElement)

    mockVideoColor.status.value = { kind: 'active', mode: 'beauty-guided' }
    mockVideoColor.beauty.enabled.value = true
    mockVideoColor.beauty.status.value = 'active'
    mockVideoColor.beauty.delegate.value = 'GPU'
    mockVideoColor.debug.snapshot.value = {
      width: 1920,
      height: 1080,
      paused: false,
      playbackFps: 30,
      processedFps: 30,
      droppedFrames: 0,
      segmentationMs: 6.4,
      submissionMs: 0.4,
    }
    mockVideoColor.debug.segmentationInfo.value = { mediaTime: 12.345, elapsedMs: 6.4 }
    await nextTick()

    expect(panel?.textContent).toContain('引导滤波')
    expect(panel?.textContent).toContain('运行中')
    expect(panel?.textContent).toContain('1920 × 1080')
    expect(panel?.textContent).toContain('GPU')
    expect(panel?.textContent).toContain('12.345 s')
    expect(panel?.textContent).toContain('30.0')
    expect(panel?.textContent).toContain('皮肤分割')
    expect(panel?.textContent).toContain('6.4 ms')
    expect(panel?.textContent).toContain('渲染提交')
    expect(panel?.textContent).toContain('0.4 ms')
    expect(panel?.textContent).not.toContain('GAN 推理')

    mockVideoColor.status.value = { kind: 'active', mode: 'beauty-gan' }
    mockVideoColor.beauty.mode.value = 'gan'
    mockVideoColor.beauty.ganStatus.value = 'ready'
    mockVideoColor.beauty.delegate.value = 'CPU'
    mockVideoColor.debug.snapshot.value = {
      width: 3840,
      height: 2160,
      paused: false,
      playbackFps: 30,
      processedFps: 15,
      droppedFrames: 6,
      segmentationMs: 20.5,
      submissionMs: 4.2,
      ganInferenceMs: 38.0,
      ganFrameMs: 45.2,
    }
    await nextTick()

    expect(panel?.textContent).toContain('GAN')
    expect(panel?.textContent).toContain('GAN 推理')
    expect(panel?.textContent).toContain('38.0 ms')
    expect(panel?.textContent).toContain('GAN 取帧至提交')
    expect(panel?.textContent).toContain('45.2 ms')
    expect(panel?.querySelector('.text-error')?.textContent).toContain('15.0')
    expect(panel?.querySelector('.text-warning')?.textContent).toContain('CPU')

    mockVideoColor.debug.snapshot.value = {
      width: 1920,
      height: 1080,
      paused: true,
    }
    await nextTick()
    expect(panel?.textContent).toContain('已暂停')

    mockVideoColor.beauty.status.value = 'unavailable'
    mockVideoColor.debug.segmentationInfo.value = undefined
    await nextTick()
    expect(panel?.textContent).toContain('不可用')
    expect(panel?.textContent).toContain('当前画面无法分割')
  }
  finally {
    app.unmount()
  }
})

it('不支持美颜的内核仅渲染色彩模式、帧率与渲染提交，且反映 WebGL 恢复与不可用状态', async () => {
  mockVideoColor.beauty.supported.value = false
  mockVideoColor.debug.visible.value = true
  const host = document.createElement('div')
  const app = createApp({ setup: () => () => h(VideoColorDebugOverlay) })
  app.mount(host)
  try {
    const panel = host.querySelector('section[aria-label="视频色彩调试面板"]')
    expect(panel).not.toBeNull()
    expect(panel?.textContent).toContain('原画直通')
    expect(panel?.textContent).toContain('采样中')
    expect(panel?.textContent).toContain('渲染提交')
    expect(panel?.textContent).not.toContain('皮肤分割')
    expect(panel?.querySelector('[aria-label="等待分割结果"]')).toBeNull()
    expect(panel?.querySelector('ul[aria-label="语义分割图例"]')).toBeNull()
    expect(panel?.querySelector('canvas')).toBeNull()

    mockVideoColor.status.value = { kind: 'active', mode: 'color-grading' }
    mockVideoColor.debug.snapshot.value = {
      width: 1920,
      height: 1080,
      paused: false,
      playbackFps: 60,
      processedFps: 59.8,
      droppedFrames: 0,
      submissionMs: 1.2,
    }
    await nextTick()

    expect(panel?.textContent).toContain('色彩调色')
    expect(panel?.textContent).toContain('运行中')
    expect(panel?.textContent).toContain('60.0')
    expect(panel?.textContent).toContain('59.8')
    expect(panel?.textContent).toContain('1.2 ms')

    mockVideoColor.status.value = { kind: 'active', mode: 'sdr-passthrough' }
    await nextTick()
    expect(panel?.textContent).toContain('SDR 直通')

    mockVideoColor.status.value = { kind: 'recovering' }
    mockVideoColor.debug.snapshot.value = undefined
    await nextTick()
    expect(panel?.textContent).toContain('恢复中')
    expect(panel?.querySelectorAll('dd .skeleton')).toHaveLength(0)

    mockVideoColor.status.value = {
      kind: 'unavailable',
      reason: 'cross-origin',
      message: '当前视频源跨域受限，无法应用色彩处理，已恢复原画',
    }
    await nextTick()
    expect(panel?.textContent).toContain('不可用')
    expect(panel?.textContent).toContain('当前视频源跨域受限，无法应用色彩处理，已恢复原画')
  }
  finally {
    app.unmount()
  }
})
