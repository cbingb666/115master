import type {
  ExtractPublicPropTypes,
  HTMLAttributes,
  PropType,
  SlotsType,
  VNodeChild,
} from 'vue'
import { defineComponent, getCurrentInstance, shallowRef, useId } from 'vue'
import { Button } from '../Button/Button'

const props = {
  label: {
    type: String,
    required: true,
  },
  ariaLabel: {
    type: String,
    default: undefined,
  },
  modelValue: {
    type: Number,
    required: true,
  },
  min: {
    type: Number,
    required: true,
  },
  max: {
    type: Number,
    required: true,
  },
  step: {
    type: Number,
    default: undefined,
  },
  defaultValue: {
    type: Number,
    default: undefined,
  },
  formatValue: {
    type: Function as PropType<(value: number) => string>,
    default: undefined,
  },
  resetLabel: {
    type: String,
    default: undefined,
  },
} as const

export type SliderRowProps = ExtractPublicPropTypes<typeof props>
  & Omit<HTMLAttributes, 'onReset'>
  & {
    'onUpdate:modelValue'?: (value: number) => void
    'onReset'?: () => void
  }

function ResetIcon() {
  return (
    <svg
      width="12"
      height="12"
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

export const SliderRow = defineComponent({
  name: 'SliderRow',
  inheritAttrs: false,
  props,
  __typeProps: {} as SliderRowProps,
  emits: {
    'update:modelValue': (_value: number) => true,
    'reset': () => true,
  },
  slots: Object as SlotsType<{
    resetIcon?: () => VNodeChild
  }>,
  setup(props: SliderRowProps, { attrs, emit, slots }) {
    const instance = getCurrentInstance()
    const sliderId = useId()
    const inputRef = shallowRef<HTMLInputElement>()

    function handleReset() {
      emit('reset')
      inputRef.value?.focus({ preventScroll: true })
    }

    return () => {
      const { class: className, ...native } = attrs
      const hasReset = Boolean(instance?.vnode.props?.onReset)
      const modified = props.defaultValue !== undefined && props.modelValue !== props.defaultValue
      const formatted = props.formatValue ? props.formatValue(props.modelValue) : String(props.modelValue)
      const resetText = props.resetLabel ?? `重置${props.label}`

      return (
        <div
          {...native}
          class={['ui-slider-row', hasReset && 'ui-slider-row--resettable', className]}
        >
          <label for={sliderId} class="ui-slider-row__label">
            {props.label}
          </label>
          <input
            ref={inputRef}
            id={sliderId}
            type="range"
            class="range range-xs range-primary block w-full"
            aria-label={props.ariaLabel ?? props.label}
            value={props.modelValue}
            min={props.min}
            max={props.max}
            step={props.step}
            onInput={(event: Event) => {
              const target = event.target as HTMLInputElement
              const next = typeof target.valueAsNumber === 'number'
                ? target.valueAsNumber
                : Number(target.value)
              if (Number.isFinite(next))
                emit('update:modelValue', next)
            }}
            onDblclick={() => {
              if (hasReset && modified)
                emit('reset')
            }}
          />
          <output
            for={sliderId}
            class={['ui-slider-row__value tabular-nums', modified ? 'text-base-content font-medium' : 'ui-text-muted']}
          >
            {formatted}
          </output>
          {hasReset && (
            <div class="ui-slider-row__reset">
              {modified
                ? (
                    <Button
                      size="xs"
                      shape="square"
                      variant="ghost"
                      class="ui-text-muted hover:text-base-content shrink-0 rounded-md"
                      aria-label={resetText}
                      title={resetText}
                      onClick={handleReset}
                    >
                      {slots.resetIcon ? slots.resetIcon() : <ResetIcon />}
                    </Button>
                  )
                : <span aria-hidden="true" />}
            </div>
          )}
        </div>
      )
    }
  },
})
