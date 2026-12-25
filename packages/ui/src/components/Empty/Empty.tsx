import type {
  ExtractPublicPropTypes,
  PropType,
  SlotsType,
  VNodeChild,
} from 'vue'
import type { FeedbackLayout } from '../feedbackLayout'
import { defineComponent } from 'vue'
import {
  feedbackDescription,
  feedbackGap,
  feedbackIconSize,
  feedbackPadding,
  feedbackTitle,
} from '../feedbackLayout'

export type EmptyLayout = FeedbackLayout

const props = {
  layout: {
    type: String as PropType<EmptyLayout>,
    default: 'panel',
  },
  title: {
    type: String,
    required: true,
  },
  description: String,
} as const

export type EmptyProps = ExtractPublicPropTypes<typeof props>

function EmptyIcon() {
  return (
    <svg
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      stroke-width="1.5"
    >
      <path d="m3.5 7.25 8.5-4.5 8.5 4.5v9.5l-8.5 4.5-8.5-4.5v-9.5Z" stroke-linejoin="round" />
      <path d="m3.5 7.25 8.5 4.5 8.5-4.5M12 11.75v9.5" stroke-linejoin="round" />
    </svg>
  )
}

/**
 * An application-agnostic empty state. It inherits the surrounding surface and
 * theme; callers own the copy, an optional decorative icon and actions.
 */
export const Empty = defineComponent({
  name: 'Empty',

  props,

  slots: Object as SlotsType<{
    icon?: () => VNodeChild
    title?: () => VNodeChild
    default?: () => VNodeChild
    actions?: () => VNodeChild
  }>,

  setup(props, { slots }) {
    return () => (
      <div
        class={[
          'animate-in fade-in flex max-w-full min-w-0 flex-col items-center justify-center text-center duration-300 [animation-timing-function:var(--ui-ease-enter)]',
          feedbackGap[props.layout],
          feedbackPadding[props.layout],
        ]}
        data-ui-empty=""
        data-layout={props.layout}
      >
        {props.layout !== 'compact' && (
          <span class={['ui-text-muted block [&>*]:size-full', feedbackIconSize[props.layout]]} aria-hidden="true">
            {slots.icon?.() ?? <EmptyIcon />}
          </span>
        )}

        <div class="flex max-w-md min-w-0 flex-col gap-1 [overflow-wrap:anywhere]">
          {slots.title?.() ?? (
            <p class={['m-0 font-medium text-balance', feedbackTitle[props.layout]]}>{props.title}</p>
          )}
          {props.description && (
            <p class={['ui-text-muted m-0', feedbackDescription[props.layout]]}>{props.description}</p>
          )}
        </div>

        {slots.default?.()}

        {slots.actions && (
          <div class="flex max-w-full flex-wrap items-center justify-center gap-2 empty:hidden">
            {slots.actions()}
          </div>
        )}
      </div>
    )
  },
})
