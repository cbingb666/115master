import type { ExtractPublicPropTypes, ObjectDirective, PropType, TextareaHTMLAttributes } from 'vue'
import type { InputSize } from '../Input/Input'
import { defineComponent, getCurrentInstance, h, shallowRef, vModelText, withDirectives } from 'vue'
import { scrollbar } from '../Scrollbar/Scrollbar'

export type TextareaSize = InputSize

export interface TextareaHandle {
  readonly element: HTMLTextAreaElement | undefined
  focus: (options?: FocusOptions) => void
  select: () => void
}

const props = {
  size: {
    type: String as PropType<TextareaSize>,
    default: 'md',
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

export type TextareaProps = ExtractPublicPropTypes<typeof props> & TextareaHTMLAttributes

/** Multiline native text entry using the same field surface as Input. */
export const Textarea = defineComponent({
  name: 'Textarea',
  inheritAttrs: false,
  props,
  __typeProps: {} as TextareaProps,
  emits: {
    'update:modelValue': (_value: string | number) => true,
  },
  setup(props: TextareaProps, { attrs, emit, expose }) {
    const instance = getCurrentInstance()
    const element = shallowRef<HTMLTextAreaElement>()
    expose({
      get element() { return element.value },
      focus: (options?: FocusOptions) => element.value?.focus(options),
      select: () => element.value?.select(),
    } satisfies TextareaHandle)

    return () => {
      const field = h('textarea', {
        ...attrs,
        'ref': element,
        'class': ['ui-field ui-textarea', `ui-field-${props.size ?? 'md'}`, ...scrollbar(), attrs.class],
        'onUpdate:modelValue': (value: string | number) => emit('update:modelValue', value),
      })
      return props.modelValue === undefined && !instance?.vnode.props?.['onUpdate:modelValue']
        ? field
        : withDirectives(field, [[vModelText as ObjectDirective, props.modelValue, undefined, props.modelModifiers ?? {}]])
    }
  },
})
