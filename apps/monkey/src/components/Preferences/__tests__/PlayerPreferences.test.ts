// @vitest-environment jsdom

import type { PlayerPreferenceSection } from '../sections'
import { PlayerCoreType } from '@115master/player-session'
import { PopupHost } from '@115master/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { userSettings } from '@/utils/userSettings'
import PlayerPreferences from '../PlayerPreferences'

const apps: ReturnType<typeof createApp>[] = []
const initialPlayerPreferences = structuredClone(userSettings.value.player)

function unmountAll() {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
}

function mountPlayerPreferences(tab: PlayerPreferenceSection) {
  unmountAll()
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => h(PopupHost, null, {
      default: () => h(PlayerPreferences, { tab }),
    }),
  })
  app.mount(root)
  apps.push(app)
  return root
}

function getSectionNames(root: ParentNode) {
  return [...root.querySelectorAll<HTMLElement>('section')].map((section) => {
    const ariaLabel = section.getAttribute('aria-label')
    if (ariaLabel)
      return ariaLabel
    const labelledBy = section.getAttribute('aria-labelledby')
    return labelledBy ? document.getElementById(labelledBy)?.textContent?.trim() ?? '' : ''
  })
}

function getLabel(root: ParentNode, text: string) {
  const label = [...root.querySelectorAll('label')].find(item => item.textContent?.trim() === text)
  expect(label, `label "${text}"`).toBeDefined()
  return label!
}

function getControlByLabel<T extends HTMLElement>(root: ParentNode, text: string) {
  const label = getLabel(root, text)
  const id = label.getAttribute('for')
  expect(id, `for attribute on label "${text}"`).toBeTruthy()
  const control = document.getElementById(id!) as T | null
  expect(control, `control for "${text}"`).not.toBeNull()
  return { label, control: control! }
}

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  userSettings.value.player = {
    ...structuredClone(initialPlayerPreferences),
    autoPlay: false,
    autoPlayNext: true,
    autoPlayNextCountdownSeconds: 5,
    longPressPlaybackRate: 3,
    seekSeconds: 5,
    highSpeedSeekSeconds: 30,
    percentageSeek: 5,
    preferredCore: 'auto',
    thumbnailQuality: 'auto',
    autoLoadThumbnails: false,
    thumbnailsSamplingInterval: 60,
    progressBarLayout: 'separate',
    showSearch: false,
    showMagnetDownload: false,
    showUploadTasks: false,
    captureAutoSave: false,
    captureIncludeSubtitle: true,
    captureGifPreset: 'standard',
  }
})

afterEach(() => {
  unmountAll()
  userSettings.value.player = structuredClone(initialPlayerPreferences)
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('player preferences', () => {
  it('exposes accessible landmark region names for all groups', () => {
    const playRoot = mountPlayerPreferences('play')
    expect(getSectionNames(playRoot)).toEqual(['控制', '播放核心', '预览图', '截图 / 截取'])

    const controlsRoot = mountPlayerPreferences('controls')
    expect(getSectionNames(controlsRoot)).toEqual(['控制栏'])
    expect(controlsRoot.textContent).not.toContain('截取入口')
  })

  it('associates labels with controls across all eight previously unlinked rows', async () => {
    const playRoot = mountPlayerPreferences('play')

    const playSwitches = [
      { label: '自动播放', key: 'autoPlay' },
      { label: '自动播放下一集', key: 'autoPlayNext' },
      { label: '全片后台预加载', key: 'autoLoadThumbnails' },
      { label: '截图后自动保存到本地', key: 'captureAutoSave' },
      { label: '截图与 GIF 包含字幕', key: 'captureIncludeSubtitle' },
    ] as const

    for (const item of playSwitches) {
      const { label, control } = getControlByLabel<HTMLInputElement>(playRoot, item.label)
      expect(control.getAttribute('role')).toBe('switch')
      const before = userSettings.value.player[item.key]
      expect(control.checked).toBe(before)

      label.click()
      await nextTick()

      expect(control.checked).toBe(!before)
      expect(control.getAttribute('aria-checked')).toBe(String(!before))
      expect(userSettings.value.player[item.key]).toBe(!before)
    }

    const helpButton = playRoot.querySelector<HTMLButtonElement>('button[aria-label="自动播放帮助"]')
    expect(helpButton).not.toBeNull()
    const autoPlayBeforeHelp = userSettings.value.player.autoPlay
    helpButton!.click()
    await nextTick()
    expect(document.querySelector('[role="dialog"][aria-label="自动播放帮助"]')?.textContent).toContain('进入播放页后自动开始播放')
    expect(userSettings.value.player.autoPlay).toBe(autoPlayBeforeHelp)

    const core = getControlByLabel<HTMLSelectElement>(playRoot, '首选播放核心')
    expect(core.label.htmlFor).toBe(core.control.id)
    core.control.value = PlayerCoreType.Native
    core.control.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()
    expect(userSettings.value.player.preferredCore).toBe(PlayerCoreType.Native)

    const quality = getControlByLabel<HTMLSelectElement>(playRoot, '预览画质')
    expect(quality.label.htmlFor).toBe(quality.control.id)
    quality.control.value = 'high'
    quality.control.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()
    expect(userSettings.value.player.thumbnailQuality).toBe('high')

    const sampling = getControlByLabel<HTMLSelectElement>(playRoot, '最大采样间隔')
    expect(sampling.label.htmlFor).toBe(sampling.control.id)
    sampling.control.value = '120'
    sampling.control.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()
    expect(userSettings.value.player.thumbnailsSamplingInterval).toBe(120)

    const gifPreset = getControlByLabel<HTMLSelectElement>(playRoot, 'GIF 画质预设')
    expect(gifPreset.label.htmlFor).toBe(gifPreset.control.id)
    gifPreset.control.value = 'clear'
    gifPreset.control.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()
    expect(userSettings.value.player.captureGifPreset).toBe('clear')

    const controlsRoot = mountPlayerPreferences('controls')
    const controlSwitches = [
      { label: '显示搜索', key: 'showSearch' },
      { label: '显示离线下载入口', key: 'showMagnetDownload' },
      { label: '显示上传任务', key: 'showUploadTasks' },
    ] as const

    for (const item of controlSwitches) {
      const { label, control } = getControlByLabel<HTMLInputElement>(controlsRoot, item.label)
      expect(control.getAttribute('role')).toBe('switch')
      const before = userSettings.value.player[item.key]
      expect(control.checked).toBe(before)

      label.click()
      await nextTick()

      expect(control.checked).toBe(!before)
      expect(control.getAttribute('aria-checked')).toBe(String(!before))
      expect(userSettings.value.player[item.key]).toBe(!before)
    }
  })

  it('does not coerce numeric preferences to zero on input and rolls back invalid changes', async () => {
    const root = mountPlayerPreferences('play')

    const cases = [
      { label: '长按倍速', key: 'longPressPlaybackRate', initial: 3, invalid: '0', valid: 2.5 },
      { label: '快进 / 后退', key: 'seekSeconds', initial: 5, invalid: '999', valid: 15 },
    ] as const

    for (const item of cases) {
      const { control } = getControlByLabel<HTMLInputElement>(root, item.label)
      expect(control.value).toBe(String(item.initial))

      control.value = ''
      control.dispatchEvent(new Event('input', { bubbles: true }))
      await nextTick()
      expect(userSettings.value.player[item.key]).toBe(item.initial)

      control.dispatchEvent(new Event('change', { bubbles: true }))
      await nextTick()
      expect(userSettings.value.player[item.key]).toBe(item.initial)
      expect(control.value).toBe(String(item.initial))

      control.value = item.invalid
      control.dispatchEvent(new Event('change', { bubbles: true }))
      await nextTick()
      expect(userSettings.value.player[item.key]).toBe(item.initial)
      expect(control.value).toBe(String(item.initial))

      control.value = String(item.valid)
      control.dispatchEvent(new Event('change', { bubbles: true }))
      await nextTick()
      expect(userSettings.value.player[item.key]).toBe(item.valid)
      expect(control.value).toBe(String(item.valid))
    }
  })

  it('validates countdown input and exposes error status through FieldRow', async () => {
    const root = mountPlayerPreferences('play')
    const { label: parentLabel } = getControlByLabel<HTMLInputElement>(root, '自动播放下一集')
    const { label: countdownLabel, control } = getControlByLabel<HTMLInputElement>(root, '倒计时')
    const parentRow = parentLabel.closest('.ui-field-row')
    const countdownRow = countdownLabel.closest('.ui-field-row')
    expect(parentRow?.parentElement?.classList.contains('ui-field-group__body')).toBe(true)
    expect(countdownRow?.parentElement).toBe(parentRow?.parentElement)
    expect(countdownRow?.classList.contains('ui-field-row--indent')).toBe(true)

    control.value = '0'
    control.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()

    expect(userSettings.value.player.autoPlayNextCountdownSeconds).toBe(5)
    expect(control.value).toBe('5')
    expect(control.getAttribute('aria-invalid')).toBe('true')
    const describedBy = control.getAttribute('aria-describedby')
    expect(describedBy).toBeTruthy()
    expect(document.getElementById(describedBy!)?.textContent?.trim()).toBe('请输入 1–60 的整数秒')

    control.value = '12'
    control.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()

    expect(userSettings.value.player.autoPlayNextCountdownSeconds).toBe(12)
    expect(control.value).toBe('12')
    expect(control.getAttribute('aria-invalid')).toBeNull()
  })

  it('orders preferred core options with AvPlayer after auto and updates help text per selected core', async () => {
    const root = mountPlayerPreferences('play')
    const { control } = getControlByLabel<HTMLSelectElement>(root, '首选播放核心')

    expect([...control.options].map(option => ({
      value: option.value,
      label: option.textContent?.trim(),
    }))).toEqual([
      { value: 'auto', label: '自动（推荐）' },
      { value: PlayerCoreType.AvPlayer, label: 'AvPlayer' },
      { value: PlayerCoreType.Mp4, label: 'xgplayer-mp4' },
      { value: PlayerCoreType.Native, label: 'Native' },
    ])

    const helpButton = root.querySelector<HTMLButtonElement>('button[aria-label="播放核心帮助"]')
    expect(helpButton).not.toBeNull()
    helpButton!.click()
    await nextTick()

    async function selectCore(value: PlayerCoreType) {
      control.value = value
      control.dispatchEvent(new Event('change', { bubbles: true }))
      await nextTick()
    }

    const dialog = () => document.querySelector('[role="dialog"][aria-label="播放核心帮助"]')?.textContent ?? ''
    expect(dialog()).toContain('原画优先使用所选核心，不适用或播放失败时自动切换。下次加载视频时生效。')
    expect(dialog()).toContain('原画默认优先使用 AvPlayer（MP4、MOV、MKV、AVI、RM、RMVB、WMV、ASF、ISO），其余格式使用浏览器原生播放。')
    expect(dialog()).toContain('播放转码流（HLS）时优先使用 HLS.js，浏览器支持原生 HLS 时可回退。原画无法播放时会尝试可用的转码流。')

    await selectCore(PlayerCoreType.Mp4)
    expect(dialog()).toContain('适用于 MP4 和部分 MOV 文件。')
    expect(dialog()).not.toContain('默认优先使用 AvPlayer')

    await selectCore(PlayerCoreType.AvPlayer)
    expect(dialog()).toContain('目前适用于 MP4、MOV、MKV、AVI、RM、RMVB、WMV、ASF、ISO；ISO 支持未加密蓝光/DVD 的默认标题播放，不支持光盘菜单。')

    await selectCore(PlayerCoreType.Native)
    expect(dialog()).toContain('原画优先使用所选核心，不适用或播放失败时自动切换。下次加载视频时生效。')
    expect(dialog()).toContain('播放转码流（HLS）时优先使用 HLS.js')
    expect(dialog()).not.toContain('目前适用于')
    expect(dialog()).not.toContain('默认优先使用 AvPlayer')
  })
})
