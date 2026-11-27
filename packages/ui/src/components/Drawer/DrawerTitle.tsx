import type { ExtractPublicPropTypes, HTMLAttributes, PropType, SlotsType, VNodeChild } from 'vue'
import { defineComponent, mergeProps } from 'vue'

export type DrawerTitleAs = 'h1' | 'h2' | 'h3' | 'p' | 'span'

const props = {
  as: {
    type: String as PropType<DrawerTitleAs>,
    default: 'h2',
  },
} as const

export type DrawerTitleProps = ExtractPublicPropTypes<typeof props> & HTMLAttributes

export const DrawerTitle = defineComponent({
  name: 'DrawerTitle',

  inheritAttrs: false,

  props,
  __typeProps: {} as DrawerTitleProps,

  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,

  setup(props, { attrs, slots }) {
    return () => {
      const Tag = props.as ?? 'h2'

      return (
        <Tag
          {...mergeProps(attrs, {
            'class': 'ui-drawer-title',
            'data-ui-drawer-title': '',
          })}
        >
          {slots.default?.()}
        </Tag>
      )
    }
  },
})
