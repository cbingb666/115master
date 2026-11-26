import type {
  ExtractPublicPropTypes,
  PropType,
  SlotsType,
  VNodeChild,
} from 'vue'
import { computed, defineComponent, mergeProps } from 'vue'
import { Button } from '../Button/Button'

export type StatusFeedbackStatus = 'error' | 'warning' | 'info' | 'success'
export type StatusFeedbackSize = 'xs' | 'sm' | 'md' | 'lg'

const props = {
  status: {
    type: String as PropType<StatusFeedbackStatus>,
    default: 'info',
  },
  message: {
    type: String,
    required: true,
  },
  size: {
    type: String as PropType<StatusFeedbackSize>,
    default: 'md',
  },
  padded: {
    type: Boolean,
    default: true,
  },
  retryLabel: {
    type: String,
    default: undefined,
  },
  onRetry: {
    type: Function as PropType<() => void>,
    default: undefined,
  },
  closeLabel: {
    type: String,
    default: undefined,
  },
  onClose: {
    type: Function as PropType<() => void>,
    default: undefined,
  },
  detailLabel: {
    type: String,
    default: undefined,
  },
  onDetail: {
    type: Function as PropType<() => void>,
    default: undefined,
  },
} as const

export type StatusFeedbackProps = ExtractPublicPropTypes<typeof props>

const messages: Record<StatusFeedbackSize, string> = {
  xs: 'text-xs leading-tight',
  sm: 'text-sm leading-snug',
  md: 'text-base leading-normal',
  lg: 'text-lg leading-normal',
}

function StatusIcon(status: StatusFeedbackStatus) {
  switch (status) {
    case 'error':
      return (
        <svg
          aria-hidden="true"
          class="size-[1em]"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M12 8v5" />
          <circle cx="12" cy="16.5" r=".75" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'warning':
      return (
        <svg
          aria-hidden="true"
          class="size-[1em]"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M10.29 4.86 2.82 18a2 2 0 0 0 1.71 3h14.94a2 2 0 0 0 1.71-3L13.71 4.86a2 2 0 0 0-3.42 0Z" />
          <path d="M12 9.5v4.5" />
          <circle cx="12" cy="17" r=".75" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'info':
      return (
        <svg
          aria-hidden="true"
          class="size-[1em]"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5" />
          <circle cx="12" cy="8" r=".75" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'success':
      return (
        <svg
          aria-hidden="true"
          class="size-[1em]"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="m8.5 12.25 2.25 2.25L15.75 9.5" />
        </svg>
      )
    default: {
      const _exhaustive: never = status
      return _exhaustive
    }
  }
}

/**
 * An application-agnostic semantic status message with optional standard
 * actions. Callers own the message, action labels, callbacks and custom icon.
 */
export const StatusFeedback = defineComponent({
  name: 'StatusFeedback',

  inheritAttrs: false,

  props,

  slots: Object as SlotsType<{
    icon?: () => VNodeChild
  }>,

  setup(props, { attrs, slots }) {
    const container = computed(() => [
      'ui-status-feedback',
      props.padded && 'p-2',
      'animate-in fade-in duration-300 [animation-timing-function:var(--ui-ease-enter)]',
    ])
    const message = computed(() => [
      'ui-status-feedback__message font-medium select-text',
      messages[props.size],
    ])

    return () => {
      const retry = props.retryLabel?.trim()
      const close = props.closeLabel?.trim()
      const detail = props.detailLabel?.trim()

      if (props.onRetry && !retry)
        throw new Error('StatusFeedback requires retryLabel when onRetry is provided.')
      if (props.onClose && !close)
        throw new Error('StatusFeedback requires closeLabel when onClose is provided.')
      if (props.onDetail && !detail)
        throw new Error('StatusFeedback requires detailLabel when onDetail is provided.')

      const hasActions = Boolean(props.onDetail || props.onRetry || props.onClose)

      return (
        <div
          {...mergeProps(attrs, {
            'class': container.value,
            'role': props.status === 'error' ? 'alert' : 'status',
            'aria-live': props.status === 'error' ? 'assertive' : 'polite',
            'data-status': props.status,
            'data-size': props.size,
            'data-ui-status-feedback': '',
          })}
        >
          <span
            class="ui-status-feedback__icon"
            aria-hidden="true"
            data-ui-status-feedback-icon=""
          >
            {slots.icon?.() ?? StatusIcon(props.status)}
          </span>

          <p
            class={message.value}
            data-ui-status-feedback-message=""
          >
            {props.message}
          </p>

          {hasActions && (
            <div class="flex max-w-full flex-wrap items-center justify-center gap-2">
              {props.onDetail && (
                <Button color={props.status} size="xs" onClick={() => props.onDetail?.()}>
                  {detail}
                </Button>
              )}

              {props.onRetry && (
                <Button color={props.status} size="sm" onClick={() => props.onRetry?.()}>
                  {retry}
                </Button>
              )}

              {props.onClose && (
                <Button color="neutral" size="xs" onClick={() => props.onClose?.()}>
                  {close}
                </Button>
              )}
            </div>
          )}
        </div>
      )
    }
  },
})
