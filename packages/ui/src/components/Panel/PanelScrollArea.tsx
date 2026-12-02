import type { ExtractPublicPropTypes, HTMLAttributes, PropType } from 'vue'
import type { ScrollFade } from '../../scrollFade'
import type { ScrollbarSize } from '../Scrollbar/Scrollbar'
import { defineComponent, shallowRef } from 'vue'
import { vScrollFade } from '../../scrollFade'
import { scrollbar } from '../Scrollbar/Scrollbar'

const props = {
  density: { type: String as PropType<'standard' | 'compact'>, default: 'standard' },
  /** Leave content in document flow when a surrounding element handles scrolling. */
  scrollable: { type: Boolean, default: true },
  inset: { type: String as PropType<'both' | 'inline' | 'none'>, default: 'both' },
  edgeFade: { type: [Boolean, String] as PropType<ScrollFade>, default: undefined },
  scrollbarSize: { type: String as PropType<ScrollbarSize>, default: undefined },
} as const

export type PanelScrollAreaProps = ExtractPublicPropTypes<typeof props> & HTMLAttributes

export interface PanelScrollAreaHandle {
  readonly element: HTMLDivElement | null
}

export const PanelScrollArea = defineComponent({
  name: 'PanelScrollArea',
  directives: { 'scroll-fade': vScrollFade },
  props,
  __typeProps: {} as PanelScrollAreaProps,

  setup(props, { expose, slots }) {
    const element = shallowRef<HTMLDivElement | null>(null)

    expose({
      get element() {
        return element.value
      },
    } satisfies PanelScrollAreaHandle)

    return () => {
      const fade = typeof props.edgeFade === 'string' ? props.edgeFade : props.density

      return (
        <div
          ref={element}
          v-scroll-fade={props.scrollable && props.edgeFade !== false && fade}
          class={[
            'ui-panel-scroll-area',
            props.density === 'compact' && 'ui-panel--compact',
            props.inset !== 'none' && 'ui-panel-gutter',
            props.inset === 'both' && 'ui-panel-scroll-area--block-inset',
            props.scrollable && ['ui-panel-scroll-area--scroll', scrollbar(props.scrollbarSize ?? (props.density === 'compact' ? 'sm' : 'md'))],
          ]}
        >
          {slots.default?.()}
        </div>
      )
    }
  },
})
