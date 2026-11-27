import type { ButtonColor } from '@115master/ui'
import type { PropType } from 'vue'
import type {
  BackgroundTaskAction,
  BackgroundTaskItem,
  BackgroundTaskKind,
  BackgroundTaskProgress,
} from '@/backgroundTasks'
import type { IconValue } from '@/icons'
import { Button } from '@115master/ui'
import { computed, defineComponent, ref } from 'vue'
import { I, Icon } from '@/icons'

const KIND_ICONS: Record<BackgroundTaskKind, IconValue> = {
  move: I.MOVE,
  improve: I.FILE_IMPROVE,
  delete: I.DELETE,
  tag: I.TAG,
  extract: I.FILE_ARCHIVE,
  custom: I.INVERT,
}

function actionColor(tone?: BackgroundTaskAction['tone']): ButtonColor {
  if (tone === 'primary')
    return 'primary'
  if (tone === 'danger')
    return 'error'
  return 'default'
}

export default defineComponent({
  name: 'BackgroundTaskRow',

  props: {
    task: {
      type: Object as PropType<BackgroundTaskItem>,
      required: true,
    },
    now: {
      type: Number,
      required: true,
    },
  },

  emits: {
    dismiss: (_id: string) => true,
  },

  setup(props, { emit }) {
    const retrying = ref(false)
    const acting = ref(false)

    const elapsedSeconds = computed(() =>
      Math.max(0, Math.floor((props.now - props.task.startedAt) / 1000)),
    )

    async function handleRetry(retry: () => void | Promise<void>) {
      if (retrying.value)
        return
      retrying.value = true
      try {
        await retry()
      }
      finally {
        retrying.value = false
      }
    }

    async function handleAction(action: BackgroundTaskAction) {
      if (acting.value)
        return
      acting.value = true
      try {
        await action.onClick()
      }
      finally {
        acting.value = false
      }
    }

    function renderRunningProgress(progress: BackgroundTaskProgress, stage?: string) {
      if (progress.type === 'percent') {
        const pct = Math.round(progress.percent)
        return (
          <div class="mt-2 space-y-1">
            <div class="flex items-center justify-between gap-2 text-xs">
              <span class="ui-text-muted truncate">{stage || '正在处理'}</span>
              <span class="ui-text-muted shrink-0 font-medium tabular-nums" data-task-metric="">{`${pct}%`}</span>
            </div>
            <div class="bg-base-300 h-1.5 w-full overflow-hidden rounded-full">
              <div
                class="bg-primary h-full rounded-full transition-[width] duration-200 ease-(--ui-ease-settle) motion-reduce:transition-none"
                style={{ width: `${pct}%` }}
                data-task-progress-bar=""
              />
            </div>
          </div>
        )
      }

      if (progress.type === 'count') {
        const pct = progress.total > 0 ? Math.min(100, Math.round((progress.completed / progress.total) * 100)) : 0
        return (
          <div class="mt-2 space-y-1">
            <div class="flex items-center justify-between gap-2 text-xs">
              <span class="ui-text-muted truncate">{stage || '处理进度'}</span>
              <span class="ui-text-muted shrink-0 font-medium tabular-nums" data-task-metric="">
                {`${progress.completed}/${progress.total}`}
              </span>
            </div>
            <div class="bg-base-300 h-1.5 w-full overflow-hidden rounded-full">
              <div
                class="bg-primary h-full rounded-full transition-[width] duration-200 ease-(--ui-ease-settle) motion-reduce:transition-none"
                style={{ width: `${pct}%` }}
                data-task-progress-bar=""
              />
            </div>
          </div>
        )
      }

      if (progress.type === 'steps') {
        const totalSteps = Math.max(1, progress.steps.length)
        const currentLabel = stage || progress.steps[progress.current] || '正在处理'
        return (
          <div class="mt-2 space-y-1.5">
            <div class="flex items-center justify-between gap-2 text-xs">
              <span class="ui-text-muted truncate">{currentLabel}</span>
              <span class="ui-text-muted shrink-0 font-medium tabular-nums" data-task-metric="">
                {`${Math.min(totalSteps, progress.current + 1)}/${totalSteps}`}
              </span>
            </div>
            <div
              class="grid gap-1"
              style={{ gridTemplateColumns: `repeat(${totalSteps}, minmax(0, 1fr))` }}
              data-task-steps=""
            >
              {progress.steps.map((step, index) => {
                if (index < progress.current) {
                  return (
                    <div
                      key={`${step}-${index}`}
                      class="bg-success h-1.5 overflow-hidden rounded-full"
                      data-task-step="done"
                    />
                  )
                }
                if (index === progress.current) {
                  return (
                    <div
                      key={`${step}-${index}`}
                      class="bg-base-300 h-1.5 overflow-hidden rounded-full"
                      data-task-step="current"
                    >
                      {progress.stepPercent !== undefined
                        ? (
                            <div
                              class="bg-primary h-full rounded-full transition-[width] duration-200 ease-(--ui-ease-settle) motion-reduce:transition-none"
                              style={{ width: `${Math.round(progress.stepPercent)}%` }}
                            />
                          )
                        : (
                            <div class="bg-primary app-bg-task-indeterminate h-full w-2/5 rounded-full" />
                          )}
                    </div>
                  )
                }
                return (
                  <div
                    key={`${step}-${index}`}
                    class="bg-base-300 h-1.5 overflow-hidden rounded-full"
                    data-task-step="pending"
                  />
                )
              })}
            </div>
          </div>
        )
      }

      return (
        <div class="mt-2 space-y-1">
          <div class="flex items-center justify-between gap-2 text-xs">
            <span class="ui-text-muted truncate">{stage || '正在处理'}</span>
            <span class="ui-text-muted shrink-0 tabular-nums" data-task-metric="">
              {`已耗时 ${elapsedSeconds.value}s`}
            </span>
          </div>
          <div class="bg-base-300 h-1.5 w-full overflow-hidden rounded-full">
            <div
              class="bg-primary app-bg-task-indeterminate h-full w-2/5 rounded-full"
              data-task-progress-bar="indeterminate"
            />
          </div>
        </div>
      )
    }

    return () => {
      const { task } = props
      const { state } = task
      const isRunning = state.status === 'running'
      const iconToneClass = state.status === 'running'
        ? 'bg-primary/12 text-primary'
        : state.status === 'succeeded'
          ? 'bg-success/15 text-success'
          : state.status === 'partial'
            ? 'bg-warning/15 text-warning'
            : state.status === 'failed'
              ? 'bg-error/15 text-error'
              : 'bg-base-300 text-base-content/70'

      const statusIcon = state.status === 'succeeded'
        ? I.CHECK
        : state.status === 'partial'
          ? I.TOAST_WARNING
          : state.status === 'failed'
            ? I.STATUS_ERROR
            : KIND_ICONS[task.kind]

      const action = state.status === 'succeeded' || state.status === 'partial' || state.status === 'failed'
        ? state.action
        : undefined
      const retry = state.status === 'failed' ? state.retry : undefined
      const cancel = state.status === 'running' ? state.cancel : undefined

      return (
        <div
          class="border-base-content/6 rounded-field border bg-(--ui-surface-subtle-bg) px-3 py-2.5"
          data-background-task-row={task.id}
          data-task-status={state.status}
        >
          <div class="flex items-start gap-2.5">
            <div class={['mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full', iconToneClass]}>
              <Icon name={statusIcon} size="sm" aria-hidden="true" />
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex items-start justify-between gap-2">
                <p class="text-base-content app-file-name-wrap line-clamp-2 text-sm leading-snug font-medium">
                  {task.title}
                </p>
                {!isRunning && (
                  <Button
                    variant="ghost"
                    size="xs"
                    shape="circle"
                    class="-mt-1 -mr-1 shrink-0"
                    aria-label="关闭任务"
                    onClick={() => emit('dismiss', task.id)}
                  >
                    <Icon name={I.CLOSE} size="xs" aria-hidden="true" />
                  </Button>
                )}
              </div>

              {state.status === 'running' && renderRunningProgress(state.progress, state.stage)}

              {state.status === 'succeeded' && (
                <p class="text-success mt-1 text-xs leading-relaxed" data-task-message="">
                  {state.summary}
                </p>
              )}

              {state.status === 'partial' && (
                <div class="mt-1 space-y-0.5">
                  <p class="text-warning text-xs leading-relaxed" data-task-message="">
                    {state.summary}
                  </p>
                  {state.detail && (
                    <p class="ui-text-muted text-xs leading-relaxed">
                      {state.detail}
                    </p>
                  )}
                </div>
              )}

              {state.status === 'failed' && (
                <p class="ui-text-error mt-1 text-xs leading-relaxed" data-task-message="">
                  {state.message}
                </p>
              )}

              {state.status === 'cancelled' && (
                <p class="ui-text-muted mt-1 text-xs leading-relaxed" data-task-message="">
                  {state.summary || '已取消'}
                </p>
              )}

              {(cancel || retry || action) && (
                <div class="mt-2 flex flex-wrap items-center gap-1.5">
                  {cancel && (
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => cancel()}
                    >
                      取消
                    </Button>
                  )}
                  {retry && (
                    <Button
                      variant="soft"
                      color="primary"
                      size="xs"
                      loading={retrying.value}
                      onClick={() => void handleRetry(retry)}
                    >
                      重试
                    </Button>
                  )}
                  {action && (
                    <Button
                      variant="soft"
                      color={actionColor(action.tone)}
                      size="xs"
                      loading={acting.value}
                      onClick={() => void handleAction(action)}
                    >
                      {action.label}
                    </Button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )
    }
  },
})
