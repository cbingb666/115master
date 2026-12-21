import type { PlayerContext } from '../../hooks/usePlayerProvide'
import { Button } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import PlayIcon from '../PlayIcon'

export function togglePlayback({ playerCore, logger }: PlayerContext) {
  void playerCore.value?.togglePlay().catch(error => logger.error('切换播放失败', error))
}

export default defineComponent({
  name: 'PlayButton',

  setup() {
    const ctx = usePlayerContext()
    const { playerCore, shortcuts } = ctx
    const paused = computed(() => playerCore.value?.paused ?? true)

    const action = computed(() => paused.value ? '播放' : '暂停')
    const playTip = computed(() => {
      const tip = shortcuts.getShortcutsTip('togglePlay')
      return `${action.value}${tip}`
    })

    return () => (
      <Button
        variant="ghost"
        shape="circle"
        class="x-player-toolbar-button"
        disabled={!playerCore.value?.canplay && playerCore.value?.manualStart !== 'ready'}
        aria-label={action.value}
        title={playTip.value}
        onClick={() => togglePlayback(ctx)}
      >
        <PlayIcon paused={paused.value} class="x-player-toolbar-icon" />
      </Button>
    )
  },
})
