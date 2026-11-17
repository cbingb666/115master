import { Button, Pill, Tooltip } from '@115master/ui'
import { defineComponent } from 'vue'
import { I, Icon } from '@/icons'

export default defineComponent({
  name: 'OfflineTaskButton',
  props: { player: Boolean },
  emits: { open: () => true },
  setup(props, { emit }) {
    return () => {
      const button = (
        <Tooltip content="离线任务" placement={props.player ? 'top' : 'left'}>
          <Button variant="ghost" size={props.player ? 'sm' : 'lg'} shape="circle" aria-label="打开离线任务" onClick={() => emit('open')}>
            <Icon name={I.LINK} class={props.player ? 'size-5' : 'text-xl'} aria-hidden="true" />
          </Button>
        </Tooltip>
      )
      return props.player
        ? button
        : <Pill as="div" variant="floating" size="lg" class="inline-flex p-0"><>{button}</></Pill>
    }
  },
})
