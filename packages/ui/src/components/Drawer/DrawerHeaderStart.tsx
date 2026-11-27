import type { HTMLAttributes, SlotsType, VNodeChild } from 'vue'
import { defineComponent, mergeProps } from 'vue'

export const DrawerHeaderStart = defineComponent({
  name: 'DrawerHeaderStart',

  inheritAttrs: false,
  __typeProps: {} as HTMLAttributes,

  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,

  setup(_, { attrs, slots }) {
    return () => (
      <div
        {...mergeProps(attrs, {
          'class': 'ui-drawer-header__start',
          'data-ui-drawer-header-start': '',
        })}
      >
        {slots.default?.()}
      </div>
    )
  },
})
