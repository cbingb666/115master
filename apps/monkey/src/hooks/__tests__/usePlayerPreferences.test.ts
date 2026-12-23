// @vitest-environment jsdom

import { queryObjects } from 'node:v8'
import { PlayerCoreType } from '@115master/player-session'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'

afterEach(() => {
  localStorage.clear()
  vi.resetModules()
})

it('首次使用播放器偏好的组件卸载后可回收，偏好仍双向同步', async () => {
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  const { userSettings } = await import('@/utils/userSettings')
  class PreviewState {}

  function mountPreview() {
    const app = createApp({
      setup() {
        return { state: new PreviewState(), preferences: usePlayerPreferences() }
      },
      render: () => null,
    })
    app.mount(document.createElement('div'))
    expect(queryObjects(PreviewState)).toBe(1)
    app.unmount()
  }

  mountPreview()
  await nextTick()
  expect(queryObjects(PreviewState)).toBe(0)
  const preferences = usePlayerPreferences()
  userSettings.value.player = { ...userSettings.value.player, volume: 35 }
  expect(preferences.value.volume).toBe(35)
  preferences.value.subtitleAppearance.size = 120
  expect(JSON.parse(localStorage.getItem('115Master_user_settings')!).player.subtitleAppearance.size).toBe(120)
})

it.each([undefined, 'invalid', 720, null])('未设置或无效预览画质 %j 使用自动', async (thumbnailQuality) => {
  localStorage.setItem('115Master_user_settings', JSON.stringify({ player: { thumbnailQuality } }))
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  expect(usePlayerPreferences().value.thumbnailQuality).toBe('auto')
})

it.each(['auto', 'high', 'medium', 'low'] as const)('预览画质 %s 保存后可恢复', async (thumbnailQuality) => {
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  usePlayerPreferences().value.thumbnailQuality = thumbnailQuality === 'auto' ? 'low' : 'auto'
  usePlayerPreferences().value.thumbnailQuality = thumbnailQuality
  vi.resetModules()
  const reopened = await import('../usePlayerPreferences')
  expect(reopened.usePlayerPreferences().value.thumbnailQuality).toBe(thumbnailQuality)
})

it('默认使用独立进度条布局，保存紧凑布局后可恢复', async () => {
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  const preferences = usePlayerPreferences()
  expect(preferences.value.progressBarLayout).toBe('separate')
  preferences.value.progressBarLayout = 'compact'
  vi.resetModules()
  const reopened = await import('../usePlayerPreferences')
  expect(reopened.usePlayerPreferences().value.progressBarLayout).toBe('compact')
})

it('对无效进度条布局使用默认值', async () => {
  localStorage.setItem('x-player-preferences', JSON.stringify({ progressBarLayout: 'invalid' }))
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  expect(usePlayerPreferences().value.progressBarLayout).toBe('separate')
})

it('为已有播放器偏好补充字幕显示默认值', async () => {
  localStorage.setItem('x-player-preferences', JSON.stringify({ volume: 35 }))
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  const preferences = usePlayerPreferences()

  expect(preferences.value.volume).toBe(35)
  expect(preferences.value.subtitleAppearance).toEqual({ size: 100, position: 48, style: 'outline', backgroundEnabled: false, outlineEnabled: true, outlineStyle: 'classic', backgroundTransparency: 50, textColor: '#ffffff', backgroundColor: '#000000', unifiedStyle: true })
})

it('保存字幕显示偏好供其他视频使用', async () => {
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  const preferences = usePlayerPreferences()
  preferences.value.subtitleAppearance = { size: 120, position: 40, style: 'outline', backgroundTransparency: 50 }
  await nextTick()

  expect(JSON.parse(localStorage.getItem('115Master_user_settings')!).player.subtitleAppearance)
    .toEqual({ size: 120, position: 40, style: 'outline', backgroundTransparency: 50 })
  expect(usePlayerPreferences().value.subtitleAppearance).toEqual({ size: 120, position: 40, style: 'outline', backgroundTransparency: 50 })
})

it('为已有字幕外观补充透明度，同时保留已保存的字号和样式', async () => {
  localStorage.setItem('x-player-preferences', JSON.stringify({ subtitleAppearance: { size: 120, position: 40, style: 'outline' } }))
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  expect(usePlayerPreferences().value.subtitleAppearance).toEqual({ size: 120, position: 40, style: 'outline', outlineStyle: 'soft', backgroundTransparency: 50, textColor: '#ffffff', backgroundColor: '#000000', unifiedStyle: true, backgroundEnabled: false, outlineEnabled: true })
})

it('保留已保存的完全不透明底色', async () => {
  localStorage.setItem('x-player-preferences', JSON.stringify({ subtitleAppearance: { backgroundTransparency: 0 } }))
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  expect(usePlayerPreferences().value.subtitleAppearance).toMatchObject({ backgroundTransparency: 0, style: 'background' })
})

it('保存字幕与底色颜色，并在重新打开播放器后恢复', async () => {
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  const preferences = usePlayerPreferences()
  preferences.value.subtitleAppearance = { ...preferences.value.subtitleAppearance, textColor: '#ffff00', backgroundColor: '#123456', unifiedStyle: true }
  await nextTick()
  vi.resetModules()
  const reopened = await import('../usePlayerPreferences')
  expect(reopened.usePlayerPreferences().value.subtitleAppearance).toMatchObject({ textColor: '#ffff00', backgroundColor: '#123456', unifiedStyle: true })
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

it('保存并恢复自定义还原倍速快捷键，默认保持不绑定', async () => {
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  const preferences = usePlayerPreferences()
  expect(preferences.value.shortcutsPreference).toEqual({ actionKeyBindings: {} })

  preferences.value.shortcutsPreference.actionKeyBindings.playbackRateReset = ['r']
  await nextTick()

  expect(JSON.parse(localStorage.getItem('115Master_user_settings')!).player.shortcutsPreference).toEqual({
    actionKeyBindings: { playbackRateReset: ['r'] },
  })
  vi.resetModules()
  const reopened = await import('../usePlayerPreferences')
  expect(reopened.usePlayerPreferences().value.shortcutsPreference.actionKeyBindings).toEqual({ playbackRateReset: ['r'] })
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

it('将整组旧播放器偏好迁入统一设置，并补充自动连播和倒计时默认值', async () => {
  localStorage.setItem('115Master_user_settings', JSON.stringify({ theme: 'dark', searchHistory: ['电影'] }))
  const legacy = {
    volume: 35,
    muted: false,
    playbackRate: 1.5,
    showPlaylist: true,
    autoLoadThumbnails: false,
    disabledHDR: true,
    thumbnailsSamplingInterval: 120,
    autoPlay: false,
    quality: 720,
    longPressPlaybackRate: 4,
    seekSeconds: 8,
    highSpeedSeekSeconds: 45,
    percentageSeek: 15,
    shortcutsPreference: { actionKeyBindings: { play: [], statistics: ['Shift+s'] } },
    subtitleAppearance: { size: 120, position: 40, style: 'outline' },
  }
  localStorage.setItem('x-player-preferences', JSON.stringify(legacy))
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  const preferences = usePlayerPreferences()

  expect(preferences.value).toMatchObject({
    ...legacy,
    autoSwitchOnBuffering: true,
    autoPlayNext: true,
    autoPlayNextCountdownSeconds: 5,
    shortcutsPreference: { actionKeyBindings: { play: [], playbackInfo: ['Shift+s'] } },
    subtitleAppearance: { ...legacy.subtitleAppearance, outlineStyle: 'soft' },
  })
  expect(preferences.value.shortcutsPreference.actionKeyBindings).not.toHaveProperty('statistics')
  expect(JSON.parse(localStorage.getItem('115Master_user_settings')!)).toMatchObject({
    theme: 'dark',
    searchHistory: ['电影'],
    player: preferences.value,
  })
  expect(localStorage.getItem('x-player-preferences')).toBeNull()
})

it('播放器的嵌套修改、自动连播开关和倒计时统一持久化，重新加载后恢复', async () => {
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  const { userSettings } = await import('@/utils/userSettings')
  const preferences = usePlayerPreferences()
  expect(preferences.value.autoPlayNext).toBe(true)
  expect(preferences.value.autoPlayNextCountdownSeconds).toBe(5)
  expect(preferences.value.autoSwitchOnBuffering).toBe(true)
  preferences.value.autoSwitchOnBuffering = false
  preferences.value.autoPlayNext = false
  preferences.value.autoPlayNextCountdownSeconds = 12
  preferences.value.subtitleAppearance.position = 36
  preferences.value.shortcutsPreference.actionKeyBindings.play = []
  await nextTick()
  userSettings.value.theme = 'light'

  vi.resetModules()
  const reopened = await import('../usePlayerPreferences')
  expect(reopened.usePlayerPreferences().value).toMatchObject({
    autoSwitchOnBuffering: false,
    autoPlayNext: false,
    autoPlayNextCountdownSeconds: 12,
    subtitleAppearance: { position: 36 },
    shortcutsPreference: { actionKeyBindings: { play: [] } },
  })
  expect(JSON.parse(localStorage.getItem('115Master_user_settings')!).theme).toBe('light')
  expect(localStorage.getItem('x-player-preferences')).toBeNull()
})

it.each([0, 61, 1.5, '5'])('无效的自动连播倒计时 %j 恢复为默认值', async (autoPlayNextCountdownSeconds) => {
  localStorage.setItem('115Master_user_settings', JSON.stringify({ player: { autoPlayNextCountdownSeconds } }))
  const { usePlayerPreferences } = await import('../usePlayerPreferences')

  expect(usePlayerPreferences().value.autoPlayNextCountdownSeconds).toBe(5)
})

it('保留用户关闭统一样式的选择', async () => {
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  const preferences = usePlayerPreferences()
  preferences.value.subtitleAppearance.unifiedStyle = false
  await nextTick()
  vi.resetModules()
  const reopened = await import('../usePlayerPreferences')
  expect(reopened.usePlayerPreferences().value.subtitleAppearance.unifiedStyle).toBe(false)
})

it.each([undefined, { volume: 35 }])('新用户及已有播放器偏好默认显示辅助入口：%j', async (player) => {
  if (player)
    localStorage.setItem('115Master_user_settings', JSON.stringify({ player }))
  const { usePlayerPreferences } = await import('../usePlayerPreferences')

  expect(usePlayerPreferences().value).toMatchObject({ showSearch: true, showMagnetDownload: true, showUploadTasks: true })
})

it('关闭辅助入口后统一持久化，重新打开播放器仍保留选择', async () => {
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  usePlayerPreferences().value.showSearch = false
  usePlayerPreferences().value.showMagnetDownload = false
  usePlayerPreferences().value.showUploadTasks = false
  await nextTick()

  expect(JSON.parse(localStorage.getItem('115Master_user_settings')!).player).toMatchObject({ showSearch: false, showMagnetDownload: false, showUploadTasks: false })
  vi.resetModules()
  const reopened = await import('../usePlayerPreferences')
  expect(reopened.usePlayerPreferences().value).toMatchObject({ showSearch: false, showMagnetDownload: false, showUploadTasks: false })
})

it.each([['background', true, false], ['outline', false, true]] as const)('迁移旧 %s 字幕样式为独立开关', async (style, backgroundEnabled, outlineEnabled) => {
  localStorage.setItem('x-player-preferences', JSON.stringify({ subtitleAppearance: { style } }))
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  expect(usePlayerPreferences().value.subtitleAppearance).toMatchObject({ backgroundEnabled, outlineEnabled })
})

it('保存并恢复同时开启的底色和描边', async () => {
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  const preferences = usePlayerPreferences()
  preferences.value.subtitleAppearance = { ...preferences.value.subtitleAppearance, backgroundEnabled: true, outlineEnabled: true }
  await nextTick()
  vi.resetModules()
  const reopened = await import('../usePlayerPreferences')
  expect(reopened.usePlayerPreferences().value.subtitleAppearance).toMatchObject({ backgroundEnabled: true, outlineEnabled: true })
})

it.each([undefined, { volume: 35 }])('新用户及旧偏好默认自动选择播放核心：%j', async (player) => {
  if (player)
    localStorage.setItem('115Master_user_settings', JSON.stringify({ player }))
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  expect(usePlayerPreferences().value.preferredCore).toBe('auto')
})

it.each([PlayerCoreType.Hls, 'unknown', '', null, 1, {}])('无效的播放核心偏好 %j 恢复为自动', async (preferredCore) => {
  localStorage.setItem('115Master_user_settings', JSON.stringify({ player: { preferredCore } }))
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  expect(usePlayerPreferences().value.preferredCore).toBe('auto')
})

it.each(['auto', PlayerCoreType.Native, PlayerCoreType.Mp4, PlayerCoreType.AvPlayer] as const)('保存播放核心 %s 并在重新打开后恢复', async (preferredCore) => {
  const { usePlayerPreferences } = await import('../usePlayerPreferences')
  usePlayerPreferences().value.preferredCore = preferredCore === 'auto' ? PlayerCoreType.Native : 'auto'
  usePlayerPreferences().value.preferredCore = preferredCore
  await nextTick()
  expect(JSON.parse(localStorage.getItem('115Master_user_settings')!).player.preferredCore).toBe(preferredCore)
  vi.resetModules()
  const reopened = await import('../usePlayerPreferences')
  expect(reopened.usePlayerPreferences().value.preferredCore).toBe(preferredCore)
})
