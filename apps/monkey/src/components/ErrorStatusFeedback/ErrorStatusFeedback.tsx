import type {
  DialogRenderable,
  StatusFeedbackLayout,
} from '@115master/ui'
import type {
  ExtractPublicPropTypes,
  PropType,
} from 'vue'
import { StatusFeedback } from '@115master/ui'
import { computed, defineComponent, mergeProps } from 'vue'
import { useAppModal } from '@/app/modal'
import { I, Icon } from '@/icons'
import { formatError } from '@/utils/errorFeedback'

const props = {
  error: {
    type: null as unknown as PropType<unknown>,
    required: true,
  },
  title: {
    type: String,
    required: true,
  },
  iconOnly: {
    type: Boolean,
    default: false,
  },
  layout: {
    type: String as PropType<StatusFeedbackLayout>,
    default: 'panel',
  },
  padded: {
    type: Boolean,
    default: true,
  },
  detailLabel: {
    type: String,
    default: '查看错误详情',
  },
  retryLabel: {
    type: String,
    default: '重试',
  },
  closeLabel: {
    type: String,
    default: '关闭',
  },
  onRetry: {
    type: Function as PropType<() => void | Promise<void>>,
    default: undefined,
  },
  onClose: {
    type: Function as PropType<() => void>,
    default: undefined,
  },
} as const

export type ErrorStatusFeedbackProps = ExtractPublicPropTypes<typeof props>

const icons: Record<StatusFeedbackLayout, string> = {
  page: 'size-10',
  panel: 'size-8',
  compact: 'size-5',
}

function content(value: Error): DialogRenderable {
  return () => (
    <div class="flex flex-col gap-2">
      <p class="text-base-content/80 m-0 leading-6">
        {value.message || value.name}
      </p>
      {value.stack && (
        <pre class="bg-base-300/50 text-base-content m-0 max-h-64 overflow-auto rounded-lg p-3 text-xs leading-5 break-all whitespace-pre-wrap select-text">
          {value.stack}
        </pre>
      )}
    </div>
  )
}

/**
 * Monkey-owned error feedback that composes StatusFeedback with the app Dialog
 * service. Error details, close behavior and optional retry stay in one place.
 */
export const ErrorStatusFeedback = defineComponent({
  name: 'ErrorStatusFeedback',

  inheritAttrs: false,

  props,

  setup(props, { attrs }) {
    const modal = useAppModal()
    const message = computed(() => formatError(props.error) || '未知错误')
    const detail = computed(() => props.detailLabel.trim() || '查看错误详情')
    const retry = computed(() => props.retryLabel.trim() || '重试')
    const close = computed(() => props.closeLabel.trim() || '关闭')
    const compact = computed(() => [
      'text-error inline-flex items-center justify-center',
      props.padded && 'p-2',
      'animate-in fade-in duration-300 [animation-timing-function:var(--ui-ease-enter)]',
    ])

    function show(error: Error) {
      return modal.confirm({
        title: props.title,
        keepPreviousVisible: true,
        content: content(error),
        confirmText: retry.value,
        cancelText: close.value,
        showConfirm: !!props.onRetry,
        showCancel: true,
        confirmOnEnter: false,
        onConfirm: props.onRetry,
        onCancel: props.onClose,
      })
    }

    return () => {
      const error = props.error
      const openDetails = error instanceof Error ? () => void show(error) : undefined

      if (!props.iconOnly) {
        return (
          <StatusFeedback
            {...attrs}
            status="error"
            layout={props.layout}
            message={message.value}
            padded={props.padded}
            detailLabel={openDetails ? detail.value : undefined}
            onDetail={openDetails}
            data-app-error-status-feedback=""
          />
        )
      }

      const iconAttrs = mergeProps(attrs, {
        'class': compact.value,
        'data-app-error-status-feedback': '',
        'data-app-error-status-feedback-icon-only': '',
      })
      const icon = (
        <span class={icons[props.layout]} aria-hidden="true">
          <Icon name={I.STATUS_ERROR} size="custom" class="size-full" />
        </span>
      )

      if (!openDetails) {
        return (
          <span {...iconAttrs} role="img" aria-label={message.value} title={message.value}>
            {icon}
          </span>
        )
      }

      return (
        <button
          {...mergeProps(iconAttrs, {
            'class': 'cursor-pointer appearance-none rounded-full border-0 bg-transparent focus-visible:outline-error focus-visible:outline-2 focus-visible:outline-offset-2',
            'type': 'button',
            'aria-label': `${detail.value}: ${message.value}`,
            'aria-live': 'assertive',
            'onClick': openDetails,
          })}
        >
          {icon}
        </button>
      )
    }
  },
})
