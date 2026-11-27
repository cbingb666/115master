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
      const elapsed = format.durationFromSeconds(props.pip?.elapsed ?? playerCore.value?.currentTime)
      const total = format.durationFromSeconds(props.pip?.duration ?? playerCore.value?.duration)
      return (
        <div
          class={[
            'text-base-content app-font-time flex flex-none items-center justify-center font-medium whitespace-nowrap select-none',
            props.pip ? 'h-(--x-player-pip-control-size)' : 'h-11 w-44 px-2 text-[17px] tracking-tight',
            props.pip && (props.pip.compact ? 'px-1.5 text-[11px]' : 'px-2 text-xs'),
          ]}
          data-canplay={playerCore.value?.canplay}
        >
          {props.pip
            ? (
                <>
                  {elapsed}
                  {!props.pip.compact && <span class="ui-text-muted whitespace-pre">{` / ${total}`}</span>}
                </>
              )
            : `${elapsed} / ${total}`}
        </div>
      )
    }
  },
})
