import type { PropType } from 'vue'
import { Button } from '@115master/ui'
import { defineComponent, onBeforeUnmount, onMounted, ref } from 'vue'
import FileName from '@/components/FileName'
import { I, Icon } from '@/icons'
import countdownStyles from './NextEpisodeCountdown.module.css'

export interface NextEpisodeInfo {
  title: string
  position?: {
    current: number
    total: number
  }
}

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
    nextEpisode: Object as PropType<NextEpisodeInfo>,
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

    return () => {
      const hasNextEpisode = Boolean(props.nextEpisode)
      const remainingPercent = props.duration > 0 ? props.remaining / props.duration * 100 : 0

      return (
        <div
          data-theme="dark"
          class={[
            countdownStyles.backdrop,
            'ui-z-elevated @container/countdown pointer-events-none absolute inset-0 flex items-center justify-center p-4 text-white @max-[30rem]/countdown:px-3 @max-[30rem]/countdown:pt-3 @max-[30rem]/countdown:pb-12',
          ]}
        >
          <div
            ref={content}
            class="pointer-events-auto flex max-h-full max-w-full cursor-auto flex-col items-center"
            onKeydown={onKeydown}
            onKeyup={event => event.stopPropagation()}
          >
            <div
              class={[
                'ui-surface-overlay flex max-w-full items-center gap-3.5 rounded-full p-2 pe-2.5 @max-[30rem]/countdown:max-w-[min(23rem,100%)] @max-[30rem]/countdown:min-w-0 @max-[30rem]/countdown:gap-2.5 @max-[30rem]/countdown:p-1.5 @max-[30rem]/countdown:pe-2',
                hasNextEpisode ? 'max-w-[min(29.25rem,100%)] min-w-[min(24.75rem,100%)]' : 'max-w-[min(29.25rem,100%)] min-w-0',
                countdownStyles.dock,
              ]}
            >
              <button
                type="button"
                class={[
                  countdownStyles.dial,
                  'bg-base-300 text-base-content focus-visible:ring-primary focus-visible:ring-offset-base-200 relative grid size-11 shrink-0 cursor-pointer place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-offset-2 @max-[30rem]/countdown:size-9',
                ]}
                aria-label="立即播放下一集"
                title="立即播放下一集"
                onClick={() => emit('next')}
              >
                <span
                  class="relative grid size-full place-items-center"
                  role="progressbar"
                  aria-valuenow={props.remaining}
                  aria-valuemax={props.duration}
                  aria-label="自动播放下一集倒计时"
                >
                  <svg
                    class="absolute inset-0 size-full -rotate-90"
                    viewBox="0 0 44 44"
                    aria-hidden="true"
                  >
                    <circle
                      cx="22"
                      cy="22"
                      r="19"
                      fill="none"
                      stroke="currentColor"
                      stroke-opacity="0.16"
                      stroke-width="2.6"
                    />
                    <circle
                      class={[countdownStyles.ring, 'countdown-ring text-primary']}
                      cx="22"
                      cy="22"
                      r="19"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2.6"
                      stroke-linecap="round"
                      pathLength="100"
                      style={{ '--duration': `${props.duration}s`, '--remaining': remainingPercent }}
                    />
                  </svg>
                  <span class={[countdownStyles.dialNumber, 'text-[15px] leading-none font-semibold tabular-nums @max-[30rem]/countdown:text-[13px]']}>
                    {props.remaining}
                  </span>
                  <Icon
                    name={I.PLAY}
                    size="xs"
                    class={[countdownStyles.dialPlayIcon, 'pointer-events-none absolute translate-x-px']}
                    aria-hidden="true"
                  />
                </span>
              </button>

              <div class="flex min-w-0 flex-1 flex-col gap-0.5 text-left">
                {props.nextEpisode
                  ? (
                      <>
                        <div
                          class="ui-text-muted flex items-center gap-2 text-[11px] leading-4 font-medium whitespace-nowrap tabular-nums @max-[30rem]/countdown:text-[10.5px]"
                          role="status"
                        >
                          <span>即将播放下一集</span>
                          {props.nextEpisode.position && (
                            <span class="text-white/50">
                              {`${props.nextEpisode.position.current} / ${props.nextEpisode.position.total}`}
                            </span>
                          )}
                        </div>
                        {props.nextEpisode.title && (
                          <div class="text-base-content min-w-0 text-[13.5px] leading-5 font-semibold @max-[30rem]/countdown:text-xs">
                            <FileName name={props.nextEpisode.title} />
                          </div>
                        )}
                      </>
                    )
                  : (
                      <p class="text-base-content min-w-0 truncate text-sm font-medium" role="status">
                        即将播放下一集
                      </p>
                    )}
              </div>

              <div class="flex shrink-0 items-center gap-2 @max-[30rem]/countdown:gap-1.5">
                <span class="h-5.5 w-px shrink-0 bg-white/10 @max-[30rem]/countdown:hidden" aria-hidden="true" />
                <div class="flex shrink-0 items-center gap-1.5 @max-[30rem]/countdown:gap-1">
                  <Button
                    variant="ghost"
                    shape="circle"
                    size="sm"
                    class="size-9 shrink-0 text-white/72 hover:text-white @max-[30rem]/countdown:size-7.5"
                    aria-label="取消自动播放"
                    title="取消 (Esc)"
                    onClick={() => emit('cancel')}
                  >
                    <Icon name={I.CLOSE} size="sm" aria-hidden="true" />
                  </Button>
                  <Button
                    ref={nextButton}
                    color="primary"
                    variant="solid"
                    size="sm"
                    class="h-9 shrink-0 gap-1.5 px-4 text-[13px] font-semibold @max-[30rem]/countdown:h-7.5 @max-[30rem]/countdown:px-3 @max-[30rem]/countdown:text-xs"
                    onClick={() => emit('next')}
                  >
                    <span class="text-[13px] @max-[30rem]/countdown:text-xs">下一集</span>
                    <Icon name={I.NEXT} size="xs" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            </div>

            <div
              class="mt-2.5 flex items-center gap-3.5 text-[11px] text-white/55 @max-[30rem]/countdown:hidden pointer-coarse:hidden"
              aria-hidden="true"
            >
              <span class="inline-flex items-center gap-1.5">
                <kbd class="bg-base-200/85 rounded-[5px] border border-white/14 px-1.5 py-0.5 font-mono text-[10px] leading-none text-white/78">
                  Esc
                </kbd>
                <span>取消</span>
              </span>
              <span class="inline-flex items-center gap-1.5">
                <kbd class="bg-base-200/85 rounded-[5px] border border-white/14 px-1.5 py-0.5 font-mono text-[10px] leading-none text-white/78">
                  Enter
                </kbd>
                <span>下一集</span>
              </span>
            </div>
          </div>
        </div>
      )
    }
  },
})
