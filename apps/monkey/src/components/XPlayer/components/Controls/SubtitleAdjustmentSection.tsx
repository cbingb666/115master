import type { SlotsType, VNodeChild } from 'vue'
import { Button } from '@115master/ui'
import { defineComponent } from 'vue'
import { preferenceStyles } from '@/components/Preferences/preferenceStyles'
import { I, Icon } from '@/icons'

export default defineComponent({
  name: 'SubtitleAdjustmentSection',

  props: {
    title: { type: String, required: true },
    resetLabel: { type: String, required: true },
    resetDisabled: { type: Boolean, required: true },
  },

  emits: {
    reset: () => true,
  },

  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,

  setup(props, { emit, slots }) {
    return () => (
      <section>
        <div class="mb-2 flex items-center justify-between gap-2 px-3">
          <h3 class="ui-text-muted text-xs font-medium">{props.title}</h3>
          <Button
            size="sm"
            shape="square"
            variant="ghost"
            class="shrink-0 rounded-lg"
            aria-label={props.resetLabel}
            title={props.resetLabel}
            disabled={props.resetDisabled}
            onClick={() => emit('reset')}
          >
            <Icon
              name={I.RESET}
              size="sm"
              aria-hidden="true"
            />
          </Button>
        </div>
        <div class={preferenceStyles.group}>{slots.default?.()}</div>
      </section>
    )
  },
})
