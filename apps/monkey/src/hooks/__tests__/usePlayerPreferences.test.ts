// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

afterEach(() => {
  localStorage.clear()
  vi.resetModules()
})

it('为已有播放器偏好补充字幕显示默认值', async () => {
  localStorage.setItem('x-player-preferences', JSON.stringify({ volume: 35 }))
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  const preferences = usePlayerPreferences()

  expect(preferences.value.volume).toBe(35)
  expect(preferences.value.subtitleAppearance).toEqual({ size: 100, position: 24, style: 'background', backgroundTransparency: 0 })
})

it('保存字幕显示偏好供其他视频使用', async () => {
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  const preferences = usePlayerPreferences()
  preferences.value.subtitleAppearance = { size: 120, position: 40, style: 'outline', backgroundTransparency: 50 }
  await nextTick()

  expect(JSON.parse(localStorage.getItem('x-player-preferences')!).subtitleAppearance)
    .toEqual({ size: 120, position: 40, style: 'outline', backgroundTransparency: 50 })
  expect(usePlayerPreferences().value.subtitleAppearance).toEqual({ size: 120, position: 40, style: 'outline', backgroundTransparency: 50 })
})

it('为已有字幕外观补充透明度，同时保留已保存的字号和样式', async () => {
  localStorage.setItem('x-player-preferences', JSON.stringify({ subtitleAppearance: { size: 120, position: 40, style: 'outline' } }))
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  expect(usePlayerPreferences().value.subtitleAppearance).toEqual({ size: 120, position: 40, style: 'outline', backgroundTransparency: 0 })
})
