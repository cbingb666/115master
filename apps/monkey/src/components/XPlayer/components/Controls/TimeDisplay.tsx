import type { PropType } from 'vue'
import { format } from '@115master/utils'
import { defineComponent } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'

export default defineComponent({
  props: {
    pip: Object as PropType<{ compact: boolean, elapsed: number, duration: number }>,
  },

  setup(props) {
    const { playerCore } = usePlayerContext()
    return () => {
      const { pip } = props
      const elapsed = format.durationFromSeconds(pip?.elapsed ?? playerCore.value?.currentTime)
      const total = format.durationFromSeconds(pip?.duration ?? playerCore.value?.duration)
      return (
        <div
          class={[
            'app-font-time flex flex-none items-center justify-center font-medium whitespace-nowrap select-none',
            pip ? 'h-(--x-player-pip-control-size)' : 'h-(--x-player-control-button-size) min-w-24 px-2 text-sm tracking-tight',
            pip && (pip.compact ? 'px-1.5 text-[11px]' : 'px-2 text-xs'),
          ]}
          data-canplay={playerCore.value?.canplay}
        >
          {pip
            ? (
                <>
                  {elapsed}
                  {!pip.compact && <span class="ui-text-muted whitespace-pre">{` / ${total}`}</span>}
                </>
              )
            : `${elapsed} / ${total}`}
        </div>
      )
    }
  },
})
