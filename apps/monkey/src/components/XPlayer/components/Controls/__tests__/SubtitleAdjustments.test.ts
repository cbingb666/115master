// @vitest-environment jsdom

import type { PlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import type { Subtitle, SubtitleAppearance } from '@/components/XPlayer/types'
import { getByRole, within } from '@testing-library/dom'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive, ref } from 'vue'
import { PlayerSymbol } from '@/components/XPlayer/hooks/usePlayerProvide'
import { DEFAULT_SUBTITLE_APPEARANCE } from '@/components/XPlayer/subtitleAppearance'
import SubtitleAdjustments from '../SubtitleAdjustments'

const sampleSubtitle: Subtitle = {
  id: 'sub-1',
  label: '本地演示.srt',
  format: 'srt',
  srclang: 'zh',
  kind: 'subtitles',
  raw: new Blob(['1\n00:00:00,000 --> 00:00:02,000\n示例字幕\n']),
}

let app: ReturnType<typeof createApp> | undefined
let host: HTMLDivElement | undefined

function mountAdjustments(options: {
  appearance?: Partial<SubtitleAppearance>
  current?: Subtitle | null
  initialDelay?: number
} = {}) {
  const current = ref<Subtitle | null>(options.current === undefined ? sampleSubtitle : options.current)
  const delay = ref(options.initialDelay ?? 0)
  const rootProps = reactive<{ subtitleAppearance: SubtitleAppearance }>({
    subtitleAppearance: { ...DEFAULT_SUBTITLE_APPEARANCE, ...options.appearance },
  })
  const adjustDelay = vi.fn((delta: number) => {
    delay.value = Math.min(10, Math.max(-10, Math.round((delay.value + delta) * 10) / 10))
  })
  const resetDelay = vi.fn(() => {
    delay.value = 0
  })
  const rootEmit = vi.fn((event: string, value: SubtitleAppearance) => {
    if (event === 'update:subtitleAppearance')
      rootProps.subtitleAppearance = value
  })

  const context = {
    rootProps,
    rootEmit,
    subtitles: {
      current,
      delay,
      adjustDelay,
      resetDelay,
    },
  } as unknown as PlayerContext

  host = document.createElement('div')
  document.body.appendChild(host)
  app = createApp({ render: () => h(SubtitleAdjustments) })
  app.provide(PlayerSymbol, context)
  app.mount(host)

  return { host, current, delay, rootProps, adjustDelay, resetDelay, rootEmit }
}

afterEach(() => {
  app?.unmount()
  app = undefined
  host?.remove()
  host = undefined
  vi.clearAllMocks()
})

it('重置字幕外观后恢复默认值并将焦点归还至统一样式开关', async () => {
  const { host, rootEmit } = mountAdjustments({
    appearance: {
      unifiedStyle: false,
      size: 130,
      outlineStyle: 'comic',
      textColor: '#ffda44',
    },
  })

  const appearanceSection = getByRole(host, 'region', { name: '字幕外观' })
  const resetButton = within(appearanceSection).getByRole<HTMLButtonElement>('button', { name: '恢复显示默认设置' })
  const unifiedSwitch = within(appearanceSection).getByRole<HTMLInputElement>('switch', { name: '统一样式' })

  expect(resetButton.disabled).toBe(false)
  expect(unifiedSwitch.checked).toBe(false)

  resetButton.focus()
  resetButton.click()
  await nextTick()

  expect(rootEmit).toHaveBeenCalledWith('update:subtitleAppearance', { ...DEFAULT_SUBTITLE_APPEARANCE })
  expect(resetButton.disabled).toBe(true)
  expect(unifiedSwitch.checked).toBe(true)
  expect(document.activeElement).toBe(unifiedSwitch)
})

it('三个外观滑杆均绑定 label 与 output[for] 并同步更新外观状态', async () => {
  const { host, rootProps } = mountAdjustments({
    appearance: {
      backgroundEnabled: true,
      backgroundTransparency: 40,
      size: 100,
      position: 48,
    },
  })

  const appearanceSection = getByRole(host, 'region', { name: '字幕外观' })

  const opacitySlider = within(appearanceSection).getByLabelText<HTMLInputElement>('背景不透明度')
  expect(opacitySlider.id).toBeTruthy()
  expect(appearanceSection.querySelector(`label[for="${opacitySlider.id}"]`)?.textContent).toBe('背景不透明度')
  const opacityOutput = appearanceSection.querySelector<HTMLOutputElement>(`output[for="${opacitySlider.id}"]`)
  expect(opacityOutput?.textContent).toBe('60%')

  opacitySlider.value = '80'
  opacitySlider.dispatchEvent(new Event('input'))
  await nextTick()
  expect(rootProps.subtitleAppearance.backgroundTransparency).toBe(20)
  expect(opacityOutput?.textContent).toBe('80%')

  const sizeSlider = within(appearanceSection).getByLabelText<HTMLInputElement>('字幕字体大小')
  expect(sizeSlider.id).toBeTruthy()
  expect(appearanceSection.querySelector(`label[for="${sizeSlider.id}"]`)?.textContent).toBe('字体大小')
  const sizeOutput = appearanceSection.querySelector<HTMLOutputElement>(`output[for="${sizeSlider.id}"]`)
  expect(sizeOutput?.textContent).toBe('100%')

  sizeSlider.value = '120'
  sizeSlider.dispatchEvent(new Event('input'))
  await nextTick()
  expect(rootProps.subtitleAppearance.size).toBe(120)
  expect(sizeOutput?.textContent).toBe('120%')

  const positionSlider = within(appearanceSection).getByLabelText<HTMLInputElement>('字幕底部距离')
  expect(positionSlider.id).toBeTruthy()
  expect(appearanceSection.querySelector(`label[for="${positionSlider.id}"]`)?.textContent).toBe('底部距离')
  const positionOutput = appearanceSection.querySelector<HTMLOutputElement>(`output[for="${positionSlider.id}"]`)
  expect(positionOutput?.textContent).toBe('48 px')

  positionSlider.value = '60'
  positionSlider.dispatchEvent(new Event('input'))
  await nextTick()
  expect(rootProps.subtitleAppearance.position).toBe(60)
  expect(positionOutput?.textContent).toBe('60 px')
})

it('通过分段单选切换描边风格与字体颜色', async () => {
  const { host, rootProps } = mountAdjustments()
  const appearanceSection = getByRole(host, 'region', { name: '字幕外观' })

  const outlineGroup = within(appearanceSection).getByRole('radiogroup', { name: '描边风格' })
  const softOutline = within(outlineGroup).getByRole<HTMLInputElement>('radio', { name: '柔和' })
  softOutline.checked = true
  softOutline.dispatchEvent(new Event('change'))
  await nextTick()
  expect(rootProps.subtitleAppearance.outlineStyle).toBe('soft')
  expect(softOutline.checked).toBe(true)

  const colorGroup = within(appearanceSection).getByRole('radiogroup', { name: '字体颜色' })
  const yellowColor = within(colorGroup).getByRole<HTMLInputElement>('radio', { name: '黄色' })
  yellowColor.checked = true
  yellowColor.dispatchEvent(new Event('change'))
  await nextTick()
  expect(rootProps.subtitleAppearance.textColor).toBe('#ffda44')
  expect(yellowColor.checked).toBe(true)
})

it('时间偏移步进器在 -10 与 +10 秒边界禁用并展示上限提示，恢复同步后焦点回到输入框', async () => {
  const { host, delay, adjustDelay, resetDelay } = mountAdjustments({ initialDelay: -9.5 })
  const delaySection = getByRole(host, 'region', { name: '时间偏移' })
  const earlierButton = within(delaySection).getByRole<HTMLButtonElement>('button', { name: '提前 0.5 秒' })
  const laterButton = within(delaySection).getByRole<HTMLButtonElement>('button', { name: '延后 0.5 秒' })
  const resetButton = within(delaySection).getByRole<HTMLButtonElement>('button', { name: '恢复同步' })
  const delayInput = within(delaySection).getByLabelText<HTMLInputElement>('时间偏移（秒）')

  expect(earlierButton.disabled).toBe(false)
  earlierButton.click()
  await nextTick()
  expect(adjustDelay).toHaveBeenCalledWith(-0.5)
  expect(earlierButton.disabled).toBe(true)
  expect(laterButton.disabled).toBe(false)
  expect(delaySection.querySelector('[role="status"]')?.textContent).toContain('已达到提前上限（10 秒）。')

  delay.value = 9.5
  await nextTick()
  expect(laterButton.disabled).toBe(false)
  laterButton.click()
  await nextTick()
  expect(adjustDelay).toHaveBeenLastCalledWith(0.5)
  expect(laterButton.disabled).toBe(true)
  expect(earlierButton.disabled).toBe(false)
  expect(delaySection.querySelector('[role="status"]')?.textContent).toContain('已达到延后上限（10 秒）。')

  resetButton.focus()
  resetButton.click()
  await nextTick()
  expect(resetDelay).toHaveBeenCalledOnce()
  expect(resetButton.disabled).toBe(true)
  expect(document.activeElement).toBe(delayInput)
})
