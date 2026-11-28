import type { PropType } from 'vue'
import { defineComponent } from 'vue'

export type TaskStatusTone = 'primary' | 'success' | 'warning' | 'error' | 'neutral'

const BASE_CLASS = 'inline-flex min-h-5 shrink-0 items-center text-xs leading-4 font-medium whitespace-nowrap'
const INTERACTIVE_CLASS = 'cursor-pointer rounded-sm underline decoration-current/40 underline-offset-3 transition-colors hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'

const TONE_CLASSES: Record<TaskStatusTone, string> = {
  primary: 'text-[color-mix(in_oklab,var(--color-primary)_72%,var(--color-base-content))]',
  success: 'text-[color-mix(in_oklab,var(--color-success)_55%,var(--color-base-content))]',
  warning: 'text-[color-mix(in_oklab,var(--color-warning)_55%,var(--color-base-content))]',
  error: 'ui-text-error',
  neutral: 'ui-text-muted',
}

const TaskStatusBadge = defineComponent({
  name: 'TaskStatusBadge',
  props: {
    tone: {
      type: String as PropType<TaskStatusTone>,
      default: 'neutral',
    },
    onClick: {
      type: Function as PropType<(event: MouseEvent) => void>,
      default: undefined,
    },
  },
  setup(props, { slots }) {
    return () => {
      const toneClass = TONE_CLASSES[props.tone]
      if (props.onClick) {
        return (
          <button
            type="button"
            data-task-status-tone={props.tone}
            class={[BASE_CLASS, INTERACTIVE_CLASS, toneClass]}
            onClick={props.onClick}
          >
            {slots.default?.()}
          </button>
        )
      }
      return (
        <span
          data-task-status-tone={props.tone}
          class={[BASE_CLASS, toneClass]}
        >
          {slots.default?.()}
        </span>
      )
    }
  },
})

export default TaskStatusBadge
