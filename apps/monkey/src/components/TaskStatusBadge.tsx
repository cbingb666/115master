import type { PropType } from 'vue'
import { defineComponent } from 'vue'

export type TaskStatusTone = 'primary' | 'success' | 'warning' | 'error' | 'neutral'

const BASE_CLASS = 'inline-flex min-h-6 shrink-0 items-center rounded-md px-1.5 text-xs font-medium whitespace-nowrap'
const INTERACTIVE_CLASS = 'cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'

const TONE_CLASSES: Record<TaskStatusTone, { base: string, interactive: string }> = {
  primary: {
    base: 'bg-primary/10 text-[color-mix(in_oklab,var(--color-primary)_70%,var(--color-base-content))]',
    interactive: 'hover:bg-primary/15 active:bg-primary/20',
  },
  success: {
    base: 'bg-success/10 text-[color-mix(in_oklab,var(--color-success)_55%,var(--color-base-content))]',
    interactive: 'hover:bg-success/15 active:bg-success/20',
  },
  warning: {
    base: 'bg-warning/10 text-[color-mix(in_oklab,var(--color-warning)_55%,var(--color-base-content))]',
    interactive: 'hover:bg-warning/15 active:bg-warning/20',
  },
  error: {
    base: 'bg-error/10 ui-text-error',
    interactive: 'hover:bg-error/15 active:bg-error/20',
  },
  neutral: {
    base: 'bg-base-content/[0.06] ui-text-muted',
    interactive: 'hover:bg-base-content/10 active:bg-base-content/15',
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
      if (props.onClick) {
        return (
          <button
            type="button"
            data-task-status-tone={props.tone}
            class={[BASE_CLASS, INTERACTIVE_CLASS, palette.base, palette.interactive]}
            onClick={props.onClick}
          >
            {slots.default?.()}
          </button>
        )
      }
      return (
        <span
          data-task-status-tone={props.tone}
          class={[BASE_CLASS, palette.base]}
        >
          {slots.default?.()}
        </span>
      )
    }
  },
})

export default TaskStatusBadge
