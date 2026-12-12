import type { ExtractPublicPropTypes, HTMLAttributes, PropType, SlotsType, VNodeChild } from 'vue'
import type { ScrollFade } from '../../scrollFade'
import type { ScrollbarSize } from '../Scrollbar/Scrollbar'
import { useElementSize } from '@vueuse/core'
import { defineComponent, mergeProps, shallowRef } from 'vue'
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
  readonly headerHeight: number
}

export const PanelScrollArea = defineComponent({
  name: 'PanelScrollArea',
  directives: { 'scroll-fade': vScrollFade },
  inheritAttrs: false,
  props,
  __typeProps: {} as PanelScrollAreaProps,

  slots: Object as SlotsType<{
    /** Fixed header with translucent scroll edges while the viewport handles scrolling. */
    header?: () => VNodeChild
    default?: () => VNodeChild
  }>,

  setup(props, { attrs, expose, slots }) {
    const element = shallowRef<HTMLDivElement | null>(null)
    const header = shallowRef<HTMLElement>()
    const { height: headerHeight } = useElementSize(header, undefined, { box: 'border-box' })

    expose({
      get element() {
        return element.value
      },
      get headerHeight() {
        return headerHeight.value
      },
    } satisfies PanelScrollAreaHandle)

    return () => {
      const fade = typeof props.edgeFade === 'string' ? props.edgeFade : props.density

      const immersive = !!slots.header && props.scrollable
      const viewport = (
        <div
          ref={element}
          v-scroll-fade={!immersive && props.scrollable && props.edgeFade !== false && fade}
          {...mergeProps({
            class: [
              'ui-panel-scroll-area',
              props.density === 'compact' && 'ui-panel--compact',
              props.inset !== 'none' && 'ui-panel-gutter',
              props.inset === 'both' && 'ui-panel-scroll-area--block-inset',
              props.scrollable && ['ui-panel-scroll-area--scroll', scrollbar(props.scrollbarSize ?? (props.density === 'compact' ? 'sm' : 'md'))],
            ],
          }, attrs)}
        >
          {slots.default?.()}
        </div>
      )

      if (!slots.header)
        return viewport

      return (
        <div
          class={['ui-panel-scroll-frame', immersive && 'ui-panel-scroll-frame--immersive']}
          style={immersive ? { '--ui-panel-header-height': `${headerHeight.value}px` } : undefined}
        >
          <div ref={header} class="ui-panel-scroll-frame__header">{slots.header()}</div>
          {viewport}
        </div>
      )
    }
  },
})
