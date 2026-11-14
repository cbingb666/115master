import { Button, Pill, Tooltip } from '@115master/ui'
import { defineComponent } from 'vue'
import PlayerControlSurface from '@/components/XPlayer/components/Controls/PlayerControlSurface'
import { controlStyles } from '@/components/XPlayer/styles/common'
import { I, Icon } from '@/icons'

export default defineComponent({
  name: 'OfflineTaskButton',
  props: { player: Boolean },
  emits: { open: () => true },
  setup(props, { emit }) {
    return () => {
      const button = (
        <Tooltip content="离线下载任务" placement={props.player ? 'bottom' : 'left'}>
          <Button variant="ghost" size={props.player ? 'md' : 'lg'} shape="circle" aria-label="打开离线下载任务" onClick={() => emit('open')}>
            <Icon name={I.DOWNLOAD} class={props.player ? controlStyles.btn.icon : 'text-xl'} aria-hidden="true" />
          </Button>
        </Tooltip>
      )
      return props.player
        ? <PlayerControlSurface class="inline-flex">{() => button}</PlayerControlSurface>
        : <Pill as="div" variant="floating" size="lg" class="inline-flex p-0"><>{button}</></Pill>
    }
  },
})
