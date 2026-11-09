import type { PropType } from 'vue'
import type { UploadTask } from '@/uploads/queue'
import { Button, Pill, Tooltip } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import PlayerControlSurface from '@/components/XPlayer/components/Controls/PlayerControlSurface'
import { controlStyles } from '@/components/XPlayer/styles/common'
import { I, Icon } from '@/icons'
import { current, finished, summarize } from '@/uploads/presentation'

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
    const totals = computed(() => summarize(props.tasks))
    const count = computed(() => props.tasks.filter(task => !finished(task)).length)
    const summary = computed(() => {
      if (props.scanning)
        return `正在读取 · ${props.scanning.files} 个文件 · ${props.scanning.folders} 个文件夹`
      if (!props.tasks.length)
        return '上传文件与管理任务'
      return [
        totals.value.pending && `进行中 ${totals.value.pending} · ${summarize(current(props.tasks)).percent}%`,
        props.tasks.some(task => task.status === 'paused') && `已暂停 ${props.tasks.filter(task => task.status === 'paused').length}`,
        totals.value.issues && `待处理 ${totals.value.issues}`,
        `已完成 ${totals.value.completed}`,
      ].filter(Boolean).join(' · ')
    })

    return () => {
      const button = (
        <Tooltip content={summary.value} placement={props.player ? 'bottom' : 'left'}>
          <Button variant="ghost" size={props.player ? 'md' : 'lg'} shape="circle" class="relative" aria-label="打开上传任务" onClick={() => emit('open')}>
            <Icon name={I.FILE_UPLOAD} class={props.player ? controlStyles.btn.icon : 'text-xl'} aria-hidden="true" />
            {(count.value > 0 || !!props.scanning) && (
              <span
                aria-hidden="true"
                class={[
                  'badge badge-sm absolute -top-1 -right-1 min-w-5 border-0 px-1',
                  totals.value.issues ? 'badge-warning' : props.player ? 'bg-base-content/15 text-base-content' : 'badge-primary',
                ]}
              >
                {props.scanning && !count.value ? '…' : count.value > 99 ? '99+' : count.value}
              </span>
            )}
          </Button>
        </Tooltip>
      )

      return props.player
        ? <PlayerControlSurface class="inline-flex">{() => button}</PlayerControlSurface>
        : <Pill as="div" variant="floating" size="lg" class="inline-flex p-0"><>{button}</></Pill>
    }
  },
})
