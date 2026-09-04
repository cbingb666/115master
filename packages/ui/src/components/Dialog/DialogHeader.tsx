import type { SlotsType, VNodeChild } from 'vue'
import { defineComponent, mergeProps } from 'vue'

/** Custom header surface that inherits immersive Dialog handle and fade behavior. */
export const DialogHeader = defineComponent({
  name: 'DialogHeader',

  inheritAttrs: false,

  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,

  setup(_, { attrs, slots }) {
    return () => (
      <header
        {...mergeProps(attrs, {
          'class': 'ui-dialog__immersive-header',
          'data-ui-dialog-header': '',
        })}
      >
        <span class="ui-dialog__header-spacer" aria-hidden="true" />
        {slots.default?.()}
      </header>
    )
  },
})
