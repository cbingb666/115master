import type { PropType } from 'vue'
import type { PlayerContext } from '../../hooks/usePlayerProvide'
import { Button } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import { I, Icon } from '../../icons'

type EpisodeAction = 'playPrevious' | 'playNext'

function hasEpisode(ctx: PlayerContext, action: EpisodeAction) {
  return action === 'playPrevious' ? ctx.rootProps.hasPrevious : ctx.rootProps.hasNext
}

export function playEpisode(ctx: PlayerContext, action: EpisodeAction) {
  if (!hasEpisode(ctx, action))
    return
  if (action === 'playPrevious')
    ctx.rootEmit('playPrevious')
  else
    ctx.rootEmit('playNext')
}

export default defineComponent({
  name: 'EpisodeButton',

  props: {
    type: { type: String as PropType<EpisodeAction>, required: true },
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
        class="x-player-toolbar-button"
        title={tip.value}
        aria-label={LABELS[props.type]}
        disabled={!hasEpisode(ctx, props.type)}
        onClick={() => playEpisode(ctx, props.type)}
      >
        <Icon class="x-player-toolbar-icon" size="custom" name={icon.value} />
      </Button>
    )
  },
})
