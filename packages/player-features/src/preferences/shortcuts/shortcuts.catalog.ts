import type { ActionMetadata, ShortcutsCatalog } from '@115master/shared/shortcuts'
import type { ColorGradingKey } from '../../videoColor/engine/params.js'
import type { DefaultActionKey } from './shortcuts.const.js'
import { withGroup } from '@115master/shared/shortcuts'
import { COLOR_GRADING_SPECS } from '../../videoColor/engine/params.js'
import { ACTION_GROUPS, DEFAULT_ACTION_KEY_BINDINGS } from './shortcuts.const.js'

type ColorGradingShortcutKey = `${ColorGradingKey}${'Up' | 'Down'}`

export function mapColorGradingShortcuts<T>(
  create: (key: ColorGradingKey, name: string, direction: 1 | -1) => T,
): Record<ColorGradingShortcutKey, T> {
  const keys = Object.keys(COLOR_GRADING_SPECS) as ColorGradingKey[]
  return Object.fromEntries(keys.flatMap((key) => {
    const { name } = COLOR_GRADING_SPECS[key]
    return [
      [`${key}Up`, create(key, name, 1)],
      [`${key}Down`, create(key, name, -1)],
    ]
  })) as Record<ColorGradingShortcutKey, T>
}

export const DEFAULT_ACTION_CATALOG = {
  ...withGroup({
    togglePlay: { name: '播放/暂停' },
    fastForward: { name: '快进' },
    fastBackward: { name: '后退' },
    highFastForward: { name: '高速快进' },
    highFastBackward: { name: '高速后退' },
    percentageFastForward: { name: '百分比快进' },
    percentageFastBackward: { name: '百分比后退' },
    progress: {
      name: '0-90% 跳转',
      maxShortcuts: 10,
      bindingSlots: ['0%', '10%', '20%', '30%', '40%', '50%', '60%', '70%', '80%', '90%'],
    },
    playbackRateUp: { name: '倍速 +' },
    playbackRateDown: { name: '倍速 -' },
    playbackRateReset: { name: '重置倍速' },
  }, ACTION_GROUPS.PLAY),
  ...withGroup({
    volumeUp: { name: '音量 +' },
    volumeDown: { name: '音量 -' },
    toggleMute: { name: '静音' },
  }, ACTION_GROUPS.SOUND),
  ...withGroup({
    toggleShowSider: { name: '播放列表' },
    playPrevious: { name: '播放上一集' },
    playNext: { name: '播放下一集' },
    qualityDown: { name: '切换画质' },
  }, ACTION_GROUPS.EPISODE),
  ...withGroup({
    toggleSubtitle: { name: '字幕' },
    nextSubtitle: { name: '下一个字幕' },
    prevSubtitle: { name: '上一个字幕' },
  }, ACTION_GROUPS.SUBTITLE),
  ...withGroup({
    toggleFullscreen: { name: '切换全屏' },
    togglePictureInPicture: { name: '切换画中画' },
  }, ACTION_GROUPS.WINDOW),
  ...withGroup({
    rotateLeft: { name: '向左旋转' },
    rotateRight: { name: '向右旋转' },
    resetRotation: { name: '重置旋转' },
    toggleFlipX: { name: '水平翻转' },
    toggleFlipY: { name: '垂直翻转' },
  }, ACTION_GROUPS.TRANSFORM),
  ...withGroup({
    ...mapColorGradingShortcuts((_key, name, direction) => ({
      name: `${name} ${direction === 1 ? '+' : '-'}`,
    })),
    resetVideoEnhance: { name: '重置视频色彩' },
    hdr: { name: '禁用HDR' },
  }, ACTION_GROUPS.ENHANCE),
  ...withGroup({
    captureScreenshot: { name: '截取当前画面' },
    captureQuickGif: { name: '快速录制 GIF' },
    toggleClipMode: { name: '截取 A-B 片段' },
    clipSetStart: { name: '设当前时间为 A 点' },
    clipSetEnd: { name: '设当前时间为 B 点' },
    clipToggleLoop: { name: 'A-B 区间循环试看' },
  }, ACTION_GROUPS.CAPTURE),
  ...withGroup({
    shortcuts: { name: '快捷键设置' },
    playbackInfo: { name: '播放信息' },
  }, ACTION_GROUPS.OTHER),
} satisfies Record<DefaultActionKey, ActionMetadata>

export function getPlayerShortcutsCatalog(extension?: ShortcutsCatalog): Required<ShortcutsCatalog> {
  return {
    actionMap: { ...DEFAULT_ACTION_CATALOG, ...extension?.actionMap },
    actionKeyBindings: { ...DEFAULT_ACTION_KEY_BINDINGS, ...extension?.actionKeyBindings },
  }
}
