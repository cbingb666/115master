import { onScopeDispose, shallowRef } from 'vue'

export interface SeekFeedback {
  direction: 'forward' | 'backward'
  seconds: number
  sequence: number
  fading: boolean
}

/** 快进 / 快退的独立画面反馈。 */
export function useSeekFeedback() {
  const message = shallowRef<SeekFeedback | null>(null)
  let sequence = 0
  let timeout: ReturnType<typeof setTimeout> | undefined
  let fade: ReturnType<typeof setTimeout> | undefined

  function clear() {
    clearTimeout(timeout)
    clearTimeout(fade)
    timeout = undefined
    fade = undefined
    message.value = null
  }

  function show(seconds: number) {
    if (!Number.isFinite(seconds) || seconds === 0)
      return
    const direction = seconds > 0 ? 'forward' : 'backward'
    const previous = message.value?.direction === direction ? message.value.seconds : 0
    const current = message.value?.direction === direction ? message.value.sequence : ++sequence
    clearTimeout(timeout)
    clearTimeout(fade)
    message.value = {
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

  onScopeDispose(clear)
  return { message, show }
}
