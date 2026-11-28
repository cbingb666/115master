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

interface FocusableElement extends EventTarget {
  focus: (options?: FocusOptions) => void
  isConnected: boolean
}

interface ClosestTarget {
  closest: (selector: string) => Element | null
}

const EDITABLE_SELECTOR = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'

function isFocusableElement(target: unknown): target is Element & FocusableElement {
  return target !== null
    && typeof target === 'object'
    && 'focus' in target
    && typeof target.focus === 'function'
    && 'isConnected' in target
    && 'addEventListener' in target
    && typeof target.addEventListener === 'function'
    && 'removeEventListener' in target
    && typeof target.removeEventListener === 'function'
}

function hasClosest(target: EventTarget | null): target is EventTarget & ClosestTarget {
  return target !== null && 'closest' in target && typeof target.closest === 'function'
}

function isEditableTarget(target: EventTarget | null) {
  return hasClosest(target) && target.closest(EDITABLE_SELECTOR) !== null
}

function clampCountdown(remaining: number, duration: number) {
  const safeDuration = Number.isFinite(duration) ? Math.max(0, duration) : 0
  const clampedRemaining = Number.isFinite(remaining)
    ? Math.min(safeDuration, Math.max(0, remaining))
    : 0
  return {
    safeDuration,
    clampedRemaining,
    remainingPercent: safeDuration > 0 ? clampedRemaining / safeDuration * 100 : 0,
  }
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
    const nextFocused = ref(false)
    let previousFocus: FocusableElement | null = null
    let mountedDocument: Document | null = null
    let mountedNextButton: FocusableElement | null = null

    const initialCountdown = clampCountdown(props.remaining, props.duration)
    const initialElapsed = initialCountdown.safeDuration > 0
      ? Math.min(initialCountdown.safeDuration, Math.max(0, initialCountdown.safeDuration - initialCountdown.clampedRemaining))
      : 0
    const ringDelay = initialElapsed > 0 ? `-${initialElapsed}s` : '0s'

    function ownerDocument() {
      return content.value?.ownerDocument ?? document
    }

    function onNextFocus() {
      nextFocused.value = true
    }

    function onNextBlur() {
      nextFocused.value = false
    }

    function canCancelOnEscape(event: KeyboardEvent, doc: Document) {
      if (event.defaultPrevented || event.isComposing)
        return false
      if (isEditableTarget(event.target))
        return false
      if (doc.querySelector('dialog[open]') !== null)
        return false
      return true
    }

    function onDocumentKeydown(event: KeyboardEvent) {
      if (event.key !== 'Escape')
        return
      const doc = mountedDocument ?? ownerDocument()
      if (!canCancelOnEscape(event, doc))
        return
      event.preventDefault()
      event.stopPropagation()
      emit('cancel')
    }

    function onContentKeydown(event: KeyboardEvent) {
      if (event.key === 'Escape' && canCancelOnEscape(event, ownerDocument())) {
        event.preventDefault()
        emit('cancel')
      }
      event.stopPropagation()
    }

    onMounted(() => {
      const doc = ownerDocument()
      mountedDocument = doc
      doc.addEventListener('keydown', onDocumentKeydown)

      const button = nextButton.value?.$el
      if (isFocusableElement(button)) {
        mountedNextButton = button
        button.addEventListener('focus', onNextFocus)
        button.addEventListener('blur', onNextBlur)
        if (props.autofocus) {
          const active = doc.activeElement
          previousFocus = isFocusableElement(active) ? active : null
          button.focus({ preventScroll: true })
        }
        nextFocused.value = doc.activeElement === button
      }
    })

    onBeforeUnmount(() => {
      const doc = mountedDocument ?? ownerDocument()
      doc.removeEventListener('keydown', onDocumentKeydown)
      mountedDocument = null
      mountedNextButton?.removeEventListener('focus', onNextFocus)
      mountedNextButton?.removeEventListener('blur', onNextBlur)
      mountedNextButton = null
      const active = doc.activeElement
      if (active && content.value?.contains(active) && previousFocus?.isConnected)
        previousFocus.focus({ preventScroll: true })
    })

    return () => {
      const { safeDuration, clampedRemaining, remainingPercent } = clampCountdown(props.remaining, props.duration)
      const title = props.nextEpisode?.title.trim() ?? ''
      const hasNextEpisode = title.length > 0
      const position = hasNextEpisode ? props.nextEpisode?.position : undefined
      const statusMessage = hasNextEpisode
        ? `即将播放下一集：${title}${position ? `，第 ${position.current} 项，共 ${position.total} 项` : ''}`
        : '即将播放下一集'

      return (
        <div
          data-theme="dark"
          data-app-next-episode-countdown=""
          class={[
            countdownStyles.backdrop,
            'ui-z-elevated @container/countdown pointer-events-none absolute inset-0 text-white',
          ]}
        >
          <div class="flex size-full items-center justify-center p-4 @max-[31rem]/countdown:px-3 @max-[31rem]/countdown:pt-3 @max-[31rem]/countdown:pb-12">
            <div
              ref={content}
              class="pointer-events-auto flex max-h-full max-w-full cursor-auto flex-col items-center"
              onKeydown={onContentKeydown}
              onKeyup={event => event.stopPropagation()}
            >
              <div
                class={[
                  'ui-surface-overlay flex max-w-[min(29.25rem,100cqi-2rem)] items-center gap-3.5 rounded-full p-2 pe-2.5 @max-[31rem]/countdown:max-w-[min(23rem,100cqi-1.5rem)] @max-[31rem]/countdown:min-w-0 @max-[31rem]/countdown:gap-2.5 @max-[31rem]/countdown:p-1.5 @max-[31rem]/countdown:pe-2',
                  hasNextEpisode ? 'min-w-[min(24.75rem,100cqi-2rem)]' : 'min-w-0',
                  countdownStyles.dock,
                ]}
              >
                <span
                  class="sr-only"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={safeDuration}
                  aria-valuenow={clampedRemaining}
                  aria-valuetext={`剩余 ${clampedRemaining} 秒`}
                  aria-label="自动播放下一集倒计时"
                >
                  {clampedRemaining}
                </span>
                <span
                  class="sr-only"
                  role="status"
                  aria-live="polite"
                  aria-atomic="true"
                >
                  {statusMessage}
                </span>

                <button
                  type="button"
                  class={[
                    countdownStyles.dial,
                    'bg-base-300 text-base-content focus-visible:ring-primary focus-visible:ring-offset-base-200 relative grid size-11 shrink-0 cursor-pointer place-items-center rounded-full outline-hidden focus-visible:ring-2 focus-visible:ring-offset-2 @max-[31rem]/countdown:size-9',
                  ]}
                  aria-label={`立即播放下一集，剩余 ${clampedRemaining} 秒`}
                  title="立即播放下一集"
                  onClick={() => emit('next')}
                >
                  <span class="relative grid size-full place-items-center" aria-hidden="true">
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
                        class={[countdownStyles.ring, safeDuration === 0 && countdownStyles.ringStatic, 'text-primary']}
                        cx="22"
                        cy="22"
                        r="19"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2.6"
                        stroke-linecap="round"
                        pathLength="100"
                        style={{
                          '--duration': `${safeDuration}s`,
                          '--delay': ringDelay,
                          '--remaining': remainingPercent,
                        }}
                      />
                    </svg>
                    <span class={[countdownStyles.dialNumber, 'text-[15px] leading-none font-semibold tabular-nums @max-[31rem]/countdown:text-[13px]']}>
                      {clampedRemaining}
                    </span>
                    <Icon
                      name={I.PLAY}
                      size="xs"
                      class={[countdownStyles.dialPlayIcon, 'pointer-events-none absolute translate-x-px']}
                      aria-hidden="true"
                    />
                  </span>
                </button>

                <div class="flex min-w-0 flex-1 flex-col gap-0.5 overflow-hidden text-left">
                  {hasNextEpisode
                    ? (
                        <>
                          <div class="ui-text-muted flex min-w-0 items-center gap-2 overflow-hidden text-[11px] leading-4 font-medium whitespace-nowrap tabular-nums @max-[31rem]/countdown:text-[10.5px]">
                            <span class="min-w-0 truncate">即将播放下一集</span>
                            {position && (
                              <span
                                class="shrink-0 text-white/50 @max-[22rem]/countdown:hidden"
                                aria-label={`第 ${position.current} 项，共 ${position.total} 项`}
                              >
                                {`${position.current} / ${position.total}`}
                              </span>
                            )}
                          </div>
                          <div class="text-base-content min-w-0 text-[13.5px] leading-5 font-semibold @max-[31rem]/countdown:text-xs">
                            <FileName name={title} />
                          </div>
                        </>
                      )
                    : (
                        <p class="text-base-content min-w-0 truncate text-sm font-medium">
                          即将播放下一集
                        </p>
                      )}
                </div>

                <div class="flex shrink-0 items-center gap-2 @max-[31rem]/countdown:gap-1.5">
                  <span class="h-5.5 w-px shrink-0 bg-white/10 @max-[31rem]/countdown:hidden" aria-hidden="true" />
                  <div class="flex shrink-0 items-center gap-1.5 @max-[31rem]/countdown:gap-1">
                    <Button
                      variant="ghost"
                      shape="circle"
                      size="sm"
                      class="size-9 shrink-0 text-white/72 hover:text-white @max-[31rem]/countdown:size-7.5"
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
                      class="h-9 shrink-0 gap-1.5 px-4 font-semibold @max-[31rem]/countdown:h-7.5 @max-[31rem]/countdown:px-3"
                      onClick={() => emit('next')}
                    >
                      <span class="text-[13px] @max-[31rem]/countdown:text-xs">下一集</span>
                      <Icon name={I.NEXT} size="xs" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              </div>

              <div
                class="mt-2.5 flex items-center gap-3.5 text-[11px] text-white/55 @max-[31rem]/countdown:hidden pointer-coarse:hidden"
                aria-hidden="true"
              >
                <span class="inline-flex items-center gap-1.5">
                  <kbd class="bg-base-200/85 rounded-[5px] border border-white/14 px-1.5 py-0.5 font-mono text-[10px] leading-none text-white/78">
                    Esc
                  </kbd>
                  <span>取消</span>
                </span>
                {nextFocused.value && (
                  <span class="inline-flex items-center gap-1.5">
                    <kbd class="bg-base-200/85 rounded-[5px] border border-white/14 px-1.5 py-0.5 font-mono text-[10px] leading-none text-white/78">
                      Enter
                    </kbd>
                    <span>下一集</span>
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      )
    }
  },
})
