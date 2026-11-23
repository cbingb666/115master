// @vitest-environment jsdom

import type { BeautyPerformanceStats } from '../../videoBeauty/performanceStats'
import type { BeautyDelegate } from '../../videoBeauty/types'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref, shallowRef } from 'vue'

const mockVideoBeauty = {
  enabled: ref(false),
  supported: ref(true),
  showMonitor: ref(false),
  segmentationCanvas: shallowRef<HTMLCanvasElement | undefined>(),
  segmentationInfo: shallowRef<{ mediaTime: number, elapsedMs?: number } | undefined>(),
  performanceStats: shallowRef<BeautyPerformanceStats | undefined>(),
  delegate: shallowRef<BeautyDelegate | undefined>(),
  mode: ref<'guided' | 'gan'>('guided'),
  ganStatus: ref<'idle' | 'loading' | 'ready' | 'fallback'>('idle'),
  status: ref<'off' | 'loading' | 'searching' | 'active' | 'unavailable'>('off'),
}

vi.mock('../../hooks/usePlayerProvide', () => ({
  usePlayerContext: () => ({
    videoBeauty: mockVideoBeauty,
  }),
}))

const { default: BeautyPerformanceOverlay } = await import('../BeautyPerformanceOverlay')

afterEach(() => {
  mockVideoBeauty.enabled.value = false
  mockVideoBeauty.supported.value = true
  mockVideoBeauty.showMonitor.value = false
  mockVideoBeauty.segmentationCanvas.value = undefined
  mockVideoBeauty.segmentationInfo.value = undefined
  mockVideoBeauty.performanceStats.value = undefined
  mockVideoBeauty.delegate.value = undefined
  mockVideoBeauty.mode.value = 'guided'
  mockVideoBeauty.ganStatus.value = 'idle'
  mockVideoBeauty.status.value = 'off'
})

it('关闭监控面板或不支持时不渲染', () => {
  const host = document.createElement('div')
  const app = createApp({ setup: () => () => h(BeautyPerformanceOverlay) })
  app.mount(host)
  try {
    expect(host.querySelector('section[aria-label="视频色彩调试面板"]')).toBeNull()
  }
  finally {
    app.unmount()
  }
})

it('开启监控面板后直接稳定渲染全结构并随状态更新', async () => {
  mockVideoBeauty.showMonitor.value = true
  const host = document.createElement('div')
  const app = createApp({ setup: () => () => h(BeautyPerformanceOverlay) })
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
    expect(mockVideoBeauty.segmentationCanvas.value).toBeInstanceOf(HTMLCanvasElement)

    // 启用人像美颜并收到完整性能与分割数据
    mockVideoBeauty.enabled.value = true
    mockVideoBeauty.status.value = 'active'
    mockVideoBeauty.delegate.value = 'GPU'
    mockVideoBeauty.performanceStats.value = {
      width: 1920,
      height: 1080,
      paused: false,
      playbackFps: 30,
      processedFps: 30,
      droppedFrames: 0,
      segmentationMs: 6.4,
      submissionMs: 0.4,
    }
    mockVideoBeauty.segmentationInfo.value = { mediaTime: 12.345, elapsedMs: 6.4 }
    await nextTick()

    expect(panel?.textContent).toContain('引导滤波')
    expect(panel?.textContent).toContain('运行中')
    expect(panel?.textContent).toContain('1920 × 1080')
    expect(panel?.textContent).toContain('GPU')
    expect(panel?.textContent).toContain('12.345 s')
    expect(panel?.textContent).toContain('30.0')
    expect(panel?.textContent).toContain('6.4 ms')
    expect(panel?.textContent).toContain('0.4 ms')
    expect(panel?.textContent).not.toContain('GAN 推理')

    // 切换至 GAN 模式 + CPU 回退 + 降帧丢帧告警
    mockVideoBeauty.mode.value = 'gan'
    mockVideoBeauty.ganStatus.value = 'ready'
    mockVideoBeauty.delegate.value = 'CPU'
    mockVideoBeauty.performanceStats.value = {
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

    // 暂停与不可用状态
    mockVideoBeauty.performanceStats.value = {
      width: 1920,
      height: 1080,
      paused: true,
    }
    await nextTick()
    expect(panel?.textContent).toContain('已暂停')

    mockVideoBeauty.status.value = 'unavailable'
    mockVideoBeauty.segmentationInfo.value = undefined
    await nextTick()
    expect(panel?.textContent).toContain('不可用')
    expect(panel?.textContent).toContain('当前画面无法分割')
  }
  finally {
    app.unmount()
  }
})
