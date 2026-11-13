import ASS from 'assjs'
import { defineComponent, shallowRef, watch } from 'vue'
import { EVENTS } from '@/components/XPlayer/events'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { normalizeAss } from '@/utils/ass'

export default defineComponent({
  props: { content: { type: String, required: true } },
  emits: { error: (_error: unknown) => true },
  setup(props, { emit }) {
    const { playerCore, eventMitt, logger, subtitles } = usePlayerContext()
    const container = shallowRef<HTMLDivElement | null>(null)

    watch([
      container,
      () => props.content,
      playerCore,
      () => playerCore.value?.videoWidth,
      () => playerCore.value?.videoHeight,
    ], ([host, content, core], _, onCleanup) => {
      if (!host || !core?.videoWidth || !core.videoHeight)
        return

      /** assjs 以 video 读取时钟与尺寸；桥接统一内核状态，使 Canvas 播放同样可用。 */
      const clock = document.createElement('video')
      clock.className = 'pointer-events-none absolute inset-0 h-full w-full opacity-0'
      clock.setAttribute('aria-hidden', 'true')
      clock.tabIndex = -1
      Object.defineProperties(clock, {
        currentTime: { get: () => core.currentTime - subtitles.delay.value },
        paused: { get: () => core.paused || core.isLoading },
        videoWidth: { get: () => core.videoWidth },
        videoHeight: { get: () => core.videoHeight },
        /** 桥没有媒体源，使用 RAF 读取内核时钟。 */
        requestVideoFrameCallback: { value: undefined },
      })
      host.append(clock)

      let renderer: ASS | undefined
      const seek = () => clock.dispatchEvent(new Event('seeking'))
      const syncRate = () => {
        host.getAnimations({ subtree: true }).forEach((animation) => {
          animation.updatePlaybackRate(core.playbackRate)
        })
      }
      const observer = new MutationObserver(syncRate)
      const stops: (() => void)[] = []
      onCleanup(() => {
        stops.forEach(stop => stop())
        eventMitt.off(EVENTS.SEEKED, seek)
        observer.disconnect()
        renderer?.destroy()
        clock.remove()
      })

      try {
        renderer = new ASS(normalizeAss(content), clock, { container: host })
        // 新台词的动画由库创建；在下一帧前应用当前倍速。
        observer.observe(host, { childList: true, subtree: true })
        stops.push(watch(() => core.playbackRate, syncRate, { immediate: true }))
        stops.push(watch(() => core.paused || core.isLoading, (paused) => {
          seek()
          clock.dispatchEvent(new Event(paused ? 'pause' : 'play'))
        }, { immediate: true }))
        stops.push(watch(() => core.currentTime, (time, previous) => {
          if (clock.paused || time < previous)
            seek()
        }))
        stops.push(watch(subtitles.delay, seek, { flush: 'sync' }))
        eventMitt.on(EVENTS.SEEKED, seek)
      }
      catch (error) {
        renderer?.destroy()
        renderer = undefined
        host.replaceChildren()
        logger.error('渲染 ASS 字幕失败')
        emit('error', error)
      }
    }, { flush: 'post', immediate: true })
    return () => <div ref={container} class="pointer-events-none absolute inset-0 overflow-hidden" />
  },
})
