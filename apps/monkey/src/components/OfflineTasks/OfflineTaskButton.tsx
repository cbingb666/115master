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
    const summary = computed(() => count.value > 0 ? `离线任务 · 进行中 ${count.value}` : '离线任务')

    return () => {
      const button = (
        <Tooltip content={summary.value} placement={props.player ? 'top' : 'left'}>
          <Button variant="ghost" size={props.player ? 'sm' : 'lg'} shape="circle" class="relative" aria-label="打开离线任务" data-offline-task-button="" onClick={() => emit('open')}>
            <Icon name={I.LINK} class={props.player ? 'size-5' : 'text-xl'} aria-hidden="true" />
            {count.value > 0 && (
              <span
                aria-hidden="true"
                data-task-badge=""
                class={[
                  'badge pointer-events-none absolute -top-1 border-0 px-1 tabular-nums',
                  props.player ? 'badge-xs -right-0.5 min-w-4' : 'badge-sm -right-1 min-w-5',
                  props.player ? 'bg-base-content/15 text-base-content' : 'badge-primary',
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
