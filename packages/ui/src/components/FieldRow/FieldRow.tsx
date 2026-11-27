import type {
  ExtractPublicPropTypes,
  HTMLAttributes,
  PropType,
  SlotsType,
  VNodeChild,
} from 'vue'
import { defineComponent, useId } from 'vue'
import { useFieldGroup } from '../FieldGroup/context'

export type FieldRowAlign = 'center' | 'start'

export interface FieldRowSlotProps {
  id: string | undefined
  describedBy: string | undefined
  invalid: boolean
}

const props = {
  label: {
    type: String,
    required: true,
  },
  srOnlyLabel: {
    type: Boolean,
    default: false,
  },
  htmlFor: {
    type: [String, Boolean] as PropType<string | false>,
    default: undefined,
  },
  description: {
    type: String,
    default: undefined,
  },
  error: {
    type: String,
    default: undefined,
  },
  indent: {
    type: Boolean,
    default: false,
  },
  align: {
    type: String as PropType<FieldRowAlign>,
    default: 'center',
  },
} as const

export type FieldRowProps = ExtractPublicPropTypes<typeof props> & HTMLAttributes

export const FieldRow = defineComponent({
  name: 'FieldRow',
  inheritAttrs: false,
  props,
  __typeProps: {} as FieldRowProps,
  slots: Object as SlotsType<{
    default?: (props: FieldRowSlotProps) => VNodeChild
    labelAddon?: () => VNodeChild
  }>,
  setup(props: FieldRowProps, { attrs, slots }) {
    const fieldGroup = useFieldGroup()
    const fallbackId = useId()
    const descriptionId = `${fallbackId}-desc`
    const errorId = `${fallbackId}-error`

    return () => {
      const { class: className, ...native } = attrs

      if (fieldGroup?.as === 'dl') {
        return (
          <div
            {...native}
            class={[
              'ui-field-row ui-field-row--dl',
              props.indent && 'ui-field-row--indent',
              props.align === 'start' && 'ui-field-row--start',
              className,
            ]}
          >
            <dt class={props.srOnlyLabel ? 'sr-only' : 'ui-field-row__term'}>
              {props.label}
              {slots.labelAddon?.()}
            </dt>
            <dd class="ui-field-row__details">
              {slots.default?.({ id: undefined, describedBy: undefined, invalid: false })}
            </dd>
          </div>
        )
      }

      const interactive = props.htmlFor !== false
      const controlId = interactive
        ? (typeof props.htmlFor === 'string' && props.htmlFor ? props.htmlFor : fallbackId)
        : undefined
      const describedByIds: string[] = []
      if (props.description)
        describedByIds.push(descriptionId)
      if (props.error)
        describedByIds.push(errorId)
      const describedBy = describedByIds.length > 0 ? describedByIds.join(' ') : undefined
      const invalid = Boolean(props.error)

      return (
        <div
          {...native}
          class={['ui-field-row', props.indent && 'ui-field-row--indent', className]}
        >
          <div class={['ui-field-row__main', props.align === 'start' && 'ui-field-row--start']}>
            <div class={['ui-field-row__label-col', props.srOnlyLabel && 'sr-only']}>
              <div class="ui-field-row__label-line">
                {interactive
                  ? (
                      <label for={controlId} class="ui-field-row__label ui-field-row__label--interactive">
                        {props.label}
                      </label>
                    )
                  : <span class="ui-field-row__label">{props.label}</span>}
                {slots.labelAddon?.()}
              </div>
              {props.description && (
                <p id={descriptionId} class="ui-field-row__description ui-text-muted text-xs leading-5">
                  {props.description}
                </p>
              )}
            </div>
            {slots.default?.({ id: controlId, describedBy, invalid })}
          </div>
          {props.error && (
            <p id={errorId} role="status" class="ui-field-row__error ui-text-error pb-2 text-xs">
              {props.error}
            </p>
          )}
        </div>
      )
    }
  },
})
