import type { PropType, SlotsType, VNodeChild } from 'vue'
import type { usePipProgress } from '../../hooks/pictureInPicture/usePipProgress'
import type { ProgressCuePresentation } from '../../types'
import { Button } from '@115master/ui'
import { computed, defineComponent, onMounted, onUnmounted, shallowRef, Transition } from 'vue'
import { useControlsMouseDetection } from '../../hooks/useControlsMouseDetection'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import CaptureClipToolbar from './CaptureClipToolbar'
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
    const { rootProps, controls, pictureInPicture, progressBar, seekFeedback, capture } = usePlayerContext()

    function stopResetShortcut(event: KeyboardEvent) {
      if (event.key === 'Enter' || event.key === ' ')
        event.stopPropagation()
    }

    function renderTransport(pip?: PipControls) {
      const size = pip ? 'sm' : 'md'
      return (
        <div class={pip ? 'contents' : 'flex items-center gap-2'}>
          <PlayerControlSurface size={size} toolbar>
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
          <div class={['flex items-center', props.pip.compact ? 'flex-wrap gap-0.5' : 'gap-1.5']}>
            {renderTransport(props.pip)}
            <PlayerControlSurface size="sm" toolbar class="ms-auto">
              <PipButton returnToMain />
            </PlayerControlSurface>
          </div>
        </div>
      )
    }

    const isSeparateProgressBar = computed(() => rootProps.progressBarLayout === 'separate')
    const isClipMode = computed(() => Boolean(capture?.clipModeActive.value))
    const hasResultCard = computed(() => Boolean(capture?.resultCard.value))
    const hideActions = computed(() =>
      progressBar.isDragging.value
      || progressBar.isPreviewVisible.value
      || isClipMode.value
      || (Boolean(seekFeedback?.message.value) && !pictureInPicture?.isPip.value),
    )
    const hideRightActions = computed(() => hideActions.value || hasResultCard.value)
    const actionVisibility = computed(() => hideActions.value ? 'pointer-events-none invisible' : 'pointer-events-auto')
    const rightActionVisibility = computed(() => hideRightActions.value ? 'pointer-events-none invisible' : 'pointer-events-auto')

    /** 控制栏引用 */
    const controlBarRef = shallowRef<HTMLDivElement | null>(null)

    useControlsMouseDetection(controlBarRef)

    /** 显示/隐藏控制栏 */
    onMounted(() => controls.setLayerVisible('bar', controls.visible.value))
    onUnmounted(() => controls.setLayerVisible('bar', false))

    return () => (
      <Transition
        onBeforeEnter={() => controls.setLayerVisible('bar', true)}
        onAfterLeave={() => controls.setLayerVisible('bar', false)}
        enterActiveClass="transition-opacity duration-300 ease-[var(--ui-ease-enter)] motion-reduce:transition-none"
        leaveActiveClass="transition-opacity duration-300 ease-[var(--ui-ease-exit)] motion-reduce:transition-none"
        enterFromClass="opacity-0"
        leaveToClass="opacity-0"
        v-slots={{
          default: () => (
            (controls.visible.value && (
              <div ref={controlBarRef} data-app-player-control-bar="" class="ui-z-elevated pointer-events-none relative transform-gpu">
                <div
                  ref={controls.mainRef}
                  style={{ '--x-player-control-panel-gap': `${PLAYER_CONTROL_PANEL_GAP}px` }}
                  class={[
                    'relative grid grid-cols-[1fr_auto_1fr] items-center gap-y-(--x-player-control-panel-gap) px-6 @max-[48rem]/player:px-3 @max-[26rem]/player:grid-cols-[1fr_auto_auto]',
                    slots.progressCue
                      ? 'pb-[calc(24px+env(safe-area-inset-bottom,0px))] @max-[48rem]/player:pb-[calc(32px+env(safe-area-inset-bottom,0px))]'
                      : 'pb-6 @max-[48rem]/player:pb-3',
                  ]}
                >
                  {isClipMode.value && (
                    <div ref={controls.clipToolbarRef} class="col-span-full flex justify-center">
                      <CaptureClipToolbar />
                    </div>
                  )}
                  {!isClipMode.value && props.resetZoom && (
                    <div class={['col-start-2 flex', actionVisibility.value]} inert={hideActions.value || undefined}>
                      <PlayerControlSurface size="sm" toolbar>
                        <Button size="sm" variant="ghost" class="x-player-toolbar-button" onClick={props.resetZoom} {...{ onKeydown: stopResetShortcut, onKeyup: stopResetShortcut }}>
                          重置画面
                        </Button>
                      </PlayerControlSurface>
                    </div>
                  )}
                  {slots.actions && !isClipMode.value && (
                    <div
                      role="group"
                      aria-label="文件任务操作"
                      class={['col-start-3 ms-2 flex justify-self-end', rightActionVisibility.value]}
                      inert={hideRightActions.value || undefined}
                    >
                      {slots.actions()}
                    </div>
                  )}
                  <div ref={controls.transportRef} class={['pointer-events-auto col-span-full flex items-center justify-between gap-2 @max-[48rem]/player:flex-wrap', isSeparateProgressBar.value && 'flex-wrap']}>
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
                {slots.progressCue && !props.hideProgressCue && (
                  <div
                    ref={controls.progressCueRef}
                    data-app-player-progress-cue="controls"
                    class={[
                      'ui-z-elevated pointer-events-none absolute bottom-[calc(6px+env(safe-area-inset-bottom,0px))] left-1/2 -translate-x-1/2 transition-opacity ease-[var(--ui-ease-standard)] motion-reduce:transition-none',
                      progressBar.isDragging.value && 'opacity-20',
                    ]}
                    inert={progressBar.isDragging.value || undefined}
                  >
                    {slots.progressCue({ controlsVisible: true, compactProgress: !isSeparateProgressBar.value })}
                  </div>
                )}
              </div>
            ))
          ),
        }}
      />
    )
  },
})
