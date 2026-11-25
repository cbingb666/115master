import type {
  AllowedComponentProps,
  ComponentCustomProps,
  PropType,
  SelectHTMLAttributes,
  VNodeChild,
  VNodeProps,
} from 'vue'
import { defineComponent, shallowRef } from 'vue'

export type SelectSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl'
export type SelectVariant = 'default' | 'ghost'

export interface SelectOption<T extends string | number = string> {
  readonly value: T
  readonly label: string
  readonly disabled?: boolean
}

export interface SelectHandle {
  readonly element: HTMLSelectElement | undefined
  focus: (options?: FocusOptions) => void
}

export interface SelectProps<T extends string | number = string> {
  options?: readonly SelectOption<T>[]
  modelValue?: T
  size?: SelectSize
  variant?: SelectVariant
}

export interface SelectSlots {
  default?: () => VNodeChild
}

const sizes: Record<SelectSize, string> = {
  xs: 'select-xs',
  sm: 'select-sm',
  md: 'select-md',
  lg: 'select-lg',
  xl: 'select-xl',
}

function invokeListeners(listener: unknown, event: Event) {
  if (typeof listener === 'function')
    listener(event)
  else if (Array.isArray(listener))
    listener.forEach(fn => typeof fn === 'function' && fn(event))
}

const SelectImpl = defineComponent({
  name: 'Select',
  inheritAttrs: false,
  props: {
    options: {
      type: Array as PropType<readonly SelectOption<string | number>[]>,
      default: undefined,
    },
    modelValue: {
      type: [String, Number] as PropType<string | number>,
      default: undefined,
    },
    size: {
      type: String as PropType<SelectSize>,
      default: 'md',
    },
    variant: {
      type: String as PropType<SelectVariant>,
      default: 'default',
    },
  },
  emits: {
    'update:modelValue': (_value: string | number) => true,
  },
  setup(props, { attrs, emit, expose, slots }) {
    const element = shallowRef<HTMLSelectElement>()

    expose({
      get element() { return element.value },
      focus: (options?: FocusOptions) => element.value?.focus(options),
    } satisfies SelectHandle)

    return () => {
      const { class: className, onChange, value: nativeValue, ...native } = attrs
      const hasStringCollision = Boolean(props.options && (() => {
        const seen = new Set<string>()
        for (const option of props.options) {
          const text = String(option.value)
          if (seen.has(text))
            return true
          seen.add(text)
        }
        return false
      })())
      const encodeValue = (val: string | number) => hasStringCollision
        ? `${typeof val === 'number' ? 'n:' : 's:'}${String(val)}`
        : String(val)
      const activeRaw = props.modelValue !== undefined
        ? props.modelValue
        : (typeof nativeValue === 'string' || typeof nativeValue === 'number' ? nativeValue : undefined)
      const resolvedValue = activeRaw !== undefined ? encodeValue(activeRaw) : undefined

      return (
        <select
          {...native}
          {...(resolvedValue !== undefined ? { value: resolvedValue } : {})}
          ref={element}
          class={[
            'select appearance-none',
            sizes[props.size ?? 'md'],
            props.variant === 'ghost' && 'select-ghost',
            className,
          ]}
          onChange={(event: Event) => {
            const target = event.target as HTMLSelectElement
            const raw = target.value
            const byIndex = typeof target.selectedIndex === 'number' && target.selectedIndex >= 0
              ? props.options?.[target.selectedIndex]
              : undefined
            const matched = byIndex && encodeValue(byIndex.value) === raw
              ? byIndex
              : props.options?.find(option => encodeValue(option.value) === raw)
            emit('update:modelValue', matched ? matched.value : raw)
            invokeListeners(onChange, event)
          }}
        >
          {props.options
            ? props.options.map((option, index) => {
                const encoded = encodeValue(option.value)
                return (
                  <option
                    key={`${typeof option.value}:${String(option.value)}:${index}`}
                    value={encoded}
                    disabled={option.disabled}
                    selected={resolvedValue !== undefined ? resolvedValue === encoded : undefined}
                  >
                    {option.label}
                  </option>
                )
              })
            : slots.default?.()}
        </select>
      )
    }
  },
})

/** Native select preserving platform menus and forms.css material with narrowed option values. */
export const Select = SelectImpl as unknown as {
  new<T extends string | number = string>(): SelectHandle & {
    $props: VNodeProps
      & AllowedComponentProps
      & ComponentCustomProps
      & Omit<SelectHTMLAttributes, 'size'>
      & SelectProps<T>
      & {
        'onUpdate:modelValue'?: (value: T) => void
        'v-slots'?: SelectSlots
      }
    $slots: SelectSlots
  }
}
