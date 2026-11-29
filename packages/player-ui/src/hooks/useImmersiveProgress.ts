import type { PlayerContext } from './usePlayerProvide'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { EVENTS } from '../events'

/** 控制层隐藏期间的临时进度反馈。 */
export function useImmersiveProgress(ctx: PlayerContext) {
  const active = shallowRef(false)
  let timeout: ReturnType<typeof setTimeout> | undefined

  function clear() {
    clearTimeout(timeout)
    timeout = undefined
    active.value = false
  }

  function trigger() {
    if (!ctx.controls.fullyHidden.value)
      return
    clearTimeout(timeout)
    active.value = true
    if (!ctx.playbackRate.fastForward.value)
      timeout = setTimeout(clear, 1000)
  }

  ctx.eventMitt.on(EVENTS.SEEKING, trigger)
  watch(ctx.playbackRate.fastForward, (holding) => {
    if (holding || active.value)
      trigger()
  }, { immediate: true, flush: 'sync' })

  watch(ctx.controls.fullyHidden, (hidden) => {
    if (!hidden)
      clear()
  }, { flush: 'sync' })

  // 键盘操作先反馈；内核随后发出的 seek 事件继续刷新时效。
  watch(ctx.seekFeedback.message, (message) => {
    if (message?.kind === 'seek' && !message.fading)
      trigger()
  }, { flush: 'sync' })

  watch([ctx.playerCore, ctx.rootProps.sources], clear, { flush: 'sync' })
  onScopeDispose(() => {
    ctx.eventMitt.off(EVENTS.SEEKING, trigger)
    clear()
  })

  return computed(() => active.value && ctx.controls.fullyHidden.value)
}
