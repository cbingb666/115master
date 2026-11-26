import type { SlotsType } from 'vue'
import { Button } from '@115master/ui'
import { defineComponent, ref } from 'vue'
import { I, Icon } from '@/icons'

export interface Handle {
  focusClose: () => void
}

const MediaPanelHeader = defineComponent({
  name: 'MediaPanelHeader',
  props: {
    title: { type: String, required: true },
    closeLabel: { type: String, required: true },
    backLabel: { type: String, default: '返回' },
    canReturn: { type: Boolean, default: false },
  },
  emits: {
    back: () => true,
    close: () => true,
  },
  slots: Object as SlotsType<{
    'title-actions'?: () => unknown
    'actions'?: () => unknown
  }>,
  setup(props, { emit, expose, slots }) {
    const closeButton = ref<InstanceType<typeof Button>>()
    function focusClose() {
      closeButton.value?.$el.focus({ preventScroll: true })
    }
    expose({ focusClose })

    return () => (
      <header class="flex h-14 shrink-0 items-center gap-2 border-b border-[var(--ui-surface-border)] px-4">
        {props.canReturn && (
          <Button size="sm" shape="circle" variant="ghost" class="shrink-0 pointer-coarse:size-11" aria-label={props.backLabel} onClick={() => emit('back')}>
            <Icon name={I.LEFT} size="md" aria-hidden="true" />
          </Button>
        )}
        <div class="flex min-w-0 flex-1 items-center gap-2">
          <h2 class="min-w-0 truncate text-base font-semibold" title={props.title}>{props.title}</h2>
          {slots['title-actions']?.()}
        </div>
        {slots.actions?.()}
        <Button ref={closeButton} size="sm" shape="circle" variant="ghost" class="shrink-0 pointer-coarse:size-11" aria-label={props.closeLabel} onClick={() => emit('close')}>
          <Icon name={I.CLOSE} size="md" aria-hidden="true" />
        </Button>
      </header>
    )
  },
})

export default MediaPanelHeader
