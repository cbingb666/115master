import { Button } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import PlayIcon from '../PlayIcon'

export default defineComponent({
  name: 'PlayButton',

  setup() {
    const NAME = '播放/暂停'

    const { playerCore, shortcuts } = usePlayerContext()

    const playTip = computed(() => {
      const tip = shortcuts.getShortcutsTip('togglePlay')
      return `${NAME}${tip}`
    })

    return () => (
      <Button
        variant="ghost"
        shape="circle"
        disabled={!playerCore.value?.canplay && playerCore.value?.manualStart !== 'ready'}
        title={playTip.value}
        onClick={() => playerCore.value?.togglePlay()}
      >
        <PlayIcon paused={playerCore.value?.paused ?? true} class="size-7" />
      </Button>
    )
  },
})
