import { Button } from '@115master/ui'
import { defineComponent } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import { I, Icon } from '../../icons'

export default defineComponent({
  name: 'PipPlaceholder',
  setup() {
    const { pictureInPicture } = usePlayerContext()

    return () => (
      <div data-theme="dark" class="ui-z-cover absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/90 text-white">
        <Icon name={I.PIP} class="size-9" />
        <p>正在画中画中播放</p>
        <Button variant="solid" onClick={pictureInPicture.close}>返回主窗口</Button>
      </div>
    )
  },
})
