import type { DefaultActionKey } from './shortcuts.const.js'
import type { ShortcutControls, ShortcutHandler } from './shortcuts.runtime.types.js'
import { mapColorGradingShortcuts } from './shortcuts.catalog.js'

const ENHANCE_OFFSET = 10
const VOLUME_OFFSET = 5

/** 获取快进秒数 (从偏好设置读取) */
function getSeekSeconds(ctx: ShortcutControls): number {
  const seconds = ctx.rootPropsVm.seekSeconds.value
  // 限制在 1-300 范围内
  return Math.max(1, Math.min(300, seconds))
}

/** 获取高速快进秒数 (从偏好设置读取) */
function getHighSeekSeconds(ctx: ShortcutControls): number {
  const seconds = ctx.rootPropsVm.highSpeedSeekSeconds.value
  // 限制在 1-300 范围内
  return Math.max(1, Math.min(300, seconds))
}

export const DEFAULT_SHORTCUT_HANDLERS = {
  togglePlay: {
    keydown: (ctx) => {
      ctx.playerCore.value?.togglePlay()
    },
  },

  fastForward: {
    allowRepeat: true,
    keydown: async (ctx, event) => {
      if (event.repeat) {
        if (!ctx.playbackRate?.fastForward.value) {
          ctx.playbackRate?.startLongPressFastForward()
        }
        if (ctx.playbackRate?.fastForward.value)
          ctx.seekFeedback?.hold(ctx.playbackRate.longPressRate.value)
        return
      }
      const value = getSeekSeconds(ctx)
      ctx.playerCore.value?.skip(value)
      ctx.seekFeedback?.show(value)
    },
    keyup: async (ctx) => {
      if (ctx.playbackRate?.fastForward.value) {
        ctx.playbackRate?.stopLongPressFastForward()
        ctx.seekFeedback?.release()
      }
    },
  },

  fastBackward: {
    allowRepeat: true,
    keydown: (ctx) => {
      const value = -getSeekSeconds(ctx)
      ctx.playerCore.value?.skip(value)
      ctx.seekFeedback?.show(value)
    },
  },

  highFastForward: {
    allowRepeat: true,
    keydown: (ctx) => {
      const value = getHighSeekSeconds(ctx)
      ctx.playerCore.value?.skip(value)
      ctx.seekFeedback?.show(value)
    },
  },

  highFastBackward: {
    allowRepeat: true,
    keydown: (ctx) => {
      const value = -getHighSeekSeconds(ctx)
      ctx.playerCore.value?.skip(value)
      ctx.seekFeedback?.show(value)
    },
  },

  percentageFastForward: {
    allowRepeat: true,
    keydown: (ctx) => {
      const percentage = ctx.rootPropsVm.percentageSeek.value
      const duration = ctx.playerCore.value?.duration || 0
      const seconds = (duration * percentage) / 100
      const finalSeconds = seconds > 0 ? seconds : 1
      ctx.playerCore.value?.skip(finalSeconds)
      ctx.seekFeedback?.show(finalSeconds)
    },
  },

  percentageFastBackward: {
    allowRepeat: true,
    keydown: (ctx) => {
      const percentage = ctx.rootPropsVm.percentageSeek.value
      const duration = ctx.playerCore.value?.duration || 0
      const seconds = (duration * percentage) / 100
      const finalSeconds = seconds > 0 ? seconds : 1
      ctx.playerCore.value?.skip(-finalSeconds)
      ctx.seekFeedback?.show(-finalSeconds)
    },
  },

  progress: {
    keydown: (ctx, _event, action) => {
      const index = action.index
      const percentage = index / 10
      ctx.playerCore.value?.skip(percentage, true)

      if (ctx.hud) {
        ctx.hud.showProgressJump(index)
      }
    },
  },

  playbackRateUp: {
    allowRepeat: true,
    keydown: async (ctx) => {
      ctx.playbackRate?.up()
      ctx.hud?.showPlaybackRate()
    },
  },

  playbackRateDown: {
    allowRepeat: true,
    keydown: (ctx, event) => {
      if (event.repeat) {
        ctx.playbackRate?.downWithLowerLimit()
        ctx.hud?.showPlaybackRate()
      }
      else {
        ctx.playbackRate?.down()
        ctx.hud?.showPlaybackRate()
      }
    },
  },

  playbackRateReset: {
    keydown: (ctx) => {
      ctx.playbackRate?.reset()
      ctx.hud?.showPlaybackRate()
    },
  },

  volumeUp: {
    allowRepeat: true,
    keydown: (ctx) => {
      ctx.playerCore.value?.adjustVolume(VOLUME_OFFSET)
      ctx.hud?.showVolume()
    },
  },

  volumeDown: {
    allowRepeat: true,
    keydown: (ctx) => {
      ctx.playerCore.value?.adjustVolume(-VOLUME_OFFSET)
      ctx.hud?.showVolume()
    },
  },

  toggleMute: {
    keydown: ctx => ctx.audio.toggleMute(true),
  },

  toggleShowSider: {
    allowInModal: true,
    keydown: (ctx) => {
      ctx.fullscreen?.toggleShowSider()
    },
  },

  playPrevious: {
    keydown: (ctx) => {
      ctx.rootEmit('playPrevious')
    },
  },

  playNext: {
    keydown: (ctx) => {
      ctx.rootEmit('playNext')
    },
  },

  qualityDown: {
    keydown: async (ctx: Pick<ShortcutControls, 'source' | 'hud'>) => {
      try {
        await ctx.source.cycleQualityDown()
      }
      catch {
        ctx.hud.show({ key: 'quality', title: '画质切换失败' })
        return
      }
      const current = ctx.source.current.value
      if (current)
        ctx.hud.show({ key: 'quality', title: '画质', value: current.displayQuality || current.quality })
    },
  },

  toggleSubtitle: {
    keydown: (ctx) => {
      if (ctx.subtitles?.loading.value || !ctx.subtitles?.ready.value) {
        return
      }
      ctx.subtitles?.toggleEnabled()
    },
  },

  nextSubtitle: {
    keydown: (ctx) => {
      if (ctx.subtitles?.loading.value || !ctx.subtitles?.ready.value) {
        return
      }
      ctx.subtitles?.next()
    },
  },

  prevSubtitle: {
    keydown: (ctx) => {
      if (ctx.subtitles?.loading.value || !ctx.subtitles?.ready.value) {
        return
      }
      ctx.subtitles?.prev()
    },
  },

  toggleFullscreen: {
    allowInModal: true,
    keydown: (ctx) => {
      ctx.fullscreen?.toggleFullscreen()
    },
  },

  togglePictureInPicture: {
    keydown: (ctx) => {
      if (!ctx.pictureInPicture?.canToggle.value)
        return
      void ctx.pictureInPicture.toggle()
    },
  },

  rotateLeft: {
    keydown: (ctx) => {
      ctx.transform?.left()
    },
  },

  rotateRight: {
    keydown: (ctx) => {
      ctx.transform?.right()
    },
  },

  resetRotation: {
    keydown: (ctx) => {
      ctx.transform?.normal()
    },
  },

  toggleFlipX: {
    keydown: (ctx) => {
      ctx.transform?.toggleFlipX()
    },
  },

  toggleFlipY: {
    keydown: (ctx) => {
      ctx.transform?.toggleFlipY()
    },
  },

  ...mapColorGradingShortcuts<ShortcutHandler>((key, name, direction) => ({
    allowRepeat: true,
    keydown: (ctx) => {
      const value = ctx.videoColor.nudgeGrading(key, direction * ENHANCE_OFFSET)
      ctx.hud?.show({ key: `color:${key}`, title: name, value })
    },
  })),

  resetVideoEnhance: {
    keydown: (ctx) => {
      ctx.videoColor.reset()
      ctx.hud?.show({
        key: 'color-reset',
        title: '重置视频色彩',
      })
    },
  },

  hdr: {
    keydown: (ctx) => {
      ctx.videoColor.toggleDisabledHDR()
    },
  },

  captureScreenshot: {
    keydown: (ctx) => {
      void ctx.capture?.screenshot()
    },
  },

  captureQuickGif: {
    keydown: (ctx) => {
      void ctx.capture?.toggleQuickGif()
    },
  },

  toggleClipMode: {
    keydown: (ctx) => {
      ctx.capture?.toggleClipMode()
    },
  },

  clipSetStart: {
    keydown: (ctx) => {
      ctx.capture?.setClipStartAtCurrent()
    },
  },

  clipSetEnd: {
    keydown: (ctx) => {
      ctx.capture?.setClipEndAtCurrent()
    },
  },

  clipToggleLoop: {
    when: ctx => Boolean(ctx.capture?.clipModeActive.value),
    keydown: (ctx) => {
      ctx.capture?.toggleClipLoop()
    },
  },

  shortcuts: {
    keydown: (ctx) => {
      ctx.rootEmit('openPreferences', 'shortcuts')
    },
  },

  playbackInfo: {
    keydown: (ctx) => {
      ctx.playbackInfo.visible.value
        = !ctx.playbackInfo.visible.value
    },
  },
} satisfies Record<DefaultActionKey, ShortcutHandler>
