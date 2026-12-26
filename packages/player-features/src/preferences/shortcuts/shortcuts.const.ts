import type { ActionGroup, KeyBindings } from '@115master/shared/shortcuts'

/** 动作分组定义 */
export const ACTION_GROUPS = {
  PLAY: { key: 'play', name: '播放 / 进度' },
  SOUND: { key: 'sound', name: '声音' },
  EPISODE: { key: 'episode', name: '播放列表 / 画质' },
  SUBTITLE: { key: 'subtitle', name: '字幕' },
  WINDOW: { key: 'window', name: '窗口' },
  TRANSFORM: { key: 'transform', name: '画面变换' },
  ENHANCE: { key: 'enhance', name: '视频色彩' },
  CAPTURE: { key: 'capture', name: '截图 / 截取' },
  EXTERNAL: { key: 'external', name: '扩展功能' },
  OTHER: { key: 'other', name: '其他' },
} as const satisfies Record<string, ActionGroup>

/** 默认动作绑定键   */
export const DEFAULT_ACTION_KEY_BINDINGS = {
  // play
  togglePlay: ['Space'],
  fastForward: ['ArrowRight', 'd'],
  fastBackward: ['ArrowLeft', 'a'],
  highFastForward: ['ArrowUp', 'w'],
  highFastBackward: ['ArrowDown', 's'],
  percentageFastForward: [],
  percentageFastBackward: [],
  progress: ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'],
  playbackRateUp: [],
  playbackRateDown: [],
  playbackRateReset: [],

  // sound
  volumeUp: ['='],
  volumeDown: ['-'],
  toggleMute: ['m'],

  // subtitle
  toggleSubtitle: ['c'],
  nextSubtitle: [],
  prevSubtitle: [],

  // window
  toggleFullscreen: ['f'],
  togglePictureInPicture: ['p'],

  // episode
  toggleShowSider: ['\\'],
  playPrevious: ['['],
  playNext: [']'],
  qualityDown: ['q'],

  // transform
  rotateLeft: ['Shift+['],
  rotateRight: ['Shift+]'],
  resetRotation: ['Shift+`'],
  toggleFlipX: ['Shift+\\'],
  toggleFlipY: ['Shift+-'],

  // enhance
  brightnessUp: [],
  brightnessDown: [],
  contrastUp: [],
  contrastDown: [],
  highlightsUp: [],
  highlightsDown: [],
  shadowsUp: [],
  shadowsDown: [],
  saturationUp: [],
  saturationDown: [],
  colorTempUp: [],
  colorTempDown: [],
  hueUp: [],
  hueDown: [],
  skinWhiteningUp: [],
  skinWhiteningDown: [],
  sharpnessUp: [],
  sharpnessDown: [],
  resetVideoEnhance: [],
  hdr: [],

  // capture
  captureScreenshot: ['Shift+c'],
  captureQuickGif: ['g'],
  toggleClipMode: ['x'],
  clipSetStart: ['i'],
  clipSetEnd: ['o'],
  clipToggleLoop: ['l'],

  // other
  shortcuts: ['Shift+k'],
  playbackInfo: ['Shift+s'],
} satisfies Record<string, KeyBindings>

export type DefaultActionKey = keyof typeof DEFAULT_ACTION_KEY_BINDINGS
