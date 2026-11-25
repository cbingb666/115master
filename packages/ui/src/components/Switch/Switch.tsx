import type { ExtractPublicPropTypes, InputHTMLAttributes, PropType } from 'vue'
import { defineComponent, ref, shallowRef, watch } from 'vue'

export type SwitchSize = 'xs' | 'sm' | 'md' | 'lg'

export interface SwitchHandle {
  readonly element: HTMLInputElement | undefined
  focus: (options?: FocusOptions) => void
}

const sizes: Record<SwitchSize, string> = {
  xs: 'toggle-xs',
  sm: 'toggle-sm',
  md: 'toggle-md',
  lg: 'toggle-lg',
}

const props = {
  size: {
    type: String as PropType<SwitchSize>,
    default: 'md',
  },
  modelValue: {
    type: Boolean as PropType<boolean>,
    default: undefined,
  },
} as const

export type SwitchProps = ExtractPublicPropTypes<typeof props> & Omit<InputHTMLAttributes, 'size' | 'type' | 'role'>

function parseBooleanish(value: unknown): boolean {
  return value === '' || Boolean(value)
}

function invokeListeners(listener: unknown, event: Event) {
  if (typeof listener === 'function')
    listener(event)
  else if (Array.isArray(listener))
    listener.forEach(fn => typeof fn === 'function' && fn(event))
}

/** Native switch built on a checkbox input with role="switch" and daisyUI toggle styling. */
export const Switch = defineComponent({
  name: 'Switch',
  inheritAttrs: false,
  props,
  __typeProps: {} as SwitchProps,
  emits: {
    'update:modelValue': (_value: boolean) => true,
  },
  setup(props: SwitchProps, { attrs, emit, expose }) {
    const element = shallowRef<HTMLInputElement>()
    const uncontrolledChecked = ref(parseBooleanish(attrs.checked))

    watch(() => attrs.checked, (next) => {
      if (next !== undefined)
        uncontrolledChecked.value = parseBooleanish(next)
    })

    expose({
      get element() { return element.value },
      focus: (options?: FocusOptions) => element.value?.focus(options),
    } satisfies SwitchHandle)

    return () => {
      const {
        'aria-checked': ariaChecked,
        checked: _checked,
        class: className,
        onChange,
        ...native
      } = attrs
      const resolvedChecked = props.modelValue !== undefined
        ? props.modelValue
        : uncontrolledChecked.value

      const resolvedAriaChecked = typeof ariaChecked === 'boolean'
        || ariaChecked === 'true'
        || ariaChecked === 'false'
        || ariaChecked === 'mixed'
        ? ariaChecked
        : (resolvedChecked ? 'true' : 'false')

      return (
        <input
          {...native}
          ref={element}
          type="checkbox"
          role="switch"
          class={['toggle toggle-primary shrink-0', sizes[props.size ?? 'md'], className]}
          checked={resolvedChecked}
          aria-checked={resolvedAriaChecked}
          onChange={(event: Event) => {
            const next = (event.target as HTMLInputElement).checked
            if (props.modelValue === undefined)
              uncontrolledChecked.value = next
            emit('update:modelValue', next)
            invokeListeners(onChange, event)
          }}
        />
      )
    }
  },
})
