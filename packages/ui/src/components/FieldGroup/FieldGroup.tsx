import type {
  ExtractPublicPropTypes,
  HTMLAttributes,
  PropType,
  SlotsType,
  VNodeChild,
} from 'vue'
import type { FieldGroupElement } from './context'
import { defineComponent, provide, useId } from 'vue'
import { Button } from '../Button/Button'
import { fieldGroupKey } from './context'

export type { FieldGroupElement } from './context'

const props = {
  title: {
    type: String,
    default: undefined,
  },
  label: {
    type: String,
    default: undefined,
  },
  as: {
    type: String as PropType<FieldGroupElement>,
    default: 'div',
  },
  resetLabel: {
    type: String,
    default: undefined,
  },
  resetDisabled: {
    type: Boolean,
    default: false,
  },
} as const

export type FieldGroupProps = ExtractPublicPropTypes<typeof props>
  & Omit<HTMLAttributes, 'onReset'>
  & {
    onReset?: () => void
  }

function ResetIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
    </svg>
  )
}

export const FieldGroup = defineComponent({
  name: 'FieldGroup',
  inheritAttrs: false,
  props,
  __typeProps: {} as FieldGroupProps,
  emits: {
    reset: () => true,
  },
  slots: Object as SlotsType<{
    default?: () => VNodeChild
    actions?: () => VNodeChild
    footer?: () => VNodeChild
    resetIcon?: () => VNodeChild
  }>,
  setup(props: FieldGroupProps, { attrs, emit, slots }) {
    const headingId = useId()

    provide(fieldGroupKey, {
      get as() {
        return props.as ?? 'div'
      },
    })

    return () => {
      const {
        'aria-label': attrAriaLabel,
        'aria-labelledby': attrAriaLabelledBy,
        class: className,
        ...native
      } = attrs
      const hasHeader = Boolean(props.title || props.resetLabel || slots.actions)
      const hasActions = Boolean(slots.actions || props.resetLabel)
      const ariaLabel = props.label || (attrAriaLabel as string | undefined)
      const ariaLabelledBy = props.label
        ? undefined
        : (props.title ? headingId : (attrAriaLabelledBy as string | undefined))
      const body = props.as === 'dl'
        ? <dl class="ui-field-group__body">{slots.default?.()}</dl>
        : <div class="ui-field-group__body">{slots.default?.()}</div>

      return (
        <section
          {...native}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          class={['ui-field-group', className]}
        >
          {hasHeader && (
            <div class="ui-field-group__header">
              {props.title && (
                <h3 id={headingId} class="ui-field-group__title ui-text-muted text-xs font-medium">
                  {props.title}
                </h3>
              )}
              {hasActions && (
                <div class="ui-field-group__actions">
                  {slots.actions?.()}
                  {props.resetLabel && (
                    <Button
                      size="sm"
                      shape="square"
                      variant="ghost"
                      class="shrink-0 rounded-lg"
                      aria-label={props.resetLabel}
                      title={props.resetLabel}
                      disabled={props.resetDisabled}
                      onClick={() => emit('reset')}
                    >
                      {slots.resetIcon ? slots.resetIcon() : <ResetIcon />}
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
          {body}
          {slots.footer?.()}
        </section>
      )
    }
  },
})
