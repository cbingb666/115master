import { Button } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import { PlayerCoreType } from '@/components/XPlayer/hooks/playerCore/types'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { controlStyles } from '@/components/XPlayer/styles/common'
import { I, Icon } from '@/icons'

export default defineComponent({
  name: 'PipButton',

  setup() {
    const styles = controlStyles

    const { pictureInPicture, playerCore, shortcuts } = usePlayerContext()

    const NAME = '画中画'

    const pipTip = computed(() => {
      const tip = shortcuts.getShortcutsTip('togglePictureInPicture')
      return `${NAME}${tip}`
    })

    return () => (
      <Button
        variant="ghost"
        shape="circle"
        title={pipTip.value}
        disabled={playerCore.value?.type === PlayerCoreType.AvPlayer}
        onClick={pictureInPicture.toggle}
      >
        {pictureInPicture.isPip.value
          ? (
              <Icon name={I.PIP_EXIT} class={styles.btn.icon} />
            )
          : (
              <Icon name={I.PIP} class={styles.btn.icon} />
            )}
      </Button>
    )
  },
})
