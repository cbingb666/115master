import type { HTMLAttributes, SlotsType, VNodeChild } from 'vue'
import { defineComponent, mergeProps } from 'vue'

export const DrawerHeaderEnd = defineComponent({
  name: 'DrawerHeaderEnd',

  inheritAttrs: false,
  __typeProps: {} as HTMLAttributes,

  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,

  setup(_, { attrs, slots }) {
    return () => (
      <div
        {...mergeProps(attrs, {
          'class': 'ui-drawer-header__end',
          'data-ui-drawer-header-end': '',
        })}
      >
        {slots.default?.()}
      </div>
    )
  },
})
