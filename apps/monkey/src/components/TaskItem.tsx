import type { PropType } from 'vue'
import { Comment, defineComponent, Fragment, isVNode, Text } from 'vue'
import { listRowBackground } from '@/components/FileItem/appearance'
import { I, Icon } from '@/icons'

export type TaskItemStripe = 'odd' | 'even'
export type TaskItemProgressTone = 'primary' | 'neutral'

export const TASK_ITEM_TITLE_CLASS = 'app-file-name-wrap line-clamp-2 min-w-0 flex-1 text-sm leading-5 font-medium text-base-content'
export const TASK_ITEM_ACTION_BUTTON_CLASS = 'ui-text-muted hover:text-base-content size-7!'

function hasRenderableContent(node: unknown): boolean {
  if (node === null || node === undefined || typeof node === 'boolean')
    return false
  if (typeof node === 'string')
    return node.length > 0
  if (typeof node === 'number')
    return true
  if (Array.isArray(node))
    return node.some(hasRenderableContent)
  if (isVNode(node)) {
    if (node.type === Comment)
      return false
    if (node.type === Text)
      return typeof node.children === 'string' ? node.children.length > 0 : Boolean(node.children)
    if (node.type === Fragment)
      return hasRenderableContent(node.children)
    return true
  }
  return Boolean(node)
}

export const TaskItem = defineComponent({
  name: 'TaskItem',
  props: {
    stripe: {
      type: String as PropType<TaskItemStripe>,
      required: true,
    },
    ariaLabel: {
      type: String,
      default: undefined,
    },
    progressText: {
      type: String,
      default: undefined,
    },
    speedText: {
      type: String,
      default: undefined,
    },
    speedTone: {
      type: String as PropType<TaskItemProgressTone>,
      default: 'primary',
    },
    detailText: {
      type: String,
      default: undefined,
    },
    sizeText: {
      type: String,
      default: undefined,
    },
  },
  setup(props, { slots }) {
    return () => {
      const actionsContent = slots.actions?.()
      const destinationContent = slots.destination?.()
      const progressContent = slots.progress?.()
      const statusContent = slots.status?.()
      const timeContent = slots.time?.()

      const hasActions = hasRenderableContent(actionsContent)
      const hasDestination = hasRenderableContent(destinationContent)
      const hasProgress = hasRenderableContent(progressContent)
      const hasStatus = hasRenderableContent(statusContent)
      const hasTime = hasRenderableContent(timeContent)
      const hasProgressText = Boolean(props.progressText)
      const hasSpeed = Boolean(props.speedText)
      const hasDetail = Boolean(props.detailText)
      const hasSize = Boolean(props.sizeText)

      const timeInLocationRow = hasTime && hasSpeed
      const timeInStateRow = hasTime && !hasSpeed
      const hasLocationRow = hasDestination || timeInLocationRow
      const hasStateAfterStatus = hasProgressText || hasSpeed || hasDetail || timeInStateRow
      const hasStateRow = hasStatus || hasStateAfterStatus || hasSize

      return (
        <article
          class={[listRowBackground, 'mx-[calc(var(--task-panel-gutter,0px)*-1)] px-[var(--task-panel-gutter,0px)] py-3.5 transition-colors']}
          data-view-type="list"
          data-stripe={props.stripe}
          aria-label={props.ariaLabel}
        >
          <div class="flex items-start justify-between gap-2.5">
            {slots.title?.()}
            {hasActions && (
              <div class="-mt-0.5 -mr-1.5 flex shrink-0 items-center gap-0.5">
                {actionsContent}
              </div>
            )}
          </div>
          {hasLocationRow && (
            <div class="mt-1 flex min-w-0 items-center gap-x-2.5 text-xs" data-task-item-destination="">
              {hasDestination && (
                <div class="flex min-w-0 flex-1 items-center">
                  {destinationContent}
                </div>
              )}
              {timeInLocationRow && (
                <span class="text-base-content/55 ml-auto shrink-0 whitespace-nowrap">
                  {timeContent}
                </span>
              )}
            </div>
          )}
          {hasProgress && progressContent}
          {hasStateRow && (
            <div
              class={[
                'flex min-h-5 items-center gap-x-2 text-xs tabular-nums',
                hasProgress ? 'mt-1.5' : 'mt-2.5',
              ]}
              data-task-item-state=""
            >
              {hasStatus && statusContent}
              {hasProgressText && (
                <span class="app-font-file-size text-base-content/80 shrink-0 font-medium whitespace-nowrap">
                  {props.progressText}
                </span>
              )}
              {hasSpeed && (
                <span
                  class={[
                    'app-font-file-size shrink-0 whitespace-nowrap',
                    props.speedTone === 'primary'
                      ? 'font-medium text-[color-mix(in_oklab,var(--color-primary)_72%,var(--color-base-content))]'
                      : 'ui-text-muted',
                  ]}
                >
                  {props.speedText}
                </span>
              )}
              {hasDetail && (
                <span class="ui-text-muted min-w-0 truncate">
                  {props.detailText}
                </span>
              )}
              {timeInStateRow && (
                <span class="text-base-content/55 shrink-0 whitespace-nowrap">
                  {timeContent}
                </span>
              )}
              {hasSize && (
                <span class="app-font-file-size ui-text-muted ml-auto shrink-0 whitespace-nowrap">
                  {props.sizeText}
                </span>
              )}
            </div>
          )}
          {slots.default?.()}
        </article>
      )
    }
  },
})

export const TaskItemProgress = defineComponent({
  name: 'TaskItemProgress',
  props: {
    value: {
      type: Number as PropType<number | null>,
      default: undefined,
    },
    max: {
      type: Number,
      default: 100,
    },
    ariaLabel: {
      type: String,
      default: undefined,
    },
    tone: {
      type: String as PropType<TaskItemProgressTone>,
      default: 'primary',
    },
    compact: {
      type: Boolean,
      default: false,
    },
  },
  setup(props) {
    return () => props.value !== null && props.value !== undefined
      ? (
          <div class={props.compact ? 'mt-2' : 'mt-2.5'}>
            <progress
              class={['progress block h-1 w-full', props.tone === 'neutral' ? 'text-base-content/35' : 'progress-primary']}
              aria-label={props.ariaLabel}
              value={props.value}
              max={props.max}
            />
          </div>
        )
      : null
  },
})

export const TaskItemDestination = defineComponent({
  name: 'TaskItemDestination',
  props: {
    title: {
      type: String,
      default: undefined,
    },
    ariaLabel: {
      type: String,
      default: undefined,
    },
    onClick: {
      type: Function as PropType<(event: MouseEvent) => void>,
      required: true,
    },
  },
  setup(props, { slots }) {
    return () => (
      <button
        type="button"
        class="text-base-content/55 hover:text-primary focus-visible:outline-primary inline-flex max-w-full min-w-0 cursor-pointer items-center gap-1.5 rounded text-left transition-colors"
        title={props.title}
        aria-label={props.ariaLabel}
        onClick={props.onClick}
      >
        <Icon name={I.OPEN_FOLDER} size="xs" class="shrink-0 opacity-75" aria-hidden="true" />
        {slots.default?.()}
      </button>
    )
  },
})
