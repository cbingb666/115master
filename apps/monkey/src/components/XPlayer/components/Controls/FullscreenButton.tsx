import { Button } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { I, Icon } from '@/icons'

export default defineComponent({
  name: 'FullscreenButton',

  setup() {
    const { fullscreen, shortcuts } = usePlayerContext()

    const icon = computed(() => {
      return fullscreen.isFullscreen.value
        ? I.FULLSCREEN_EXIT
        : I.FULLSCREEN
    })

    const NAME = '全屏'

    const fullscreenTip = computed(() => {
      const tip = shortcuts.getShortcutsTip('toggleFullscreen')
      return `${NAME}${tip}`
    })

    return () => (
      <Button
        variant="ghost"
        shape="circle"
        class={{ 'swap-active': !fullscreen.isFullscreen.value }}
        title={fullscreenTip.value}
        onClick={fullscreen.toggleFullscreen}
      >
        <Icon class="size-7" name={icon.value} />
      </Button>
    )
  },
})
