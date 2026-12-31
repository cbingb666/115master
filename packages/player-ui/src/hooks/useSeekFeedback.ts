import { onScopeDispose, shallowRef, watch } from 'vue'

export const SEEK_FEEDBACK_HOLD_MS = 420
export const SEEK_FEEDBACK_EXIT_MS = 120
export const RATE_FEEDBACK_HOLD_MS = 240

export type SeekFeedback = {
  direction: 'forward' | 'backward'
  sequence: number
  pulse: number
  fading: boolean
} & ({ kind: 'seek', seconds: number } | { kind: 'rate', rate: number, holding: boolean })

/** 快进、快退与长按快速播放的进度条上方反馈状态。 */
export function useSeekFeedback(mediaId: () => string, getPlaybackRate: () => number) {
  const message = shallowRef<SeekFeedback | null>(null)
  let sequence = 0
  let pulse = 0
  let timeout: ReturnType<typeof setTimeout> | undefined
  let fade: ReturnType<typeof setTimeout> | undefined

  function cancel() {
    clearTimeout(timeout)
    clearTimeout(fade)
    timeout = undefined
    fade = undefined
  }

  function clear() {
    cancel()
    message.value = null
  }

  function dismissAfter(hold: number) {
    fade = setTimeout(() => {
      if (message.value)
        message.value = { ...message.value, fading: true }
    }, hold)
    timeout = setTimeout(clear, hold + SEEK_FEEDBACK_EXIT_MS)
  }

  function show(seconds: number, distance = Math.abs(seconds)) {
    if (!Number.isFinite(seconds) || seconds === 0 || !Number.isFinite(distance))
      return
    const direction = seconds > 0 ? 'forward' : 'backward'
    const existing = message.value
    const accumulating = existing?.kind === 'seek' && existing.direction === direction
    const previous = accumulating ? existing.seconds : 0
    cancel()
    message.value = {
      kind: 'seek',
      direction,
      seconds: previous + distance,
      sequence: existing?.sequence ?? ++sequence,
      pulse: ++pulse,
      fading: false,
    }
    dismissAfter(SEEK_FEEDBACK_HOLD_MS)
  }

  function hold() {
    const rate = getPlaybackRate()
    if (!Number.isFinite(rate) || rate <= 0)
      return
    if (message.value?.kind === 'rate' && message.value.holding && message.value.rate === rate)
      return
    cancel()
    message.value = {
      kind: 'rate',
      direction: 'forward',
      sequence: message.value?.sequence ?? ++sequence,
      pulse: ++pulse,
      rate,
      holding: true,
      fading: false,
    }
  }

  function release() {
    if (message.value?.kind !== 'rate' || !message.value.holding)
      return
    cancel()
    message.value = { ...message.value, rate: getPlaybackRate(), holding: false }
    dismissAfter(RATE_FEEDBACK_HOLD_MS)
  }

  watch(mediaId, clear)
  onScopeDispose(clear)
  return { message, show, hold, release, clear }
}
