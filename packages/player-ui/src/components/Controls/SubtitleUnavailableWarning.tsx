import { Button, Popup } from '@115master/ui'
import { defineComponent, shallowRef } from 'vue'
import { I, Icon } from '../../icons'

export default defineComponent({
  name: 'SubtitleUnavailableWarning',

  props: {
    label: { type: String, required: true },
    message: { type: String, required: true },
  },

  setup(props) {
    const anchor = shallowRef<HTMLElement>()
    const open = shallowRef(false)

    return () => (
      <>
        <Button
          ref={anchor}
          size="xs"
          shape="square"
          variant="ghost"
          class="text-warning shrink-0"
          aria-label={`查看 ${props.label} 不可用原因`}
          aria-expanded={open.value}
          aria-haspopup="dialog"
          onClick={() => open.value = !open.value}
        >
          <Icon
            name={I.TOAST_WARNING}
            size="xs"
            aria-hidden="true"
          />
        </Button>
        <Popup
          open={open.value}
          onUpdate:open={value => open.value = value}
          anchor={anchor.value}
          placement="bottom-start"
          class="rounded-xl"
          aria-label={`${props.label} 不可用原因`}
        >
          <p class="text-base-content max-w-64 px-4 py-3 text-sm leading-5 [overflow-wrap:anywhere]">{props.message}</p>
        </Popup>
      </>
    )
  },
})
