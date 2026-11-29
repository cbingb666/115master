import type { PropType, SlotsType, VNodeChild } from 'vue'
import type { usePipProgress } from '@/components/XPlayer/hooks/pictureInPicture/usePipProgress'
import type { ProgressCuePresentation } from '@/components/XPlayer/types'
import { Button } from '@115master/ui'
import { computed, defineComponent, onMounted, onUnmounted, shallowRef, Transition } from 'vue'
import { useControlsMouseDetection } from '@/components/XPlayer/hooks/useControlsMouseDetection'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import EpisodeButton from './EpisodeButton'
import FullscreenButton from './FullscreenButton'
import MoreButton from './MoreButton'
import PipButton from './PipButton'
import PlayButton from './PlayButton'
import PlayerControlSurface, { PLAYER_CONTROL_PANEL_GAP } from './PlayerControlSurface'
import ProgressBar, { PipProgressBar } from './ProgressBar'
import QualityButton from './QualityButton'
import TimeDisplay from './TimeDisplay'
import VolumeControl from './VolumeControl'

interface PipControls {
  compact: boolean
  timeline: ReturnType<typeof usePipProgress>
}

export default defineComponent({
  name: 'ControlBar',

  props: {
    pip: Object as PropType<PipControls>,
    hideProgressCue: Boolean,
    resetZoom: Function as PropType<() => void>,
  },

  slots: Object as SlotsType<{
    actions?: () => VNodeChild
    progressCue?: (presentation: ProgressCuePresentation) => VNodeChild
  }>,

  setup(props, { slots }) {
    const { controls, progressBar } = usePlayerContext()

    function stopResetShortcut(event: KeyboardEvent) {
      if (event.key === 'Enter' || event.key === ' ')
        event.stopPropagation()
    }

    function renderTransport(pip?: PipControls) {
      const size = pip ? 'sm' : 'md'
      const pipGap = pip?.compact ? 'gap-1' : 'gap-1.5'
      return (
        <div class={['flex items-center', pip ? pipGap : 'gap-2']}>
          <PlayerControlSurface size={size} toolbar={!pip}>
            <EpisodeButton type="playPrevious" />
            <PlayButton />
            <EpisodeButton type="playNext" />
          </PlayerControlSurface>
          <VolumeControl pip={!!pip} dragging={pip ? pip.timeline.dragging.value : progressBar.isDragging.value} />
          <PlayerControlSurface size={size} toolbar={!pip} class={pip ? '' : 'hidden lg:flex @max-[48rem]/player:hidden!'}>
            <TimeDisplay
              pip={pip && {
                compact: pip.compact,
                elapsed: pip.timeline.elapsed.value,
                duration: pip.timeline.duration.value,
              }}
            />
          </PlayerControlSurface>
        </div>
      )
    }

    if (props.pip) {
      return () => props.pip && (
        <div class="x-player-pip-control-bar" data-compact={props.pip.compact}>
          <PipProgressBar timeline={props.pip.timeline} />
          <div class="flex items-center gap-1.5">
            {renderTransport(props.pip)}
            <PlayerControlSurface size="sm" class="ms-auto">
              <PipButton returnToMain />
            </PlayerControlSurface>
          </div>
        </div>
      )
    }

    const preferences = usePlayerPreferences()
    const suspendProgressCue = computed(() => controls.visible.value && progressBar.isDragging.value)

    const isSeparateProgressBar = computed(() => preferences.value.progressBarLayout === 'separate')

    /** 控制栏引用 */
    const controlBarRef = shallowRef<HTMLDivElement | null>(null)

    useControlsMouseDetection(controlBarRef)

    /** 显示/隐藏控制栏 */
    onMounted(() => controls.setLayerVisible('bar', controls.visible.value))
    onUnmounted(() => controls.setLayerVisible('bar', false))

    return () => (
      <>
        <Transition
          onBeforeEnter={() => controls.setLayerVisible('bar', true)}
          onAfterLeave={() => controls.setLayerVisible('bar', false)}
          enterActiveClass="transition-all duration-300 ease-[var(--ui-ease-enter)]"
          leaveActiveClass="transition-all duration-300 ease-[var(--ui-ease-exit)]"
          enterFromClass="opacity-0"
          leaveToClass="opacity-0"
          v-slots={{
            default: () => (
              (controls.visible.value && (
                <div ref={controlBarRef} data-app-player-control-bar="" class="ui-z-elevated pointer-events-auto relative transform-gpu">
                  <div
                    ref={controls.mainRef}
                    style={{ '--x-player-control-panel-gap': `${PLAYER_CONTROL_PANEL_GAP}px` }}
                    class={[
                      'relative flex flex-col gap-y-(--x-player-control-panel-gap) px-6 @max-[48rem]/player:px-3',
                      slots.progressCue
                        ? 'pb-[calc(24px+env(safe-area-inset-bottom,0px))] @max-[48rem]/player:pb-[calc(32px+env(safe-area-inset-bottom,0px))]'
                        : 'pb-6 @max-[48rem]/player:pb-3',
                    ]}
                  >
                    {props.resetZoom && (
                      <div ref={controls.zoomResetRef} class="pointer-events-none absolute inset-x-0 bottom-full flex justify-center pb-(--x-player-control-panel-gap)">
                        <PlayerControlSurface size="sm" toolbar class="pointer-events-auto">
                          <Button size="sm" variant="ghost" onClick={props.resetZoom} {...{ onKeydown: stopResetShortcut, onKeyup: stopResetShortcut }}>
                            重置画面
                          </Button>
                        </PlayerControlSurface>
                      </div>
                    )}
                    {slots.actions && (
                      <div role="group" aria-label="文件任务操作" class="flex justify-end">
                        {slots.actions()}
                      </div>
                    )}
                    <div class={['flex items-center justify-between gap-2 @max-[48rem]/player:flex-wrap', isSeparateProgressBar.value && 'flex-wrap']}>
                      {renderTransport()}
                      <div class={isSeparateProgressBar.value ? 'order-first w-full flex-none px-0' : 'flex-1 px-6 @max-[48rem]/player:order-first @max-[48rem]/player:w-full @max-[48rem]/player:flex-none @max-[48rem]/player:px-0'}>
                        <ProgressBar data-app-player-progress="" />
                      </div>
                      <div class="flex items-center gap-2">
                        <QualityButton />
                        <MoreButton />
                        <PlayerControlSurface toolbar>
                          <PipButton />
                          <FullscreenButton />
                        </PlayerControlSurface>
                      </div>
                    </div>
                  </div>
                </div>
              ))
            ),
          }}
        />
        {slots.progressCue && !props.hideProgressCue && (
          <div
            ref={controls.progressCueRef}
            data-app-player-progress-cue={controls.visible.value ? 'controls' : 'immersive'}
            class={[
              'ui-z-elevated pointer-events-none absolute bottom-[calc(6px+env(safe-area-inset-bottom,0px))] left-1/2 -translate-x-1/2 transition-opacity ease-[var(--ui-ease-standard)] motion-reduce:transition-none',
              suspendProgressCue.value && 'opacity-20',
            ]}
            inert={suspendProgressCue.value || undefined}
            onMousemove={(event) => {
              if (!controls.visible.value)
                event.stopPropagation()
            }}
          >
            {slots.progressCue({ controlsVisible: controls.visible.value, compactProgress: !isSeparateProgressBar.value })}
          </div>
        )}
      </>
    )
  },
})
