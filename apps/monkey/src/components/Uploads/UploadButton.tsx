import type { PropType } from 'vue'
import type { UploadTask } from '@/uploads/queue'
import { Button, Pill, Tooltip } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import { I, Icon } from '@/icons'
import { formatUploadBadgeCount, summarize } from '@/uploads/presentation'

export default defineComponent({
  name: 'UploadButton',
  props: {
    tasks: { type: Array as PropType<readonly UploadTask[]>, required: true },
    player: Boolean,
    badgeOnly: Boolean,
    scanning: Object as PropType<{ files: number, folders: number } | null>,
  },
  emits: {
    open: () => true,
  },
  setup(props, { emit }) {
    const summary = computed(() => summarize(props.tasks))
    const count = computed(() => summary.value.pending)
    const failed = computed(() => summary.value.failed)
    const hasProgress = computed(() => count.value > 0 || !!props.scanning)
    const hasFailure = computed(() => failed.value > 0)
    const statusSuffix = computed(() => {
      if (!hasFailure.value)
        return ''
      if (count.value > 0)
        return `（${count.value} 项进行中，${failed.value} 项失败）`
      return `（${failed.value} 项失败）`
    })

    return () => {
      const showFailurePill = !props.player && !props.badgeOnly && hasFailure.value
      const showFailureBadge = (props.badgeOnly || (props.player && !hasProgress.value)) && hasFailure.value
      const button = (
        <Tooltip content={`上传任务${statusSuffix.value}`} placement={props.player ? 'top' : 'left'}>
          <Button
            variant="ghost"
            size={props.player ? 'sm' : 'lg'}
            shape={showFailurePill ? undefined : 'circle'}
            class={[
              'relative',
              props.player && 'x-player-toolbar-button',
              showFailurePill && 'gap-2 rounded-full px-3.5',
            ]}
            aria-label={`打开上传任务${statusSuffix.value}`}
            onClick={() => emit('open')}
          >
            <Icon
              name={I.FILE_UPLOAD}
              size={props.player ? 'custom' : undefined}
              class={[props.player ? 'x-player-toolbar-icon' : 'text-xl', hasFailure.value && !props.player && 'ui-text-error']}
              aria-hidden="true"
            />
            {showFailurePill && (
              <span
                aria-hidden="true"
                data-task-failure-label=""
                data-task-badge={!hasProgress.value ? '' : undefined}
                data-task-badge-tone="error"
                class="badge badge-error badge-sm pointer-events-none border-0 px-1.5 font-medium whitespace-nowrap tabular-nums"
              >
                {`上传失败 ${formatUploadBadgeCount(failed.value)}`}
              </span>
            )}
            {hasProgress.value && !showFailureBadge && (
              <span
                aria-hidden="true"
                data-task-badge=""
                class={[
                  'badge pointer-events-none absolute -top-1 border-0 px-1 tabular-nums',
                  props.player ? 'x-player-toolbar-badge badge-xs -right-0.5 min-w-4' : 'badge-primary badge-sm -right-1 min-w-5',
                ]}
              >
                {props.scanning && !count.value ? '…' : formatUploadBadgeCount(count.value)}
              </span>
            )}
            {showFailureBadge && (
              <span
                aria-hidden="true"
                data-task-badge=""
                data-task-badge-tone="error"
                class="badge badge-error badge-xs pointer-events-none absolute -top-1 -right-0.5 min-w-4 border-0 px-1 tabular-nums"
              >
                {`!${formatUploadBadgeCount(failed.value)}`}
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
