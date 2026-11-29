import type { PropType } from 'vue'
import { Button, Popup } from '@115master/ui'
import { defineComponent, shallowRef } from 'vue'
import { I, Icon } from '../../icons'

export default defineComponent({
  name: 'SubtitleSourceWarning',

  props: {
    sources: { type: Array as PropType<string[]>, required: true },
  },

  setup(props) {
    const anchor = shallowRef<HTMLElement>()
    const open = shallowRef(false)

    return () => (
      <>
        <Button
          ref={anchor}
          size="sm"
          shape="square"
          variant="ghost"
          class="text-warning"
          aria-label="查看字幕来源提示"
          aria-expanded={open.value}
          aria-haspopup="dialog"
          onClick={() => open.value = !open.value}
        >
          <Icon
            name={I.TOAST_WARNING}
            size="sm"
            aria-hidden="true"
          />
        </Button>
        <Popup
          open={open.value}
          onUpdate:open={value => open.value = value}
          anchor={anchor.value}
          placement="bottom-end"
          class="rounded-xl"
          aria-label="字幕来源提示"
        >
          <p class="text-base-content max-w-64 px-4 py-3 text-sm leading-5 [overflow-wrap:anywhere]">
            {`来源 ${props.sources.join('、')} 暂时不可用`}
          </p>
        </Popup>
      </>
    )
  },
})
