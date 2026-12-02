import type { ExtractPublicPropTypes, HTMLAttributes, PropType } from 'vue'
import { defineComponent } from 'vue'

const props = {
  density: { type: String as PropType<'standard' | 'compact'>, default: 'standard' },
  align: { type: String as PropType<'center' | 'end' | 'between'>, default: 'end' },
} as const

export type PanelFooterProps = ExtractPublicPropTypes<typeof props> & HTMLAttributes

export const PanelFooter = defineComponent({
  name: 'PanelFooter',
  props,
  __typeProps: {} as PanelFooterProps,

  setup(props, { slots }) {
    return () => (
      <footer
        class={[
          'ui-panel-footer ui-panel-gutter',
          props.density === 'compact' && 'ui-panel--compact',
          props.align === 'center' && 'ui-panel-footer--center',
          props.align === 'between' && 'ui-panel-footer--between',
        ]}
      >
        {slots.default?.()}
      </footer>
    )
  },
})
