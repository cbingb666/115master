import type { SlotsType, VNodeChild } from 'vue'
import { Pill } from '@115master/ui'
import { defineComponent } from 'vue'
import './PlayerControlSurface.css'

/**
 * 播放器控制表面。统一承载一层 Panel Glass，内部动作铺满对应区域，共享轻量底色反馈。
 */
const PlayerControlSurface = defineComponent({
  name: 'PlayerControlSurface',

  props: {
    class: {
      type: String,
      default: '',
    },
  },

  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,

  setup(props, { slots }) {
    return () => (
      <Pill
        as="div"
        variant="plain"
        size="md"
        class={[
          'x-player-control-surface relative h-auto min-h-11 gap-0 px-0',
          'ui-glass-panel',
          props.class,
        ].filter(Boolean).join(' ')}
      >
        {slots.default?.()}
      </Pill>
    )
  },
})

export default PlayerControlSurface
