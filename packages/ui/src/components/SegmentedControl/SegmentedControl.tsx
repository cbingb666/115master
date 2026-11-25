import type {
  AllowedComponentProps,
  ComponentCustomProps,
  HTMLAttributes,
  PropType,
  VNodeChild,
  VNodeProps,
} from 'vue'
import { defineComponent, useId } from 'vue'

export type SegmentedControlSize = 'sm' | 'md'

export interface SegmentedControlOption<T extends string = string> {
  readonly value: T
  readonly label: string
  readonly disabled?: boolean
}

export interface SegmentedControlOptionSlotProps<
  T extends string = string,
  O extends SegmentedControlOption<T> = SegmentedControlOption<T>,
> {
  option: O
  checked: boolean
}

export interface SegmentedControlProps<
  T extends string = string,
  O extends SegmentedControlOption<T> = SegmentedControlOption<T>,
> {
  options: readonly O[]
  modelValue: T
  name?: string
  size?: SegmentedControlSize
  disabled?: boolean
}

export interface SegmentedControlSlots<
  T extends string = string,
  O extends SegmentedControlOption<T> = SegmentedControlOption<T>,
> {
  option?: (props: SegmentedControlOptionSlotProps<T, O>) => VNodeChild
}

const SegmentedControlImpl = defineComponent({
  name: 'SegmentedControl',
  inheritAttrs: false,
  props: {
    options: {
      type: Array as PropType<readonly SegmentedControlOption[]>,
      required: true,
    },
    modelValue: {
      type: String,
      required: true,
    },
    name: {
      type: String,
      default: undefined,
    },
    size: {
      type: String as PropType<SegmentedControlSize>,
      default: 'md',
    },
    disabled: {
      type: Boolean,
      default: false,
    },
  },
  emits: {
    'update:modelValue': (_value: string) => true,
  },
  setup(props, { attrs, emit, slots }) {
    const fallbackName = useId()

    return () => {
      const { class: className, ...native } = attrs
      const groupName = props.name ?? fallbackName

      return (
        <div
          {...native}
          role="radiogroup"
          aria-disabled={props.disabled || undefined}
          class={['ui-segmented', props.size === 'sm' && 'ui-segmented-sm', className]}
        >
          {props.options.map((option) => {
            const checked = props.modelValue === option.value
            const optionDisabled = Boolean(props.disabled || option.disabled)

            return (
              <label key={option.value} class="ui-segmented__item">
                <input
                  type="radio"
                  name={groupName}
                  value={option.value}
                  class="ui-segmented__input"
                  aria-label={option.label}
                  checked={checked}
                  disabled={optionDisabled}
                  onChange={() => {
                    if (optionDisabled)
                      return
                    emit('update:modelValue', option.value)
                  }}
                />
                <span class="ui-segmented__option">
                  {slots.option ? slots.option({ option, checked }) : option.label}
                </span>
              </label>
            )
          })}
        </div>
      )
    }
  },
})

/** Native radio-backed segmented selector with single Tab stop and arrow roving focus. */
export const SegmentedControl = SegmentedControlImpl as unknown as {
  new<
    T extends string = string,
    O extends SegmentedControlOption<T> = SegmentedControlOption<T>,
  >(): {
    $props: VNodeProps
      & AllowedComponentProps
      & ComponentCustomProps
      & Omit<HTMLAttributes, 'role'>
      & SegmentedControlProps<T, O>
      & {
        'onUpdate:modelValue'?: (value: T) => void
        'v-slots'?: SegmentedControlSlots<T, O>
      }
    $slots: SegmentedControlSlots<T, O>
  }
}
