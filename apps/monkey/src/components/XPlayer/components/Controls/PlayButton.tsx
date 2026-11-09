import { Button } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { controlStyles } from '@/components/XPlayer/styles/common'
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
        disabled={!playerCore.value?.canplay}
        title={playTip.value}
        onClick={() => playerCore.value?.togglePlay()}
      >
        <PlayIcon paused={playerCore.value?.paused ?? true} class={controlStyles.btn.icon} />
      </Button>
    )
  },
})
