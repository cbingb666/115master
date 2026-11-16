import type { SlotsType, VNodeChild } from 'vue'
import { defineComponent, withModifiers } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'

export default defineComponent({
  name: 'ControlMask',

  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,

  setup(_props, { slots }) {
    const {
      fullscreen,
      playerCore: player,
      contextMenu,
    } = usePlayerContext()

    /** 处理单击事件 */
    function handleClick() {
      player.value?.togglePlay()
    }

    /** 处理双击事件 */
    function handleDoubleClick() {
      fullscreen.toggleFullscreen()
    }

    return () => (
      <div
        class="relative flex-1"
        data-app-player-play-area=""
        onClick={withModifiers(handleClick, ['self'])}
        onDblclick={withModifiers(handleDoubleClick, ['self'])}
        onContextmenu={(event) => {
          event.preventDefault()
          contextMenu.handleContextMenu(event)
        }}
      >
        {slots.default?.()}
      </div>
    )
  },
})
