import { Button } from '@115master/ui'
import { defineComponent, onBeforeUnmount, onMounted, ref } from 'vue'
import countdownStyles from './NextEpisodeCountdown.module.css'
import '@/components/XPlayer/player-backdrop.css'

interface FocusableElement {
  focus: (options?: FocusOptions) => void
  isConnected: boolean
}

function isFocusableElement(target: Element | null): target is Element & FocusableElement {
  return target !== null && 'focus' in target && typeof target.focus === 'function'
}

export default defineComponent({
  name: 'NextEpisodeCountdown',
  props: {
    remaining: { type: Number, required: true },
    duration: { type: Number, required: true },
    autofocus: Boolean,
  },
  emits: ['cancel', 'next'],
  setup(props, { emit }) {
    const content = ref<HTMLDivElement>()
    const nextButton = ref<InstanceType<typeof Button>>()
    let previousFocus: FocusableElement | null = null

    function ownerDocument() {
      return content.value?.ownerDocument ?? document
    }

    onMounted(() => {
      if (!props.autofocus)
        return
      const active = ownerDocument().activeElement
      previousFocus = isFocusableElement(active) ? active : null
      nextButton.value?.$el.focus({ preventScroll: true })
    })

    onBeforeUnmount(() => {
      const active = ownerDocument().activeElement
      if (active && content.value?.contains(active) && previousFocus?.isConnected)
        previousFocus.focus({ preventScroll: true })
    })

    function onKeydown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        emit('cancel')
      }
      event.stopPropagation()
    }

    return () => (
      <div class="player-backdrop ui-z-elevated pointer-events-none absolute inset-0 flex items-center justify-center text-white">
        <div
          ref={content}
          class="pointer-events-auto flex max-h-full cursor-auto flex-col items-center gap-2 overflow-y-auto p-2 sm:gap-5 sm:p-4"
          onKeydown={onKeydown}
          onKeyup={event => event.stopPropagation()}
        >
          <div
            class="relative grid size-16 shrink-0 place-items-center sm:size-32"
            role="progressbar"
            aria-valuenow={props.remaining}
            aria-valuemax={props.duration}
            aria-label="自动播放下一集倒计时"
          >
            <svg
              class="absolute inset-0 size-full -rotate-90"
              viewBox="0 0 100 100"
              aria-hidden="true"
            >
              <circle cx="50" cy="50" r="45" fill="none" stroke="currentColor" stroke-opacity="0.2" stroke-width="7" />
              <circle
                class={[countdownStyles.ring, 'countdown-ring text-primary']}
                cx="50"
                cy="50"
                r="45"
                fill="none"
                stroke="currentColor"
                stroke-width="7"
                stroke-linecap="round"
                pathLength="100"
                style={{ '--duration': `${props.duration}s`, '--remaining': props.remaining / props.duration * 100 }}
              />
            </svg>
            <span class="text-4xl tabular-nums sm:text-5xl">{props.remaining}</span>
          </div>
          <p class="text-xl font-medium sm:text-2xl" role="status">{' 即将播放下一集 '}</p>
          <div class="flex gap-3">
            <Button
              color="neutral"
              variant="solid"
              class="min-w-28 rounded-full border-0"
              onClick={() => emit('cancel')}
            >
              {' 取消 '}
            </Button>
            <Button ref={nextButton} color="primary" variant="solid" class="min-w-28 rounded-full" onClick={() => emit('next')}>{' 下一集 '}</Button>
          </div>
        </div>
      </div>
    )
  },
})
