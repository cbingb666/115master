import type { PropType, SlotsType, VNodeChild } from 'vue'
import { Pill } from '@115master/ui'
import { defineComponent } from 'vue'
import './PlayerControlSurface.css'

const PlayerControlSurface = defineComponent({
  name: 'PlayerControlSurface',

  props: {
    size: { type: String as PropType<'sm' | 'md'>, default: 'md' },
    toolbar: Boolean,
  },

  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,

  setup(props, { slots }) {
    return () => (
      <Pill
        as="div"
        variant={props.toolbar ? 'floating' : 'plain'}
        size={props.size}
        class={[
          'x-player-control-surface relative h-auto gap-0',
          props.size === 'sm' ? 'x-player-control-surface-sm min-h-8' : 'min-h-11',
          props.toolbar ? 'x-player-toolbar shrink-0 p-1' : 'ui-surface-panel px-0',
        ]}
      >
        {slots.default?.()}
      </Pill>
    )
  },
})

export default PlayerControlSurface
