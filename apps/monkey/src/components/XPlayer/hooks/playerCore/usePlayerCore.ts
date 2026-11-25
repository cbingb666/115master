import type { Events } from '@/components/XPlayer/events'
import type { PlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { syncRef, toReactive } from '@vueuse/core'
import { EVENTS } from '@/components/XPlayer/events'
import { PlayerCoreType } from './types'
import { useAvPlayerCore } from './useAvPlayerCore'
import { useHlsPlayerCore } from './useHlsPlayerCore'
import { useMp4PlayerCore } from './useMp4PlayerCore'
import { useNativePlayerCore } from './useNativePlayerCore'

export function usePlayerCoreDecorator(usePlayerCore:
  | typeof useHlsPlayerCore
  | typeof useNativePlayerCore
  | typeof useMp4PlayerCore
  | typeof useAvPlayerCore, ctx: PlayerContext) {
  const player = usePlayerCore(ctx)

  const stopMediaEvents: (() => void)[] = []

  function forward<K extends keyof Events>(event: K, callback?: (data: Events[K]) => void) {
    if (!callback)
      return
    const handler = (data: Events[K]) => callback(data)
    ctx.eventMitt.on(event, handler)
    stopMediaEvents.push(() => ctx.eventMitt.off(event, handler))
  }

  forward(EVENTS.CANPLAY, ctx.rootProps.onCanplay)
  forward(EVENTS.TIMEUPDATE, ctx.rootProps.onTimeupdate)
  forward(EVENTS.SEEKING, ctx.rootProps.onSeeking)
  forward(EVENTS.SEEKED, ctx.rootProps.onSeeked)
  forward(EVENTS.ENDED, ctx.rootProps.onEnded)
  forward(EVENTS.ERROR, ctx.rootProps.onError)

  const syncRefList = [
    syncRef(ctx.rootPropsVm.muted, player.muted),
    syncRef(ctx.rootPropsVm.playbackRate, player.playbackRate),
    syncRef(ctx.rootPropsVm.volume, player.volume),
    syncRef(ctx.rootPropsVm.autoPlay, player.autoPlay),
  ]

  const unSyncRefList = () => {
    syncRefList.forEach((unSyncRef) => {
      unSyncRef()
    })
  }

  return toReactive({
    ...player,
    adjustVolume: (delta: number) => {
      const newVolume = Math.min(Math.max(0, player.volume.value + delta), 100)
      player.setVolume(newVolume)
    },
    skip: (value: number, isPercent = false) => {
      const newTime = isPercent
        ? value * player.duration.value
        : player.currentTime.value + value
      const clampedTime = Math.min(Math.max(0, newTime), player.duration.value)
      void player.seek(clampedTime).catch(error => ctx.logger.warn('跳转失败', error))
    },
    destroy: async () => {
      unSyncRefList()
      stopMediaEvents.splice(0).forEach(stop => stop())
      await player.destroy()
    },
  })
}

export function useSwitchPlayerCore(ctx: PlayerContext) {
  let isSwitching = false
  const logger = ctx.logger.sub('useSwitchPlayerCore')
  const switchDriver = async (videoType: PlayerCoreType, options?: { reducedMp4Buffer: boolean }) => {
    if (isSwitching) {
      logger.warn('播放器核心正在切换中，忽略此次请求')
      return
    }

    isSwitching = true

    try {
      if (ctx.playerCore.value) {
        logger.info('正在销毁现有播放器核心:', ctx.playerCore.value.type)
        await ctx.playerCore.value.destroy()
        ctx.playerCore.value = undefined
      }

      await new Promise(resolve => setTimeout(resolve, 0))

      logger.log('正在创建新的播放器核心:', videoType)

      switch (videoType) {
        case PlayerCoreType.Native:
          ctx.playerCore.value = usePlayerCoreDecorator(
            useNativePlayerCore,
            ctx,
          )
          break
        case PlayerCoreType.Hls:
          ctx.playerCore.value = usePlayerCoreDecorator(useHlsPlayerCore, ctx)
          break
        case PlayerCoreType.Mp4:
          ctx.playerCore.value = usePlayerCoreDecorator((context: PlayerContext) => useMp4PlayerCore(context, options?.reducedMp4Buffer), ctx)
          break
        case PlayerCoreType.AvPlayer:
          ctx.playerCore.value = usePlayerCoreDecorator(useAvPlayerCore, ctx)
          break
        default:
          throw new Error(`Unsupported video type: ${videoType}`)
      }
    }
    catch (error) {
      logger.error('切换视频驱动失败')
      throw error
    }
    finally {
      isSwitching = false
    }
  }

  return {
    switchDriver,
  }
}
