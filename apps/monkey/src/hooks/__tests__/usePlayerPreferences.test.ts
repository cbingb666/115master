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
  expect(preferences.value.subtitleAppearance).toEqual({ size: 100, position: 24, style: 'outline', outlineStyle: 'classic', backgroundTransparency: 50, textColor: '#ffffff', backgroundColor: '#000000' })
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
  expect(usePlayerPreferences().value.subtitleAppearance).toEqual({ size: 120, position: 40, style: 'outline', outlineStyle: 'soft', backgroundTransparency: 50, textColor: '#ffffff', backgroundColor: '#000000' })
})

it('保留已保存的完全不透明底色', async () => {
  localStorage.setItem('x-player-preferences', JSON.stringify({ subtitleAppearance: { backgroundTransparency: 0 } }))
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  expect(usePlayerPreferences().value.subtitleAppearance).toMatchObject({ backgroundTransparency: 0, style: 'background' })
})

it('保存字幕与底色颜色，并在重新打开播放器后恢复', async () => {
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  const preferences = usePlayerPreferences()
  preferences.value.subtitleAppearance = { ...preferences.value.subtitleAppearance, textColor: '#ffff00', backgroundColor: '#123456' }
  await nextTick()
  vi.resetModules()
  const reopened = await import('../usePlayerPreferences')
  expect(reopened.usePlayerPreferences().value.subtitleAppearance).toMatchObject({ textColor: '#ffff00', backgroundColor: '#123456' })
})

for (const bindings of [['Control+i'], []]) {
  it(`将旧播放信息快捷键迁移为新名称并保留绑定 ${JSON.stringify(bindings)}`, async () => {
    localStorage.setItem('x-player-preferences', JSON.stringify({ shortcutsPreference: { actionKeyBindings: { statistics: bindings, play: ['Space'] } } }))
    const { usePlayerPreferences } = await import('../usePlayerPreferences')
    expect(usePlayerPreferences().value.shortcutsPreference.actionKeyBindings).toEqual({ playbackInfo: bindings, play: ['Space'] })
  })
}

it('新旧播放信息快捷键同时存在时保留新绑定', async () => {
  localStorage.setItem('x-player-preferences', JSON.stringify({ shortcutsPreference: { actionKeyBindings: { statistics: ['Shift+s'], playbackInfo: [] } } }))
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  expect(usePlayerPreferences().value.shortcutsPreference.actionKeyBindings).toEqual({ playbackInfo: [] })
})

it('新用户使用经典描边，所选风格在重新打开后保留', async () => {
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  const preferences = usePlayerPreferences()
  expect(preferences.value.subtitleAppearance).toMatchObject({ style: 'outline', outlineStyle: 'classic' })
  preferences.value.subtitleAppearance = { ...preferences.value.subtitleAppearance, outlineStyle: 'raised' }
  await nextTick()
  vi.resetModules()
  const reopened = await import('../usePlayerPreferences')
  expect(reopened.usePlayerPreferences().value.subtitleAppearance.outlineStyle).toBe('raised')
})

it('保留旧用户的底色样式', async () => {
  localStorage.setItem('x-player-preferences', JSON.stringify({ subtitleAppearance: { style: 'background' } }))
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  expect(usePlayerPreferences().value.subtitleAppearance.style).toBe('background')
})

it.each(['floating', 'neon'])('移除的风格 %s 恢复为经典', async (outlineStyle) => {
  localStorage.setItem('x-player-preferences', JSON.stringify({ subtitleAppearance: { style: 'outline', outlineStyle } }))
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  expect(usePlayerPreferences().value.subtitleAppearance.outlineStyle).toBe('classic')
})
