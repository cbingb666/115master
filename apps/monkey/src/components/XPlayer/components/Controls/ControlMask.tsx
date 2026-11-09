import type { SlotsType, VNodeChild } from 'vue'
import { defineComponent, withModifiers } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { clsx } from '@/utils/clsx'

export default defineComponent({
  name: 'ControlMask',

  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,

  setup(_props, { slots }) {
    const styles = clsx({
      mask: 'relative flex-1',
    })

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
        class={styles.mask}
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
