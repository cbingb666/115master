import type { Component, PropType, SlotsType, VNodeChild } from 'vue'
import { defineComponent, h } from 'vue'

const FileTag = defineComponent({
  name: 'FileTag',
  props: {
    as: { type: [String, Object] as PropType<'span' | 'button' | Component>, default: 'span' },
    color: String,
  },
  emits: {
    click: (_event: MouseEvent) => true,
  },
  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,
  setup(props, { emit, slots }) {
    return () => {
      const propsForTag = {
        type: props.as === 'button' ? 'button' : undefined,
        class: [
          'text-base-content/80 inline-flex items-center gap-1.5 rounded-sm py-0.5 text-xs font-normal',
          props.as !== 'span' && 'hover:text-base-content/85 cursor-pointer',
        ],
        onClick: (event: MouseEvent) => emit('click', event),
      }
      const children = () => {
        const content = slots.default?.()
        const userChildren = Array.isArray(content) ? content : content == null ? [] : [content]
        return [
          <span aria-hidden="true" class="inline-flex size-3.5 shrink-0 items-center justify-center">
            <span class="bg-base-content/30 border-base-content/15 size-2.5 rounded-full border" style={{ backgroundColor: props.color || undefined }} />
          </span>,
          ...userChildren,
        ]
      }
      return typeof props.as === 'string'
        ? h(props.as, propsForTag, children())
        : h(props.as, propsForTag, { default: children })
    }
  },
})

export default FileTag
