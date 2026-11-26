import type { ExtractPublicPropTypes, PropType } from 'vue'
import { defineComponent, mergeProps } from 'vue'

export type SkeletonShape = 'line' | 'block' | 'circle'

const props = {
  shape: {
    type: String as PropType<SkeletonShape>,
    default: 'block',
  },
} as const

export type SkeletonProps = ExtractPublicPropTypes<typeof props>

/**
 * A decorative placeholder for content that keeps its layout while loading.
 * Callers own its size and announce the busy state on the surrounding region.
 */
export const Skeleton = defineComponent({
  name: 'Skeleton',

  inheritAttrs: false,

  props,

  setup(props, { attrs }) {
    return () => (
      <span
        {...mergeProps(attrs, {
          'aria-hidden': 'true',
          'data-ui-skeleton': '',
          'data-shape': props.shape,
          'class': 'skeleton ui-skeleton',
        })}
      />
    )
  },
})
