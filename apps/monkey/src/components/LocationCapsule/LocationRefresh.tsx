import { Button, Tooltip } from '@115master/ui'
import { defineComponent } from 'vue'
import { I, Icon } from '@/icons'

export default defineComponent({
  name: 'LocationRefresh',
  props: {
    label: { type: String, default: '刷新' },
    disabled: Boolean,
  },
  emits: ['refresh'],
  setup(props, { emit }) {
    return () => (
      <Tooltip content={props.label}>
        <Button
          aria-label={props.label}
          variant="ghost"
          size="sm"
          shape="circle"
          class="enabled:ui-text-muted enabled:hover:text-base-content enabled:focus-visible:text-base-content"
          disabled={props.disabled}
          onClick={() => emit('refresh')}
        >
          <Icon size="sm" name={I.RESTART} aria-hidden="true" />
        </Button>
      </Tooltip>
    )
  },
})
