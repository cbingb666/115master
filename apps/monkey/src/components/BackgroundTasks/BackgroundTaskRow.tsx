import type { ButtonColor } from '@115master/ui'
import type { PropType } from 'vue'
import type { BackgroundTaskAction, BackgroundTaskItem } from '@/backgroundTasks'
import type { TaskItemStripe } from '@/components/TaskItem'
import type { TaskStatusTone } from '@/components/TaskStatusBadge'
import { Button } from '@115master/ui'
import { computed, defineComponent, ref } from 'vue'
import { TASK_ITEM_ACTION_BUTTON_CLASS, TASK_ITEM_TITLE_CLASS, TaskItem } from '@/components/TaskItem'
import TaskStatusBadge from '@/components/TaskStatusBadge'
import { I, Icon } from '@/icons'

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
    stripe: {
      type: String as PropType<TaskItemStripe>,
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

    const statusDisplay = computed((): { label: string, tone: TaskStatusTone } => {
      const { state } = props.task
      if (state.status === 'running')
        return { label: '进行中', tone: 'primary' }
      if (state.status === 'succeeded')
        return { label: '已完成', tone: 'success' }
      if (state.status === 'partial')
        return { label: '部分完成', tone: 'warning' }
      if (state.status === 'failed')
        return { label: '失败', tone: 'error' }
      return { label: '已取消', tone: 'neutral' }
    })

    const stateMeta = computed((): { progressText?: string, detailText?: string, sizeText?: string } => {
      const { state } = props.task
      if (state.status === 'running') {
        const { progress, stage } = state
        if (progress.type === 'percent') {
          return {
            progressText: `${Math.round(progress.percent)}%`,
            detailText: stage,
          }
        }
        if (progress.type === 'count') {
          const text = `${progress.completed}/${progress.total}`
          const normalizedStage = stage?.replace(/\s+/g, '')
          return {
            progressText: text,
            detailText: normalizedStage === text ? undefined : stage,
          }
        }
        if (progress.type === 'steps') {
          const total = Math.max(1, progress.steps.length)
          return {
            progressText: `${Math.min(total, progress.current + 1)}/${total}`,
            detailText: stage || progress.steps[progress.current],
          }
        }
        return {
          detailText: stage,
          sizeText: `已耗时 ${elapsedSeconds.value}s`,
        }
      }
      if (state.status === 'succeeded')
        return { detailText: state.summary }
      if (state.status === 'partial') {
        return {
          detailText: state.detail ? `${state.summary} · ${state.detail}` : state.summary,
        }
      }
      if (state.status === 'failed')
        return { detailText: state.message }
      return { detailText: state.summary }
    })

    return () => {
      const { task, stripe } = props
      const { state } = task
      const isRunning = state.status === 'running'
      const action = state.status === 'succeeded' || state.status === 'partial' || state.status === 'failed'
        ? state.action
        : undefined
      const retry = state.status === 'failed' ? state.retry : undefined
      const cancel = state.status === 'running' ? state.cancel : undefined

      const hasFooterActions = Boolean(cancel || retry || action)

      return (
        <TaskItem
          stripe={stripe}
          progressText={stateMeta.value.progressText}
          detailText={stateMeta.value.detailText}
          sizeText={stateMeta.value.sizeText}
          data-background-task-row={task.id}
          data-task-status={state.status}
        >
          {{
            title: () => (
              <p dir="auto" title={task.title} class={TASK_ITEM_TITLE_CLASS}>
                {task.title}
              </p>
            ),
            actions: () => !isRunning && (
              <Button
                variant="ghost"
                size="xs"
                shape="circle"
                class={TASK_ITEM_ACTION_BUTTON_CLASS}
                aria-label="关闭任务"
                onClick={() => emit('dismiss', task.id)}
              >
                <Icon name={I.CLOSE} size="xs" aria-hidden="true" />
              </Button>
            ),
            status: () => (
              <TaskStatusBadge tone={statusDisplay.value.tone}>
                {statusDisplay.value.label}
              </TaskStatusBadge>
            ),
            default: () => hasFooterActions && (
              <div class="mt-2 flex items-center justify-end gap-1.5">
                {cancel && (
                  <Button
                    variant="ghost"
                    size="xs"
                    class="sm:rounded-lg"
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
                    class="sm:rounded-lg"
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
                    class="sm:rounded-lg"
                    loading={acting.value}
                    onClick={() => void handleAction(action)}
                  >
                    {action.label}
                  </Button>
                )}
              </div>
            ),
          }}
        </TaskItem>
      )
    }
  },
})
