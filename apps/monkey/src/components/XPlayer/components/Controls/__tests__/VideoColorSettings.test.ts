// @vitest-environment jsdom

import type {
  BeautySmoothingMode,
  ColorGradingKey,
  VideoColorGroup,
  VideoColorStatus,
} from '@/components/XPlayer/videoColor'
import { getAllByRole, getByRole, queryByRole, within } from '@testing-library/dom'
import { afterEach, expect, it, vi } from 'vitest'
import { computed, createApp, h, nextTick, reactive, ref, shallowRef } from 'vue'
import { COLOR_GRADING_SPECS, DEFAULT_COLOR_GRADING, PICTURE_GRADING_KEYS } from '@/components/XPlayer/videoColor'

const grading = reactive<Record<ColorGradingKey, number>>({ ...DEFAULT_COLOR_GRADING })
const disabledHDR = ref(false)
const status = shallowRef<VideoColorStatus>({ kind: 'passthrough' })
const beautySupported = ref(true)
const beautyMode = ref<BeautySmoothingMode>('guided')
const beautySmoothing = ref(0)
const debugVisible = ref(false)

const groupModified = computed(() => ({
  picture: PICTURE_GRADING_KEYS.some(key => grading[key] !== COLOR_GRADING_SPECS[key].defaultValue),
  portrait: grading.skinWhitening !== DEFAULT_COLOR_GRADING.skinWhitening
    || beautySmoothing.value !== 0
    || beautyMode.value !== 'guided',
  display: disabledHDR.value || debugVisible.value,
}))

const isModified = computed(() =>
  groupModified.value.picture || groupModified.value.portrait || groupModified.value.display,
)

const setGrading = vi.fn((key: ColorGradingKey, value: number) => {
  grading[key] = value
  return value
})
const resetGrading = vi.fn((key: ColorGradingKey) => {
  grading[key] = DEFAULT_COLOR_GRADING[key]
})
const setDisabledHDR = vi.fn((enabled: boolean) => {
  disabledHDR.value = enabled
})
const setBeautyMode = vi.fn((mode: BeautySmoothingMode) => {
  beautyMode.value = mode
})
const setBeautySmoothing = vi.fn((smoothing: number) => {
  beautySmoothing.value = smoothing
  return smoothing
})
const resetBeautySmoothing = vi.fn(() => {
  beautySmoothing.value = 0
})
const setDebugVisible = vi.fn((visible: boolean) => {
  debugVisible.value = visible
})
const resetGroup = vi.fn((group: VideoColorGroup) => {
  if (group === 'picture') {
    for (const key of PICTURE_GRADING_KEYS)
      grading[key] = DEFAULT_COLOR_GRADING[key]
    return
  }
  if (group === 'portrait') {
    grading.skinWhitening = DEFAULT_COLOR_GRADING.skinWhitening
    beautyMode.value = 'guided'
    beautySmoothing.value = 0
    return
  }
  disabledHDR.value = false
  debugVisible.value = false
})
const reset = vi.fn(() => {
  resetGroup('picture')
  resetGroup('portrait')
  resetGroup('display')
})

const mockVideoColor = {
  grading,
  setGrading,
  resetGrading,
  disabledHDR,
  setDisabledHDR,
  groupModified,
  isModified,
  status,
  resetGroup,
  reset,
  beauty: {
    supported: beautySupported,
    mode: beautyMode,
    smoothing: beautySmoothing,
    setMode: setBeautyMode,
    setSmoothing: setBeautySmoothing,
    resetSmoothing: resetBeautySmoothing,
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
  status.value = { kind: 'passthrough' }
  beautySupported.value = true
  beautyMode.value = 'guided'
  beautySmoothing.value = 0
  debugVisible.value = false
  vi.clearAllMocks()
})

it('展示 WebGL 异常与恢复反馈，按分组展示画面调节、人像与显示调试，且当前源不支持美颜时磨皮控件仍固定可操作', async () => {
  beautySupported.value = false
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp({ setup: () => () => h(VideoColorSettings) })
  app.mount(host)
  try {
    const regions = getAllByRole(host, 'region')
    expect(regions.map(region => region.querySelector('h3')?.textContent)).toEqual([
      '画面调节',
      '人像',
      '显示与调试',
    ])

    const pictureSection = getByRole(host, 'region', { name: '画面调节' })
    const portraitSection = getByRole(host, 'region', { name: '人像' })
    const displaySection = getByRole(host, 'region', { name: '显示与调试' })

    const pictureSliders = Array.from(
      pictureSection.querySelectorAll<HTMLInputElement>('input[type="range"]'),
      input => input.getAttribute('aria-label'),
    )
    expect(pictureSliders).toEqual([
      '亮度',
      '对比度',
      '饱和度',
      '色温',
      '色调',
      '高光',
      '阴影',
      '锐化',
    ])

    expect(within(portraitSection).queryByLabelText('人像美颜（实验）')).toBeNull()
    expect(portraitSection.querySelector('[role="status"]')).toBeNull()

    const whitening = within(portraitSection).getByLabelText<HTMLInputElement>('美白')
    const smoothing = within(portraitSection).getByLabelText<HTMLInputElement>('磨皮')
    const select = portraitSection.querySelector<HTMLSelectElement>('select')!
    expect(whitening.matches(':disabled')).toBe(false)
    expect(smoothing.matches(':disabled')).toBe(false)
    expect(smoothing.value).toBe('0')
    expect(select.matches(':disabled')).toBe(false)

    whitening.value = '40'
    whitening.dispatchEvent(new Event('input'))
    expect(setGrading).toHaveBeenCalledWith('skinWhitening', 40)

    select.value = 'gan'
    select.dispatchEvent(new Event('change'))
    expect(setBeautyMode).toHaveBeenCalledWith('gan')

    smoothing.value = '55'
    smoothing.dispatchEvent(new Event('input'))
    expect(setBeautySmoothing).toHaveBeenCalledWith(0.55)

    const displayControls = Array.from(
      within(displaySection).getAllByRole<HTMLInputElement>('switch'),
      input => input.getAttribute('aria-label'),
    )
    expect(displayControls).toEqual(['禁用HDR', '视频色彩调试面板'])

    const debugToggle = within(displaySection).getByRole<HTMLInputElement>('switch', { name: '视频色彩调试面板' })
    debugToggle.checked = true
    debugToggle.dispatchEvent(new Event('change'))
    expect(setDebugVisible).toHaveBeenCalledWith(true)

    expect(host.querySelectorAll('input[type="range"]')).toHaveLength(10)

    const brightness = within(pictureSection).getByLabelText<HTMLInputElement>('亮度')
    brightness.value = '35'
    brightness.dispatchEvent(new Event('input'))
    expect(setGrading).toHaveBeenCalledWith('brightness', 35)

    const hdrToggle = within(displaySection).getByRole<HTMLInputElement>('switch', { name: '禁用HDR' })
    hdrToggle.checked = true
    hdrToggle.dispatchEvent(new Event('change'))
    expect(setDisabledHDR).toHaveBeenCalledWith(true)

    expect(queryByRole(host, 'button', { name: '重置色彩' })).toBeNull()
    expect(queryByRole(host, 'button', { name: '重置' })).toBeNull()

    status.value = { kind: 'recovering' }
    await nextTick()
    const recoveringAlert = host.querySelector('[role="status"]')!
    expect(recoveringAlert.textContent).toContain('正在恢复 WebGL2 色彩渲染')
    expect(recoveringAlert.compareDocumentPosition(pictureSection) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(portraitSection).getByLabelText<HTMLInputElement>('磨皮').matches(':disabled')).toBe(false)
    expect(portraitSection.querySelector<HTMLSelectElement>('select')!.matches(':disabled')).toBe(false)

    status.value = {
      kind: 'unavailable',
      reason: 'no-webgl2',
      message: '当前浏览器不支持 WebGL2，无法应用色彩处理，已恢复原画',
    }
    await nextTick()
    const unavailableAlert = host.querySelector('[role="status"]')!
    expect(unavailableAlert.textContent).toContain('当前浏览器不支持 WebGL2，无法应用色彩处理，已恢复原画')
    expect(unavailableAlert.compareDocumentPosition(pictureSection) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(portraitSection).getByLabelText<HTMLInputElement>('磨皮').matches(':disabled')).toBe(false)
    expect(portraitSection.querySelector<HTMLSelectElement>('select')!.matches(':disabled')).toBe(false)
  }
  finally {
    app.unmount()
    host.remove()
  }
})

it('支持美颜的内核在人像分组直接展示可用磨皮与模式控件，无美颜开关和运行状态文案', () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp({ setup: () => () => h(VideoColorSettings) })
  app.mount(host)
  try {
    const portraitSection = getByRole(host, 'region', { name: '人像' })

    expect(within(portraitSection).queryByLabelText('人像美颜（实验）')).toBeNull()
    expect(portraitSection.querySelector('[role="status"]')).toBeNull()

    const whitening = within(portraitSection).getByLabelText<HTMLInputElement>('美白')
    const select = portraitSection.querySelector<HTMLSelectElement>('select')!
    const smoothing = within(portraitSection).getByLabelText<HTMLInputElement>('磨皮')
    expect(select.matches(':disabled')).toBe(false)
    expect(smoothing.matches(':disabled')).toBe(false)
    expect(smoothing.value).toBe('0')
    expect(whitening.matches(':disabled')).toBe(false)

    whitening.value = '30'
    whitening.dispatchEvent(new Event('input'))
    expect(setGrading).toHaveBeenCalledWith('skinWhitening', 30)

    select.value = 'gan'
    select.dispatchEvent(new Event('change'))
    expect(setBeautyMode).toHaveBeenCalledWith('gan')

    smoothing.value = '75'
    smoothing.dispatchEvent(new Event('input'))
    expect(setBeautySmoothing).toHaveBeenCalledWith(0.75)
  }
  finally {
    app.unmount()
    host.remove()
  }
})

it('所有表单控件通过 label/output 与对应 id 关联，并同步展示滑块数值', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp({ setup: () => () => h(VideoColorSettings) })
  app.mount(host)
  try {
    const pictureSection = getByRole(host, 'region', { name: '画面调节' })
    const portraitSection = getByRole(host, 'region', { name: '人像' })
    const displaySection = getByRole(host, 'region', { name: '显示与调试' })

    const brightness = within(pictureSection).getByLabelText<HTMLInputElement>('亮度')
    expect(brightness.id).toBeTruthy()
    expect(pictureSection.querySelector(`label[for="${brightness.id}"]`)?.textContent).toBe('亮度')
    const brightnessOutput = pictureSection.querySelector<HTMLOutputElement>(`output[for="${brightness.id}"]`)
    expect(brightnessOutput?.textContent).toBe('0')

    brightness.value = '25'
    brightness.dispatchEvent(new Event('input'))
    await nextTick()
    expect(brightnessOutput?.textContent).toBe('25')

    const smoothing = within(portraitSection).getByLabelText<HTMLInputElement>('磨皮')
    expect(smoothing.id).toBeTruthy()
    expect(portraitSection.querySelector(`label[for="${smoothing.id}"]`)?.textContent).toBe('磨皮')
    const smoothingOutput = portraitSection.querySelector<HTMLOutputElement>(`output[for="${smoothing.id}"]`)
    expect(smoothingOutput?.textContent).toBe('0')

    smoothing.value = '60'
    smoothing.dispatchEvent(new Event('input'))
    await nextTick()
    expect(smoothingOutput?.textContent).toBe('60')

    const modeSelect = within(portraitSection).getByLabelText<HTMLSelectElement>('磨皮模式')
    expect(modeSelect.id).toBeTruthy()
    expect(portraitSection.querySelector(`label[for="${modeSelect.id}"]`)?.textContent).toContain('磨皮模式')

    const hdrGroup = within(displaySection).getByRole('group', { name: 'HDR设置' })
    const hdrToggle = within(hdrGroup).getByLabelText<HTMLInputElement>('禁用HDR')
    expect(hdrToggle.id).toBeTruthy()
    expect(hdrGroup.querySelector(`label[for="${hdrToggle.id}"]`)?.textContent).toBe('禁用HDR')

    const debugToggle = within(displaySection).getByLabelText<HTMLInputElement>('视频色彩调试面板')
    expect(debugToggle.id).toBeTruthy()
    expect(displaySection.querySelector(`label[for="${debugToggle.id}"]`)?.textContent).toBe('视频色彩调试面板')
  }
  finally {
    app.unmount()
    host.remove()
  }
})

it('支持分组重置按钮状态联动与按分组独立重置', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp({ setup: () => () => h(VideoColorSettings) })
  app.mount(host)
  try {
    const pictureSection = getByRole(host, 'region', { name: '画面调节' })
    const portraitSection = getByRole(host, 'region', { name: '人像' })
    const displaySection = getByRole(host, 'region', { name: '显示与调试' })

    const pictureReset = within(pictureSection).getByRole('button', { name: '重置画面调节' }) as HTMLButtonElement
    const portraitReset = within(portraitSection).getByRole('button', { name: '重置人像' }) as HTMLButtonElement
    const displayReset = within(displaySection).getByRole('button', { name: '重置显示与调试' }) as HTMLButtonElement

    expect(pictureReset.disabled).toBe(true)
    expect(portraitReset.disabled).toBe(true)
    expect(displayReset.disabled).toBe(true)

    grading.brightness = 30
    beautyMode.value = 'gan'
    debugVisible.value = true
    await nextTick()

    expect(pictureReset.disabled).toBe(false)
    expect(portraitReset.disabled).toBe(false)
    expect(displayReset.disabled).toBe(false)

    pictureReset.click()
    await nextTick()
    expect(resetGroup).toHaveBeenCalledWith('picture')
    expect(pictureReset.disabled).toBe(true)
    expect(portraitReset.disabled).toBe(false)
    expect(displayReset.disabled).toBe(false)

    portraitReset.click()
    await nextTick()
    expect(resetGroup).toHaveBeenCalledWith('portrait')
    expect(portraitReset.disabled).toBe(true)
    expect(displayReset.disabled).toBe(false)

    displayReset.click()
    await nextTick()
    expect(resetGroup).toHaveBeenCalledWith('display')
    expect(displayReset.disabled).toBe(true)
  }
  finally {
    app.unmount()
    host.remove()
  }
})

it('滑块修改后展示单项重置按钮，点击重置并恢复焦点到对应滑块，双击滑块也可重置', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp({ setup: () => () => h(VideoColorSettings) })
  app.mount(host)
  try {
    const pictureSection = getByRole(host, 'region', { name: '画面调节' })
    const portraitSection = getByRole(host, 'region', { name: '人像' })

    expect(within(pictureSection).queryByRole('button', { name: '重置亮度' })).toBeNull()
    expect(within(pictureSection).queryByRole('button', { name: '重置高光' })).toBeNull()
    expect(within(portraitSection).queryByRole('button', { name: '重置美白' })).toBeNull()
    expect(within(portraitSection).queryByRole('button', { name: '重置磨皮' })).toBeNull()

    grading.brightness = 25
    grading.highlights = -20
    grading.skinWhitening = 40
    beautySmoothing.value = 0.5
    await nextTick()

    expect(within(pictureSection).queryByRole('button', { name: '重置对比度' })).toBeNull()
    const resetBrightness = within(pictureSection).getByRole('button', { name: '重置亮度' }) as HTMLButtonElement
    const resetHighlights = within(pictureSection).getByRole('button', { name: '重置高光' }) as HTMLButtonElement
    const resetWhitening = within(portraitSection).getByRole('button', { name: '重置美白' }) as HTMLButtonElement
    const resetSmoothing = within(portraitSection).getByRole('button', { name: '重置磨皮' }) as HTMLButtonElement

    const brightnessInput = within(pictureSection).getByLabelText<HTMLInputElement>('亮度')
    const highlightsInput = within(pictureSection).getByLabelText<HTMLInputElement>('高光')
    const whiteningInput = within(portraitSection).getByLabelText<HTMLInputElement>('美白')
    const smoothingInput = within(portraitSection).getByLabelText<HTMLInputElement>('磨皮')

    resetBrightness.focus()
    resetBrightness.click()
    await nextTick()
    expect(resetGrading).toHaveBeenCalledWith('brightness')
    expect(within(pictureSection).queryByRole('button', { name: '重置亮度' })).toBeNull()
    expect(document.activeElement).toBe(brightnessInput)
    expect(resetHighlights.isConnected).toBe(true)

    resetWhitening.focus()
    resetWhitening.click()
    await nextTick()
    expect(resetGrading).toHaveBeenCalledWith('skinWhitening')
    expect(within(portraitSection).queryByRole('button', { name: '重置美白' })).toBeNull()
    expect(document.activeElement).toBe(whiteningInput)

    resetSmoothing.focus()
    resetSmoothing.click()
    await nextTick()
    expect(resetBeautySmoothing).toHaveBeenCalledOnce()
    expect(within(portraitSection).queryByRole('button', { name: '重置磨皮' })).toBeNull()
    expect(document.activeElement).toBe(smoothingInput)

    highlightsInput.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await nextTick()
    expect(resetGrading).toHaveBeenCalledWith('highlights')
    expect(within(pictureSection).queryByRole('button', { name: '重置高光' })).toBeNull()

    resetGrading.mockClear()
    highlightsInput.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    expect(resetGrading).not.toHaveBeenCalled()
  }
  finally {
    app.unmount()
    host.remove()
  }
})
