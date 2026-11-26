import type { PropType } from 'vue'
import { defineComponent } from 'vue'

export type TaskStatusTone = 'primary' | 'success' | 'warning' | 'error' | 'neutral'

const BASE_CLASS = 'inline-flex min-h-5 shrink-0 items-center gap-1.5 text-xs leading-4 font-medium whitespace-nowrap'
const INTERACTIVE_CLASS = 'cursor-pointer rounded-sm underline decoration-current/40 underline-offset-3 transition-colors hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'

const TONE_CLASSES: Record<TaskStatusTone, { text: string, dot: string }> = {
  primary: {
    text: 'text-[color-mix(in_oklab,var(--color-primary)_72%,var(--color-base-content))]',
    dot: 'bg-primary',
  },
  success: {
    text: 'text-[color-mix(in_oklab,var(--color-success)_55%,var(--color-base-content))]',
    dot: 'bg-success',
  },
  warning: {
    text: 'text-[color-mix(in_oklab,var(--color-warning)_55%,var(--color-base-content))]',
    dot: 'bg-warning',
  },
  error: {
    text: 'ui-text-error',
    dot: 'bg-error',
  },
  neutral: {
    text: 'ui-text-muted',
    dot: 'bg-base-content/40',
  },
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
      const palette = TONE_CLASSES[props.tone]
      const dot = <span class={['size-1.5 shrink-0 rounded-full', palette.dot]} aria-hidden="true" />
      if (props.onClick) {
        return (
          <button
            type="button"
            data-task-status-tone={props.tone}
            class={[BASE_CLASS, INTERACTIVE_CLASS, palette.text]}
            onClick={props.onClick}
          >
            {dot}
            {slots.default?.()}
          </button>
        )
      }
      return (
        <span
          data-task-status-tone={props.tone}
          class={[BASE_CLASS, palette.text]}
        >
          {dot}
          {slots.default?.()}
        </span>
      )
    }
  },
})

export default TaskStatusBadge
