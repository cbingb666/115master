import { Button, Pill, Tooltip } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import { I, Icon } from '@/icons'

export default defineComponent({
  name: 'OfflineTaskButton',
  props: {
    activeCount: { type: Number, default: 0 },
    player: Boolean,
  },
  emits: { open: () => true },
  setup(props, { emit }) {
    const count = computed(() => Number.isFinite(props.activeCount) ? Math.max(0, Math.floor(props.activeCount)) : 0)

    return () => {
      const button = (
        <Tooltip content="离线任务" placement={props.player ? 'top' : 'left'}>
          <Button variant="ghost" size={props.player ? 'sm' : 'lg'} shape="circle" class={['relative', props.player && 'x-player-toolbar-button']} aria-label="打开离线任务" data-offline-task-button="" onClick={() => emit('open')}>
            <Icon name={I.LINK} size={props.player ? 'custom' : undefined} class={props.player ? 'x-player-toolbar-icon' : 'text-xl'} aria-hidden="true" />
            {count.value > 0 && (
              <span
                aria-hidden="true"
                data-task-badge=""
                class={[
                  'badge pointer-events-none absolute -top-1 border-0 px-1 tabular-nums',
                  props.player ? 'x-player-toolbar-badge badge-xs -right-0.5 min-w-4' : 'badge-primary badge-sm -right-1 min-w-5',
                ]}
              >
                {count.value > 99 ? '99+' : count.value}
              </span>
            )}
          </Button>
        </Tooltip>
      )
      return props.player
        ? button
        : <Pill as="div" variant="floating" size="lg" class="inline-flex p-0" data-offline-task-shell=""><>{button}</></Pill>
    }
  },
})
