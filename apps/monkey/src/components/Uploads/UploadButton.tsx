import type { PropType } from 'vue'
import type { UploadTask } from '@/uploads/queue'
import { Button, Pill, Tooltip } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import { I, Icon } from '@/icons'
import { summarize } from '@/uploads/presentation'

export default defineComponent({
  name: 'UploadButton',
  props: {
    tasks: { type: Array as PropType<readonly UploadTask[]>, required: true },
    player: Boolean,
    scanning: Object as PropType<{ files: number, folders: number } | null>,
  },
  emits: {
    open: () => true,
  },
  setup(props, { emit }) {
    const count = computed(() => summarize(props.tasks).pending)

    return () => {
      const button = (
        <Tooltip content="上传任务" placement={props.player ? 'top' : 'left'}>
          <Button variant="ghost" size={props.player ? 'sm' : 'lg'} shape="circle" class={['relative', props.player && 'x-player-toolbar-button']} aria-label="打开上传任务" onClick={() => emit('open')}>
            <Icon name={I.FILE_UPLOAD} size={props.player ? 'custom' : undefined} class={props.player ? 'x-player-toolbar-icon' : 'text-xl'} aria-hidden="true" />
            {(count.value > 0 || !!props.scanning) && (
              <span
                aria-hidden="true"
                data-task-badge=""
                class={[
                  'badge pointer-events-none absolute -top-1 border-0 px-1 tabular-nums',
                  props.player ? 'x-player-toolbar-badge badge-xs -right-0.5 min-w-4' : 'badge-primary badge-sm -right-1 min-w-5',
                ]}
              >
                {props.scanning && !count.value ? '…' : count.value > 99 ? '99+' : count.value}
              </span>
            )}
          </Button>
        </Tooltip>
      )

      return props.player
        ? button
        : <Pill as="div" variant="floating" size="lg" class="inline-flex p-0"><>{button}</></Pill>
    }
  },
})
