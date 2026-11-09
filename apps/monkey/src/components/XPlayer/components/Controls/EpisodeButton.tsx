import type { PropType } from 'vue'
import { Button } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { controlStyles } from '@/components/XPlayer/styles/common'
import { I, Icon } from '@/icons'

export default defineComponent({
  name: 'EpisodeButton',

  props: {
    type: { type: String as PropType<'playPrevious' | 'playNext'>, required: true },
    disabled: { type: Boolean },
    onClick: { type: Function as PropType<() => void>, required: true },
  },

  setup(props) {
    const BTN_ICONS = {
      playPrevious: I.PREV,
      playNext: I.NEXT,
    } satisfies Record<typeof props.type, string>

    const LABELS = {
      playPrevious: '上一集',
      playNext: '下一集',
    } satisfies Record<typeof props.type, string>

    const ctx = usePlayerContext()

    const icon = computed(() => {
      return BTN_ICONS[props.type]
    })

    const tip = computed(() => {
      const label = LABELS[props.type]
      const tip = ctx.shortcuts.getShortcutsTip(props.type)
      return `${label}${tip}`
    })

    return () => (
      <Button
        variant="ghost"
        shape="circle"
        title={tip.value}
        disabled={props.disabled}
        onClick={props.onClick}
      >
        <Icon class={controlStyles.btn.icon} name={icon.value} />
      </Button>
    )
  },
})
