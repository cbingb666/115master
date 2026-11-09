import { Button, Popup } from '@115master/ui'
import { defineComponent, shallowRef, watch } from 'vue'
import { controlStyles } from '@/components/XPlayer/styles/common'
import { I, Icon } from '@/icons'
import PlayerControlSurface from './PlayerControlSurface'

export default defineComponent({
  name: 'SourceWarning',

  props: {
    warning: { type: String, required: true },
  },

  setup(props) {
    const open = shallowRef(false)
    const anchor = shallowRef<HTMLElement>()
    watch(() => props.warning, () => {
      open.value = false
    })

    return () => (
      (props.warning && (
        <PlayerControlSurface>
          <Button
            ref={anchor}
            variant="ghost"
            shape="circle"
            class="text-warning"
            aria-label="查看播放降级提示"
            title="播放已降级"
            aria-expanded={open.value}
            onClick={() => open.value = !open.value}
          >
            <Icon name={I.TOAST_WARNING} class={controlStyles.btn.icon} />
          </Button>
          <Popup
            open={open.value}
            onUpdate:open={value => open.value = value}
            anchor={anchor.value}
            placement="bottom-end"
            class="rounded-xl"
            aria-label="播放降级提示"
          >
            <div class="w-64 max-w-[calc(100vw-2rem)] space-y-1.5 px-4 py-3">
              <p class="text-base-content text-sm leading-5 font-medium">{props.warning}</p>
              <p class="text-base-content/65 text-xs leading-relaxed">系统会尝试其他可用的播放方式，并保留播放位置和暂停状态。</p>
            </div>
          </Popup>
        </PlayerControlSurface>
      ))
    )
  },
})
