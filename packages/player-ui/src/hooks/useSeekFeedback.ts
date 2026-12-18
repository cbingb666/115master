import { onScopeDispose, shallowRef, watch } from 'vue'

export const SEEK_FEEDBACK_HOLD_MS = 800
export const SEEK_FEEDBACK_EXIT_MS = 160
export const RATE_FEEDBACK_EXIT_MS = 200

export type SeekFeedback = {
  direction: 'forward' | 'backward'
  sequence: number
  pulse: number
  fading: boolean
} & ({ kind: 'seek', seconds: number } | { kind: 'rate', rate: number })

/** 快进、快退与长按快速播放的进度条上方反馈状态。 */
export function useSeekFeedback(mediaId: () => string) {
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

  function show(seconds: number) {
    if (!Number.isFinite(seconds) || seconds === 0)
      return
    const direction = seconds > 0 ? 'forward' : 'backward'
    const existing = message.value
    const accumulating = existing?.kind === 'seek' && existing.direction === direction
    const previous = accumulating ? existing.seconds : 0
    const current = existing?.direction === direction ? existing.sequence : ++sequence
    cancel()
    message.value = {
      kind: 'seek',
      direction,
      seconds: previous + Math.abs(seconds),
      sequence: current,
      pulse: accumulating ? ++pulse : 0,
      fading: false,
    }
    fade = setTimeout(() => {
      if (message.value)
        message.value = { ...message.value, fading: true }
    }, SEEK_FEEDBACK_HOLD_MS)
    timeout = setTimeout(clear, SEEK_FEEDBACK_HOLD_MS + SEEK_FEEDBACK_EXIT_MS)
  }

  function hold(rate: number) {
    if (!Number.isFinite(rate) || rate <= 0)
      return
    if (message.value?.kind === 'rate' && message.value.rate === rate && !message.value.fading)
      return
    cancel()
    message.value = {
      kind: 'rate',
      direction: 'forward',
      sequence: message.value?.direction === 'forward' ? message.value.sequence : ++sequence,
      pulse: 0,
      rate,
      fading: false,
    }
  }

  function release() {
    if (message.value?.kind !== 'rate')
      return
    cancel()
    message.value = { ...message.value, fading: true }
    timeout = setTimeout(clear, RATE_FEEDBACK_EXIT_MS)
  }

  watch(mediaId, clear)
  onScopeDispose(clear)
  return { message, show, hold, release, clear }
}
