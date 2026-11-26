import type {
  ExtractPublicPropTypes,
  PropType,
  SlotsType,
  VNodeChild,
} from 'vue'
import { defineComponent } from 'vue'

export type EmptyLayout = 'page' | 'panel' | 'compact'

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

const root: Record<EmptyLayout, string> = {
  page: 'gap-3 px-4 py-8',
  panel: 'gap-2 px-4 py-6',
  compact: 'gap-2 px-3 py-3',
}

const icon: Record<Exclude<EmptyLayout, 'compact'>, string> = {
  page: 'size-10',
  panel: 'size-6',
}

const title: Record<EmptyLayout, string> = {
  page: 'text-base',
  panel: 'text-sm',
  compact: 'text-sm',
}

const description: Record<EmptyLayout, string> = {
  page: 'text-sm',
  panel: 'text-xs',
  compact: 'text-xs',
}

function EmptyIcon() {
  return (
    <svg
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      stroke-width="1.5"
    >
      <path d="m4.5 7.5 7.5-4 7.5 4v9l-7.5 4-7.5-4v-9Z" stroke-linejoin="round" />
      <path d="m4.5 7.5 7.5 4 7.5-4M12 11.5v9" stroke-linejoin="round" />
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
    actions?: () => VNodeChild
  }>,

  setup(props, { slots }) {
    return () => (
      <div
        class={[
          'animate-in fade-in flex max-w-full min-w-0 flex-col items-center justify-center text-center duration-300 [animation-timing-function:var(--ui-ease-enter)]',
          root[props.layout],
        ]}
        data-ui-empty=""
        data-layout={props.layout}
      >
        {props.layout !== 'compact' && (
          <span class={['ui-text-muted block [&>*]:size-full', icon[props.layout]]} aria-hidden="true">
            {slots.icon?.() ?? <EmptyIcon />}
          </span>
        )}

        <div class="flex max-w-md min-w-0 flex-col gap-1 [overflow-wrap:anywhere]">
          <p class={['m-0 leading-snug font-medium', title[props.layout]]}>{props.title}</p>
          {props.description && (
            <p class={['ui-text-muted m-0 leading-relaxed', description[props.layout]]}>{props.description}</p>
          )}
        </div>

        {slots.actions && (
          <div class="flex max-w-full flex-wrap items-center justify-center gap-2 empty:hidden">
            {slots.actions()}
          </div>
        )}
      </div>
    )
  },
})
