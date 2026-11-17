import type { PropType, SlotsType, VNodeChild } from 'vue'
import { Pill } from '@115master/ui'
import { defineComponent } from 'vue'
import './PlayerControlSurface.css'

/**
 * 播放器控制表面。统一承载一层不透明主题表面，内部动作铺满对应区域，共享轻量底色反馈。
 */
const PlayerControlSurface = defineComponent({
  name: 'PlayerControlSurface',

  props: {
    size: { type: String as PropType<'sm' | 'md'>, default: 'md' },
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
        size={props.size}
        class={[
          'x-player-control-surface relative h-auto gap-0 px-0',
          props.size === 'sm' ? 'x-player-control-surface-sm min-h-8' : 'min-h-11',
          'ui-surface-panel',
          props.class,
        ].filter(Boolean).join(' ')}
      >
        {slots.default?.()}
      </Pill>
    )
  },
})

export default PlayerControlSurface
