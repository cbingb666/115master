import { Button } from '@115master/ui'
import { computed, defineComponent, useId } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import { I, Icon } from '../../icons'

export default defineComponent({
  name: 'PlaybackRateSettings',

  setup() {
    const { playbackRate, playerCore } = usePlayerContext()
    const id = useId()
    /** 以现有档位分配滑动空间，避免 1×～2× 被高倍速区间挤在滑条一端。 */
    const index = computed(() => playbackRate.rateOptions.value.reduce((nearest, rate, position, rates) =>
      Math.abs(rate - playbackRate.current.value) < Math.abs(rates[nearest] - playbackRate.current.value)
        ? position
        : nearest, 0))

    function change(event: Event) {
      const rate = playbackRate.rateOptions.value[(event.target as HTMLInputElement).valueAsNumber]
      if (rate !== undefined)
        playbackRate.set(rate)
    }

    return () => (
      <div class="flex flex-col gap-2">
        <label for={id} class="flex items-center justify-between gap-3 text-sm">
          {'播放倍速 '}
          <span class="tabular-nums" aria-hidden="true">
            {playbackRate.current.value}
            ×
          </span>
        </label>
        <input
          id={id}
          type="range"
          class="x-player-playback-rate-range range range-xs range-primary w-full"
          min="0"
          max={playbackRate.rateOptions.value.length - 1}
          step="1"
          value={index.value}
          aria-valuetext={`${playbackRate.current.value}×`}
          disabled={!playerCore.value?.canplay}
          onInput={change}
        />
        <div class="text-base-content/60 flex justify-between text-xs tabular-nums" aria-hidden="true">
          <span>
            {playbackRate.MIN_RATE}
            ×
          </span>
          <span>
            {playbackRate.MAX_RATE}
            ×
          </span>
        </div>
        <Button
          variant="solid"
          size="sm"
          block
          class="x-player-settings-reset h-8 rounded-lg border-0 focus-visible:-outline-offset-2"
          aria-label="重置倍速"
          disabled={!playerCore.value?.canplay || playbackRate.current.value === playbackRate.NORMAL_RATE}
          onClick={() => playbackRate.set(playbackRate.NORMAL_RATE)}
        >
          <Icon
            name={I.RESTART}
            size="sm"
            aria-hidden="true"
          />
          重置
        </Button>
      </div>
    )
  },
})
