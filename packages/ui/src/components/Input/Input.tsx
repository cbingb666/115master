import type { ExtractPublicPropTypes, InputHTMLAttributes, ObjectDirective, PropType, SlotsType, VNodeChild } from 'vue'
import { defineComponent, getCurrentInstance, h, shallowRef, vModelText, withDirectives } from 'vue'

export type InputSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl'
export type InputShape = 'default' | 'pill'
export type InputVariant = 'default' | 'plain'

export interface InputHandle {
  readonly element: HTMLInputElement | undefined
  focus: (options?: FocusOptions) => void
  select: () => void
}

const props = {
  size: {
    type: String as PropType<InputSize>,
    default: 'md',
  },
  shape: {
    type: String as PropType<InputShape>,
    default: 'default',
  },
  variant: {
    type: String as PropType<InputVariant>,
    default: 'default',
  },
  modelValue: {
    type: [String, Number] as PropType<string | number>,
    default: undefined,
  },
  modelModifiers: {
    type: Object as PropType<Record<string, boolean>>,
    default: () => ({}),
  },
} as const

export type InputProps = ExtractPublicPropTypes<typeof props> & Omit<InputHTMLAttributes, 'size'>

/** Native text entry; labels, validation messages and business actions belong to callers. */
export const Input = defineComponent({
  name: 'Input',
  inheritAttrs: false,
  props,
  __typeProps: {} as InputProps,
  emits: {
    'update:modelValue': (_value: string | number) => true,
  },
  slots: Object as SlotsType<{
    prefix?: () => VNodeChild
    suffix?: () => VNodeChild
  }>,
  setup(props: InputProps, { attrs, emit, expose, slots }) {
    const instance = getCurrentInstance()
    const element = shallowRef<HTMLInputElement>()
    expose({
      get element() { return element.value },
      focus: (options?: FocusOptions) => element.value?.focus(options),
      select: () => element.value?.select(),
    } satisfies InputHandle)

    return () => {
      const { class: layout, style, ...native } = attrs
      const field = h('input', {
        ...native,
        'ref': element,
        'class': 'ui-input__control',
        'onUpdate:modelValue': (value: string | number) => emit('update:modelValue', value),
      })
      return h('span', {
        class: ['ui-field ui-input', `ui-field-${props.size ?? 'md'}`, props.shape === 'pill' && 'ui-input-pill', props.variant === 'plain' && 'ui-input-plain', layout],
        style,
        onClick: (event: MouseEvent) => {
          const target = event.target instanceof Element
            ? event.target.closest('input, button, a, select, textarea, [tabindex], [contenteditable]')
            : null
          if (event.defaultPrevented || (target && (event.currentTarget as Element).contains(target)))
            return
          element.value?.focus()
        },
      }, [
        slots.prefix && h('span', { class: 'ui-input__affix' }, [slots.prefix()]),
        props.modelValue === undefined && !instance?.vnode.props?.['onUpdate:modelValue']
          ? field
          : withDirectives(field, [[vModelText as ObjectDirective, props.modelValue, undefined, props.modelModifiers ?? {}]]),
        slots.suffix && h('span', { class: 'ui-input__affix' }, [slots.suffix()]),
      ])
    }
  },
})
