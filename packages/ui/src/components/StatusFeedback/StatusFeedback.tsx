import type {
  ExtractPublicPropTypes,
  PropType,
  SlotsType,
  VNodeChild,
} from 'vue'
import type { FeedbackLayout } from '../feedbackLayout'
import { computed, defineComponent, mergeProps } from 'vue'
import { Button } from '../Button/Button'
import {
  feedbackDescription,
  feedbackPadding,
  feedbackTitle,
} from '../feedbackLayout'

export type StatusFeedbackStatus = 'error' | 'warning' | 'info' | 'success'
export type StatusFeedbackLayout = FeedbackLayout

const props = {
  status: {
    type: String as PropType<StatusFeedbackStatus>,
    default: 'info',
  },
  layout: {
    type: String as PropType<StatusFeedbackLayout>,
    default: 'panel',
  },
  message: {
    type: String,
    required: true,
  },
  description: {
    type: String,
    default: undefined,
  },
  padded: {
    type: Boolean,
    default: true,
  },
  retryLabel: {
    type: String,
    default: undefined,
  },
  retryLoading: {
    type: Boolean,
    default: false,
  },
  retryDisabled: {
    type: Boolean,
    default: false,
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
  detailText: String,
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
          stroke-width="1.5"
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
          stroke-width="1.5"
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
          stroke-width="1.5"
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
          stroke-width="1.5"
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
 * An application-agnostic semantic status feedback that mirrors Empty's
 * page/panel/compact scale. Callers own copy, actions and optional details.
 */
export const StatusFeedback = defineComponent({
  name: 'StatusFeedback',

  inheritAttrs: false,

  props,

  slots: Object as SlotsType<{
    icon?: () => VNodeChild
    actions?: () => VNodeChild
    detail?: () => VNodeChild
  }>,

  setup(props, { attrs, slots }) {
    const container = computed(() => [
      'ui-status-feedback',
      props.padded && feedbackPadding[props.layout],
      'animate-in fade-in duration-300 [animation-timing-function:var(--ui-ease-enter)]',
    ])
    const message = computed(() => [
      'ui-status-feedback__message font-medium select-text',
      feedbackTitle[props.layout],
    ])
    const description = computed(() => [
      'ui-status-feedback__description select-text',
      feedbackDescription[props.layout],
    ])

    return () => {
      const retry = props.retryLabel?.trim()
      const close = props.closeLabel?.trim()
      const detail = props.detailLabel?.trim()

      if (props.onRetry && !retry)
        throw new Error('StatusFeedback requires retryLabel when onRetry is provided.')
      if (props.onClose && !close)
        throw new Error('StatusFeedback requires closeLabel when onClose is provided.')
      if ((props.onDetail || props.detailText) && !detail)
        throw new Error('StatusFeedback requires detailLabel when onDetail is provided.')

      const actionSize = props.layout === 'compact' ? 'xs' : 'sm'
      const touchTarget = props.layout !== 'compact' ? 'pointer-coarse:min-h-11' : undefined
      const hasPrimaryActions = Boolean(slots.actions || props.onRetry || props.onClose)
      const hasDetail = Boolean(slots.detail || props.onDetail || props.detailText)

      return (
        <div
          {...mergeProps(attrs, {
            'class': container.value,
            'role': props.status === 'error' ? 'alert' : 'status',
            'aria-live': props.status === 'error' ? 'assertive' : 'polite',
            'data-status': props.status,
            'data-layout': props.layout,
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

          <div class="flex max-w-md min-w-0 flex-col gap-1 [overflow-wrap:anywhere]">
            <p
              class={message.value}
              data-ui-status-feedback-message=""
            >
              {props.message}
            </p>
            {props.description && (
              <p
                class={description.value}
                data-ui-status-feedback-description=""
              >
                {props.description}
              </p>
            )}
          </div>

          {(hasPrimaryActions || hasDetail) && (
            <div class="flex max-w-full flex-col items-center gap-1.5">
              {hasPrimaryActions && (
                <div class="flex max-w-full flex-wrap items-center justify-center gap-2 empty:hidden">
                  {slots.actions
                    ? slots.actions()
                    : (
                        <>
                          {props.onRetry && (
                            <Button
                              color="primary"
                              size={actionSize}
                              class={touchTarget}
                              disabled={props.retryDisabled}
                              loading={props.retryLoading}
                              onClick={() => props.onRetry?.()}
                            >
                              {retry}
                            </Button>
                          )}

                          {props.onClose && (
                            <Button
                              variant="soft"
                              size={actionSize}
                              class={touchTarget}
                              onClick={() => props.onClose?.()}
                            >
                              {close}
                            </Button>
                          )}
                        </>
                      )}
                </div>
              )}

              {hasDetail && (
                slots.detail
                  ? slots.detail()
                  : props.detailText && !props.onDetail
                    ? (
                        <details class="max-w-full text-xs">
                          <summary class="cursor-pointer">{detail}</summary>
                          <pre class="max-h-48 overflow-auto break-all whitespace-pre-wrap select-text">{props.detailText}</pre>
                        </details>
                      )
                    : props.onDetail && (
                      <Button
                        variant={hasPrimaryActions ? 'link' : 'soft'}
                        size="xs"
                        class={[hasPrimaryActions && 'ui-text-muted font-normal', touchTarget]}
                        onClick={() => props.onDetail?.()}
                      >
                        {detail}
                      </Button>
                    )
              )}
            </div>
          )}
        </div>
      )
    }
  },
})
