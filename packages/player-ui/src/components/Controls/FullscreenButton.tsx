import { Button } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import { I, Icon } from '../../icons'

export default defineComponent({
  name: 'FullscreenButton',

  setup() {
    const { fullscreen, shortcuts } = usePlayerContext()

    const icon = computed(() => {
      return fullscreen.isFullscreen.value
        ? I.FULLSCREEN_EXIT
        : I.FULLSCREEN
    })

    const label = computed(() => fullscreen.isFullscreen.value ? '退出全屏' : '全屏')

    const fullscreenTip = computed(() => {
      const tip = shortcuts.getShortcutsTip('toggleFullscreen')
      return `${label.value}${tip}`
    })

    return () => (
      <Button
        variant="ghost"
        shape="circle"
        class={['x-player-toolbar-button', { 'swap-active': !fullscreen.isFullscreen.value }]}
        aria-label={label.value}
        title={fullscreenTip.value}
        onClick={fullscreen.toggleFullscreen}
      >
        <Icon class="x-player-toolbar-icon" size="custom" name={icon.value} />
      </Button>
    )
  },
})
