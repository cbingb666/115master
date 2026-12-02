import type { ExtractPublicPropTypes, HTMLAttributes, PropType, SlotsType, VNodeChild } from 'vue'
import { defineComponent, mergeProps } from 'vue'

export type DrawerHeaderSeparator = 'none' | 'divider' | 'fade'

const props = {
  separator: {
    type: String as PropType<DrawerHeaderSeparator>,
    default: 'none',
  },
} as const

export type DrawerHeaderProps = ExtractPublicPropTypes<typeof props> & HTMLAttributes

export const DrawerHeader = defineComponent({
  name: 'DrawerHeader',

  inheritAttrs: false,

  props,
  __typeProps: {} as DrawerHeaderProps,

  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,

  setup(props, { attrs, slots }) {
    return () => {
      const separator = props.separator ?? 'none'

      return (
        <header
          {...mergeProps(attrs, {
            'class': ['ui-drawer-header ui-panel-gutter', separator !== 'none' && `ui-drawer-header--${separator}`],
            'data-ui-drawer-header': '',
            'data-ui-drawer-header-separator': separator,
          })}
        >
          {slots.default?.()}
        </header>
      )
    }
  },
})
