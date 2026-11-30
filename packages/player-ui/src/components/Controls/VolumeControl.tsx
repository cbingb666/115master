import { Button, Tooltip } from '@115master/ui'
import { useThrottleFn } from '@vueuse/core'
import { computed, defineComponent } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import VolumeIcon from '../VolumeIcon'
import ExpandableControlGroup from './ExpandableControlGroup'

export default defineComponent({
  name: 'VolumeControl',

  props: { pip: Boolean, dragging: Boolean },

  setup(props) {
    const { playerCore, audio: { restoring, toggleMute }, shortcuts } = usePlayerContext()
    const handleWheelWithThrottle = useThrottleFn(handleWheel, 60)

    const muteKey = computed(() => shortcuts.getShortcutsTip('toggleMute'))
    const muteLabel = computed(() => playerCore.value?.muted ? '取消静音' : '静音')
    const muteTip = computed(() => `${muteLabel.value}${muteKey.value}`)
    const recoveryTip = computed(() => `恢复音频${muteKey.value ? ` ${muteKey.value}` : ''}`)

    function handleVolumeChange(event: Event) {
      const value = Number((event.target as HTMLInputElement).value)
      playerCore.value?.setVolume(value)
    }

    function handleWheel(event: WheelEvent) {
      if (!playerCore.value?.canplay || playerCore.value?.isSuspended)
        return
      const delta = event.deltaY > 0 ? 5 : -5
      const currentVolume = playerCore.value.volume ?? 0
      const newVolume = Math.min(Math.max(0, currentVolume + delta), 100)
      playerCore.value.setVolume(newVolume)
    }

    function renderButton() {
      const suspended = playerCore.value?.isSuspended
      const button = (
        <Button
          variant="ghost"
          shape="circle"
          class={['x-player-toolbar-button', { 'x-player-volume-resume': suspended }]}
          aria-label={suspended ? '恢复音频' : muteLabel.value}
          title={suspended ? (props.pip ? recoveryTip.value : undefined) : muteTip.value}
          disabled={!playerCore.value?.canplay && !suspended}
          aria-busy={restoring.value || undefined}
          onClick={() => toggleMute()}
        >
          <VolumeIcon
            class="x-player-toolbar-icon"
            volume={playerCore.value?.volume ?? 0}
            muted={!!playerCore.value?.muted || !!suspended}
          />
        </Button>
      )
      return props.pip ? button : <Tooltip content={suspended ? recoveryTip.value : ''} placement="top">{button}</Tooltip>
    }

    return () => (
      <ExpandableControlGroup
        label="音量控制"
        pip={props.pip}
        expandable={!!playerCore.value?.canplay && !playerCore.value?.isSuspended && !restoring.value && !props.dragging}
        {...{
          onWheel: (event: WheelEvent) => {
            event.preventDefault()
            void handleWheelWithThrottle(event)
          },
        }}
        v-slots={{
          default: renderButton,
          expanded: () => (
            (!playerCore.value?.isSuspended && (
              <div class={['flex justify-center', props.pip ? 'py-2' : 'py-3']}>
                <input
                  type="range"
                  aria-label="音量"
                  aria-orientation="vertical"
                  class={['x-player-volume-range range range-vertical range-xs range-primary', props.pip ? 'h-16' : 'h-28']}
                  min="0"
                  max="100"
                  value={playerCore.value?.volume ?? 0}
                  disabled={!playerCore.value?.canplay || restoring.value}
                  onInput={handleVolumeChange}
                />
              </div>
            ))
          ),
        }}
      />
    )
  },
})
