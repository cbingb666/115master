import { Button } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import { I, Icon } from '../../icons'

export default defineComponent({
  name: 'PipButton',

  props: { returnToMain: Boolean },

  setup(props) {
    const { pictureInPicture, shortcuts } = usePlayerContext()

    const label = computed(() => {
      if (props.returnToMain)
        return '返回主窗口'
      return pictureInPicture.isPip.value ? '退出画中画' : '画中画'
    })

    const pipTip = computed(() => {
      if (!props.returnToMain && !pictureInPicture.canToggle.value)
        return pictureInPicture.unavailableReason.value
      const tip = shortcuts.getShortcutsTip('togglePictureInPicture')
      return `${label.value}${tip}`
    })

    return () => (
      <Button
        variant="ghost"
        shape="circle"
        class="x-player-toolbar-button"
        aria-label={label.value}
        title={pipTip.value}
        disabled={!props.returnToMain && !pictureInPicture.canToggle.value}
        onClick={props.returnToMain ? pictureInPicture.close : pictureInPicture.toggle}
      >
        <Icon name={props.returnToMain || pictureInPicture.isPip.value ? I.PIP_EXIT : I.PIP} size="custom" class="x-player-toolbar-icon" />
      </Button>
    )
  },
})
