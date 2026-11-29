import { onScopeDispose, shallowRef, watch } from 'vue'

export type SeekFeedback = {
  direction: 'forward' | 'backward'
  sequence: number
  fading: boolean
} & ({ kind: 'seek', seconds: number } | { kind: 'rate', rate: number })

/** 快进、快退与长按快速播放的独立画面反馈。 */
export function useSeekFeedback(mediaId: () => string) {
  const message = shallowRef<SeekFeedback | null>(null)
  let sequence = 0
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
    const previous = message.value?.kind === 'seek' && message.value.direction === direction ? message.value.seconds : 0
    const current = message.value?.direction === direction ? message.value.sequence : ++sequence
    cancel()
    message.value = {
      kind: 'seek',
      direction,
      seconds: previous + Math.abs(seconds),
      sequence: current,
      fading: false,
    }
    fade = setTimeout(() => {
      if (message.value)
        message.value = { ...message.value, fading: true }
    }, 500)
    timeout = setTimeout(clear, 700)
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
      rate,
      fading: false,
    }
  }

  function release() {
    if (message.value?.kind !== 'rate')
      return
    cancel()
    message.value = { ...message.value, fading: true }
    timeout = setTimeout(clear, 200)
  }

  watch(mediaId, clear)
  onScopeDispose(clear)
  return { message, show, hold, release }
}
