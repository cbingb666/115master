import type { ExtractPublicPropTypes, PropType } from 'vue'
import { defineComponent, mergeProps } from 'vue'

export type LoadingVariant = 'spinner' | 'text'
export type LoadingSize = 'xs' | 'sm' | 'md' | 'lg'
export type LoadingLayout = 'inline' | 'stack'
export type LoadingTone = 'primary' | 'neutral'

const props = {
  variant: {
    type: String as PropType<LoadingVariant>,
    default: 'spinner',
  },
  size: {
    type: String as PropType<LoadingSize>,
    default: 'sm',
  },
  layout: {
    type: String as PropType<LoadingLayout>,
    default: 'inline',
  },
  tone: {
    type: String as PropType<LoadingTone>,
    default: 'primary',
  },
  label: {
    type: String,
    default: undefined,
  },
  labelHidden: {
    type: Boolean,
    default: false,
  },
  announce: {
    type: Boolean,
    default: true,
  },
} as const

export type LoadingProps = ExtractPublicPropTypes<typeof props>

const spinnerSizes: Record<LoadingSize, string> = {
  xs: 'size-3.5',
  sm: 'size-4',
  md: 'size-5',
  lg: 'size-6',
}

const textSizes: Record<LoadingSize, string> = {
  xs: 'text-xs leading-4',
  sm: 'text-sm leading-5',
  md: 'text-sm leading-5',
  lg: 'text-base leading-6 font-medium',
}

const gaps: Record<LoadingSize, string> = {
  xs: 'gap-1.5',
  sm: 'gap-2',
  md: 'gap-2.5',
  lg: 'gap-3',
}

const layouts: Record<LoadingLayout, string> = {
  inline: 'inline-flex items-center',
  stack: 'flex flex-col items-center justify-center text-center',
}

/**
 * An application-agnostic loading indicator. `spinner` marks a pending action
 * or region; `text` shimmers a caller-owned message while it stays readable.
 */
export const Loading = defineComponent({
  name: 'Loading',

  inheritAttrs: false,

  props,

  setup(props, { attrs }) {
    return () => {
      const label = props.label?.trim() || undefined
      const spinner = props.variant === 'spinner'

      if (!spinner && !label)
        throw new Error('Loading requires label when variant is "text".')

      const visibleLabel = !spinner || (!props.labelHidden && Boolean(label))

      const root = mergeProps(attrs, {
        'data-ui-loading': '',
        'data-variant': props.variant,
        'data-size': props.size,
        'data-layout': spinner ? props.layout : undefined,
        'data-tone': spinner ? props.tone : undefined,
        ...(props.announce
          ? {
              'role': 'status',
              'aria-live': 'polite',
              ...(spinner && props.labelHidden && label ? { 'aria-label': label } : {}),
            }
          : visibleLabel
            ? {}
            : { 'aria-hidden': 'true' }),
      })

      if (!spinner) {
        return (
          <span {...mergeProps(root, { class: ['ui-loading inline-flex items-center', textSizes[props.size]] })}>
            <span class="ui-loading-text">{label}</span>
          </span>
        )
      }

      return (
        <span
          {...mergeProps(root, {
            class: [
              'ui-loading ui-text-muted',
              layouts[props.layout],
              gaps[props.size],
              textSizes[props.size],
            ],
          })}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            class={['ui-loading-ring shrink-0', spinnerSizes[props.size], props.tone === 'primary' && 'text-primary']}
          >
            <circle class="ui-loading-ring-track" cx="12" cy="12" r="9.25" stroke-width="2.5" />
            <circle
              class="ui-loading-ring-arc"
              cx="12"
              cy="12"
              r="9.25"
              stroke="currentColor"
              stroke-width="2.5"
              stroke-linecap="round"
              stroke-dasharray="18 44"
            />
          </svg>
          {label && !props.labelHidden && <span class="ui-loading-label">{label}</span>}
        </span>
      )
    }
  },
})
