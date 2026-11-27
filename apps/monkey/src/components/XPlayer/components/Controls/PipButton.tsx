import { Button } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { I, Icon } from '@/icons'

export default defineComponent({
  name: 'PipButton',

  setup() {
    const { pictureInPicture, shortcuts } = usePlayerContext()

    const pipTip = computed(() => {
      if (!pictureInPicture.canToggle.value)
        return pictureInPicture.unavailableReason.value
      const name = pictureInPicture.isPip.value ? '退出画中画' : '画中画'
      const tip = shortcuts.getShortcutsTip('togglePictureInPicture')
      return `${name}${tip}`
    })

    return () => (
      <Button
        variant="ghost"
        shape="circle"
        title={pipTip.value}
        disabled={!pictureInPicture.canToggle.value}
        onClick={pictureInPicture.toggle}
      >
        {pictureInPicture.isPip.value
          ? (
              <Icon name={I.PIP_EXIT} class="size-7" />
            )
          : (
              <Icon name={I.PIP} class="size-7" />
            )}
      </Button>
    )
  },
})
