// @vitest-environment jsdom

import type {
  BeautyGanStatus,
  BeautySmoothingMode,
  BeautyStatus,
  ColorGradingKey,
  VideoColorStatus,
} from '@/components/XPlayer/videoColor'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive, ref, shallowRef } from 'vue'
import { COLOR_GRADING_SPECS, DEFAULT_COLOR_GRADING } from '@/components/XPlayer/videoColor'

const grading = reactive<Record<ColorGradingKey, number>>({ ...DEFAULT_COLOR_GRADING })
const disabledHDR = ref(false)
const isModified = ref(false)
const status = shallowRef<VideoColorStatus>({ kind: 'passthrough' })
const beautySupported = ref(true)
const beautyEnabled = ref(false)
const beautyStatus = ref<BeautyStatus>('off')
const beautyMode = ref<BeautySmoothingMode>('guided')
const beautyGanStatus = ref<BeautyGanStatus>('idle')
const beautySmoothing = ref(0.5)
const debugVisible = ref(false)

const setGrading = vi.fn((key: ColorGradingKey, value: number) => {
  grading[key] = value
  return value
})
const setDisabledHDR = vi.fn((enabled: boolean) => {
  disabledHDR.value = enabled
})
const reset = vi.fn()
const setBeautyEnabled = vi.fn((enabled: boolean) => {
  beautyEnabled.value = enabled
})
const setBeautyMode = vi.fn((mode: BeautySmoothingMode) => {
  beautyMode.value = mode
})
const setBeautySmoothing = vi.fn((smoothing: number) => {
  beautySmoothing.value = smoothing
  return smoothing
})
const setDebugVisible = vi.fn((visible: boolean) => {
  debugVisible.value = visible
})

const mockVideoColor = {
  grading,
  setGrading,
  disabledHDR,
  setDisabledHDR,
  isModified,
  status,
  reset,
  beauty: {
    supported: beautySupported,
    enabled: beautyEnabled,
    status: beautyStatus,
    mode: beautyMode,
    ganStatus: beautyGanStatus,
    smoothing: beautySmoothing,
    setEnabled: setBeautyEnabled,
    setMode: setBeautyMode,
    setSmoothing: setBeautySmoothing,
  },
  debug: {
    visible: debugVisible,
    setVisible: setDebugVisible,
  },
}

vi.mock('@/components/XPlayer/hooks/usePlayerProvide', () => ({
  usePlayerContext: () => ({
    videoColor: mockVideoColor,
  }),
}))

const { default: VideoColorSettings } = await import('../VideoColorSettings')

afterEach(() => {
  Object.assign(grading, DEFAULT_COLOR_GRADING)
  disabledHDR.value = false
  isModified.value = false
  status.value = { kind: 'passthrough' }
  beautySupported.value = true
  beautyEnabled.value = false
  beautyStatus.value = 'off'
  beautyMode.value = 'guided'
  beautyGanStatus.value = 'idle'
  beautySmoothing.value = 0.5
  debugVisible.value = false
  vi.clearAllMocks()
})

it('展示 WebGL 异常与恢复反馈，并在所有内核保留调试开关、9 项调色滑杆、HDR 与统一重置', async () => {
  beautySupported.value = false
  const host = document.createElement('div')
  const app = createApp({ setup: () => () => h(VideoColorSettings) })
  app.mount(host)
  try {
    expect(host.querySelector('input[aria-label="人像美颜（实验）"]')).toBeNull()

    const debugToggle = host.querySelector<HTMLInputElement>('input[aria-label="视频色彩调试面板"]')
    expect(debugToggle).not.toBeNull()
    debugToggle!.checked = true
    debugToggle!.dispatchEvent(new Event('change'))
    expect(setDebugVisible).toHaveBeenCalledWith(true)

    const gradingInputs = host.querySelectorAll<HTMLInputElement>('input[type="range"]')
    expect(gradingInputs).toHaveLength(9)
    expect(host.querySelector('input[aria-label="肤色范围"]')).toBeNull()

    for (const spec of Object.values(COLOR_GRADING_SPECS))
      expect(host.querySelector(`input[aria-label="${spec.name}"]`)).not.toBeNull()

    const gradingFieldsets = host.querySelectorAll('fieldset')
    expect(gradingFieldsets).toHaveLength(9)
    expect(gradingFieldsets[gradingFieldsets.length - 1]!.classList.contains('last:odd:col-span-2')).toBe(true)

    const whitening = host.querySelector<HTMLInputElement>('input[aria-label="美白"]')
    expect(whitening).not.toBeNull()
    expect(whitening!.disabled).toBe(false)
    whitening!.value = '40'
    whitening!.dispatchEvent(new Event('input'))
    expect(setGrading).toHaveBeenCalledWith('skinWhitening', 40)

    const brightness = host.querySelector<HTMLInputElement>('input[aria-label="亮度"]')!
    brightness.value = '35'
    brightness.dispatchEvent(new Event('input'))
    expect(setGrading).toHaveBeenCalledWith('brightness', 35)

    const hdrToggle = host.querySelector<HTMLInputElement>('input[aria-label="禁用HDR"]')!
    hdrToggle.checked = true
    hdrToggle.dispatchEvent(new Event('change'))
    expect(setDisabledHDR).toHaveBeenCalledWith(true)

    const resetButton = host.querySelector<HTMLButtonElement>('button[aria-label="重置色彩"]')!
    expect(resetButton.disabled).toBe(true)

    isModified.value = true
    await nextTick()
    expect(resetButton.disabled).toBe(false)
    resetButton.click()
    expect(reset).toHaveBeenCalledOnce()

    status.value = { kind: 'recovering' }
    await nextTick()
    expect(host.querySelector('[role="status"]')?.textContent).toContain('正在恢复 WebGL2 色彩渲染')

    status.value = {
      kind: 'unavailable',
      reason: 'no-webgl2',
      message: '当前浏览器不支持 WebGL2，无法应用色彩处理，已恢复原画',
    }
    await nextTick()
    expect(host.querySelector('[role="status"]')?.textContent).toContain('当前浏览器不支持 WebGL2，无法应用色彩处理，已恢复原画')
  }
  finally {
    app.unmount()
  }
})

it('支持美颜的内核透传开关、磨皮模式和保纹理磨皮强度', async () => {
  const host = document.createElement('div')
  const app = createApp({ setup: () => () => h(VideoColorSettings) })
  app.mount(host)
  try {
    const toggle = host.querySelector<HTMLInputElement>('input[aria-label="人像美颜（实验）"]')!
    toggle.checked = true
    toggle.dispatchEvent(new Event('change'))
    expect(setBeautyEnabled).toHaveBeenCalledWith(true)
    await nextTick()

    const select = host.querySelector<HTMLSelectElement>('select')!
    select.value = 'gan'
    select.dispatchEvent(new Event('change'))
    expect(setBeautyMode).toHaveBeenCalledWith('gan')

    const smoothing = host.querySelector<HTMLInputElement>('input[aria-label="保纹理磨皮"]')!
    smoothing.value = '75'
    smoothing.dispatchEvent(new Event('input'))
    expect(setBeautySmoothing).toHaveBeenCalledWith(0.75)
  }
  finally {
    app.unmount()
  }
})
