import type { Ref } from 'vue'
import type { Events } from '@/components/XPlayer/events'
import type { PlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { syncRef, toReactive } from '@vueuse/core'
import { computed, ref, shallowRef } from 'vue'
import { EVENTS } from '@/components/XPlayer/events'
import { toNativeSeekTime } from './nativeSeekTime'
import { PlayerCoreType } from './types'
import { useAvPlayerCore } from './useAvPlayerCore'
import { useHlsPlayerCore } from './useHlsPlayerCore'
import { useMp4PlayerCore } from './useMp4PlayerCore'
import { useNativePlayerCore } from './useNativePlayerCore'

/**
 * 视频核心混合封装
 */
export function usePlayerCoreDecorator(usePlayerCore:
  | typeof useHlsPlayerCore
  | typeof useNativePlayerCore
  | typeof useMp4PlayerCore
  | typeof useAvPlayerCore, ctx: PlayerContext) {
  const player = usePlayerCore(ctx)
  const beautySeek = shallowRef<{
    controller: AbortController
    resume: Ref<boolean>
    done: Promise<void>
  }>()

  function cancelBeautySeek() {
    const pending = beautySeek.value
    beautySeek.value = undefined
    pending?.controller.abort()
  }

  function play() {
    const pending = beautySeek.value
    if (!pending)
      return player.play()
    pending.resume.value = true
    return pending.done
  }

  function pause() {
    if (beautySeek.value)
      beautySeek.value.resume.value = false
    return player.pause()
  }

  const paused = computed(() => beautySeek.value ? !beautySeek.value.resume.value : player.paused.value)

  function seek(time: number) {
    if (player.type !== PlayerCoreType.Hls && player.type !== PlayerCoreType.Mp4)
      return player.seek(time)
    const element = player.renderElementRef.value
    if (!element || element.readyState < HTMLMediaElement.HAVE_METADATA)
      return player.seek(time)
    const previous = beautySeek.value
    if (element.currentTime === toNativeSeekTime(time, element.duration) && !element.seeking)
      return previous?.done ?? Promise.resolve()

    const controller = new AbortController()
    const resume = ref(previous?.resume.value ?? !element.paused)
    const frame = ctx.videoColor?.prepareSeekFrame(element, controller.signal)
    cancelBeautySeek()
    if (!frame && !previous)
      return player.seek(time)

    const request = { controller, resume, done: Promise.resolve() }
    beautySeek.value = request
    request.done = finishSeek()
    return request.done

    async function finishSeek() {
      const cancelled = new Promise<void>(resolve => controller.signal.addEventListener('abort', () => resolve(), { once: true }))
      try {
        const stopping = player.pause()
        await Promise.race([Promise.all([stopping, player.seek(time), frame]), cancelled])
        if (beautySeek.value !== request || player.loadError.value)
          return
        beautySeek.value = undefined
        if (resume.value)
          await player.play()
      }
      finally {
        if (beautySeek.value === request)
          beautySeek.value = undefined
        controller.abort()
      }
    }
  }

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

  /** 同步响应式数据 */
  const syncRefList = [
    syncRef(ctx.rootPropsVm.muted, player.muted),
    syncRef(ctx.rootPropsVm.playbackRate, player.playbackRate),
    syncRef(ctx.rootPropsVm.volume, player.volume),
    syncRef(ctx.rootPropsVm.autoPlay, player.autoPlay),
  ]

  /** 取消同步响应式数据 */
  const unSyncRefList = () => {
    syncRefList.forEach((unSyncRef) => {
      unSyncRef()
    })
  }

  return toReactive({
    ...player,
    paused,
    play,
    pause,
    togglePlay: () => beautySeek.value ? (paused.value ? play() : pause()) : player.togglePlay(),
    seek,
    load: (...args: Parameters<typeof player.load>) => {
      cancelBeautySeek()
      return player.load(...args)
    },
    /** 调整音量 (相对当前音量) */
    adjustVolume: (delta: number) => {
      const newVolume = Math.min(Math.max(0, player.volume.value + delta), 100)
      player.setVolume(newVolume)
    },
    /** 快进后退 (秒数或百分比浮点数) */
    skip: (value: number, isPercent = false) => {
      const newTime = isPercent
        ? value * player.duration.value
        : player.currentTime.value + value
      const clampedTime = Math.min(Math.max(0, newTime), player.duration.value)
      void seek(clampedTime).catch(error => ctx.logger.warn('跳转失败', error))
    },
    /** 销毁 */
    destroy: async () => {
      cancelBeautySeek()
      unSyncRefList()
      // 只清理当前内核的回调；字幕侧栏等订阅属于整个播放器生命周期。
      stopMediaEvents.splice(0).forEach(stop => stop())
      await player.destroy()
    },
  })
}

/**
 * 切换播放器核心
 */
export function useSwitchPlayerCore(ctx: PlayerContext) {
  let isSwitching = false
  const logger = ctx.logger.sub('useSwitchPlayerCore')
  const switchDriver = async (videoType: PlayerCoreType, options?: { reducedMp4Buffer: boolean }) => {
    // 防止重复切换
    if (isSwitching) {
      logger.warn('播放器核心正在切换中，忽略此次请求')
      return
    }

    isSwitching = true

    try {
      // 先销毁现有播放器
      if (ctx.playerCore.value) {
        logger.info('正在销毁现有播放器核心:', ctx.playerCore.value.type)
        await ctx.playerCore.value.destroy()
        ctx.playerCore.value = undefined
      }

      // 等待一个微任务，确保销毁完成
      await new Promise(resolve => setTimeout(resolve, 0))

      logger.log('正在创建新的播放器核心:', videoType)

      // 创建新的驱动实例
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
