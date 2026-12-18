import { Button } from '@115master/ui'
import { format } from '@115master/utils'
import { computed, defineComponent, shallowRef } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import PlayerControlSurface, { PLAYER_CONTROL_PANEL_GAP } from './PlayerControlSurface'

export default defineComponent({
  name: 'ResumePlayback',

  props: {
    seconds: { type: Number, required: true },
    hidden: Boolean,
  },

  setup(props) {
    const { capture, controls, logger, pictureInPicture, playerCore, progressBar, rootProps, seekFeedback, source } = usePlayerContext()
    const status = shallowRef<'available' | 'seeking' | 'restored'>('available')
    const isNearEnd = computed(() => {
      const core = playerCore.value
      return !!core && Number.isFinite(core.duration) && core.duration > 0 && core.duration - props.seconds <= 5
    })
    const target = computed(() => {
      const core = playerCore.value
      if (!core || !(core.canplay || core.manualStart === 'ready') || !Number.isFinite(core.duration) || core.duration <= 0
        || source.isSwitching.value || source.recovery.value?.kind === 'switching') {
        return undefined
      }
      return Math.min(props.seconds, core.duration)
    })

    async function restore() {
      const core = playerCore.value
      const seconds = target.value
      if (!core || seconds === undefined || status.value !== 'available')
        return

      status.value = 'seeking'
      try {
        const result = await core.seek(seconds)
        if (result === 'completed') {
          status.value = 'restored'
          rootProps.onRestored?.({ mediaId: rootProps.mediaId, seconds })
        }
        else {
          status.value = 'available'
        }
      }
      catch (error) {
        status.value = 'available'
        logger.warn('恢复播放进度失败', error)
      }
    }

    function stopActivationShortcut(event: KeyboardEvent) {
      if (event.key === 'Enter' || event.key === ' ')
        event.stopPropagation()
    }

    return () => controls.visible.value && !props.hidden && !capture?.clipModeActive.value && !isNearEnd.value && status.value !== 'restored' && !pictureInPicture.isPip.value
      && !progressBar.isDragging.value && !progressBar.isPreviewVisible.value && !seekFeedback?.message.value
      && !source.isInterrupt.value && source.fatalError.value === undefined && (
      <div
        class="ui-z-raised absolute bottom-(--x-player-resume-transport-bottom) left-6 cursor-auto @max-[48rem]/player:left-3 @max-[24rem]/player:bottom-(--x-player-resume-full-bottom)"
        style={{
          '--x-player-resume-transport-bottom': `${controls.lastBottomControlOffsets.value.transport + PLAYER_CONTROL_PANEL_GAP}px`,
          '--x-player-resume-full-bottom': `${controls.lastBottomControlOffsets.value.full + PLAYER_CONTROL_PANEL_GAP}px`,
        }}
      >
        <PlayerControlSurface size="sm" toolbar>
          <Button
            size="sm"
            variant="ghost"
            class="x-player-toolbar-button"
            disabled={target.value === undefined}
            loading={status.value === 'seeking'}
            onClick={restore}
            {...{ onKeydown: stopActivationShortcut, onKeyup: stopActivationShortcut }}
          >
            恢复到
            {' '}
            <span class="ui-font-time">{format.durationFromSeconds(target.value ?? props.seconds)}</span>
          </Button>
        </PlayerControlSurface>
      </div>
    )
  },
})
