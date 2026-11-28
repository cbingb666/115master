import type { PropType, SlotsType, VNodeChild } from 'vue'
import type { usePipProgress } from '@/components/XPlayer/hooks/pictureInPicture/usePipProgress'
import { computed, defineComponent, onMounted, onUnmounted, shallowRef, Transition } from 'vue'
import { useControlsMouseDetection } from '@/components/XPlayer/hooks/useControlsMouseDetection'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import EpisodeButton from './EpisodeButton'
import FullscreenButton from './FullscreenButton'
import MoreButton from './MoreButton'
import PipButton from './PipButton'
import PlayButton from './PlayButton'
import PlayerControlSurface from './PlayerControlSurface'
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

  props: { pip: Object as PropType<PipControls> },

  slots: Object as SlotsType<{
    actions?: () => VNodeChild
    progressCue?: () => VNodeChild
  }>,

  setup(props, { slots }) {
    const { controls, progressBar } = usePlayerContext()

    function renderTransport(pip?: PipControls) {
      const size = pip ? 'sm' : 'md'
      return (
        <div class={['flex items-center', pip ? (pip.compact ? 'gap-1' : 'gap-1.5') : 'gap-2']}>
          <PlayerControlSurface size={size}>
            <EpisodeButton type="playPrevious" />
            <PlayButton />
            <EpisodeButton type="playNext" />
          </PlayerControlSurface>
          <VolumeControl pip={!!pip} dragging={pip ? pip.timeline.dragging.value : progressBar.isDragging.value} />
          <PlayerControlSurface size={size} class={pip ? '' : 'hidden lg:flex @max-[48rem]/player:hidden!'}>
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
    const dimCue = computed(() => progressBar.isHovering.value || progressBar.isDragging.value)

    const isSeparateProgressBar = computed(() => preferences.value.progressBarLayout === 'separate')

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
        enterActiveClass="transition-all duration-300 ease-[var(--ui-ease-enter)]"
        leaveActiveClass="transition-all duration-300 ease-[var(--ui-ease-exit)]"
        enterFromClass="opacity-0"
        leaveToClass="opacity-0"
        v-slots={{
          default: () => (
            (controls.visible.value && (
              <div ref={controlBarRef} data-app-player-control-bar="" class="ui-z-elevated pointer-events-auto relative transform-gpu">
                {/* 视频控制栏 */}
                <div ref={controls.mainRef} class="relative flex flex-col gap-y-2 px-6 pb-6 @max-[48rem]/player:px-3 @max-[48rem]/player:pb-3">
                  {slots.actions && (
                    <div role="group" aria-label="文件任务操作" class="flex justify-end">
                      {slots.actions()}
                    </div>
                  )}
                  <div class={['flex items-center justify-between gap-2 @max-[48rem]/player:flex-wrap', isSeparateProgressBar.value && 'flex-wrap']}>
                    {renderTransport()}
                    <div class={['relative', isSeparateProgressBar.value ? 'order-first w-full flex-none px-0' : 'flex-1 px-6 @max-[48rem]/player:order-first @max-[48rem]/player:w-full @max-[48rem]/player:flex-none @max-[48rem]/player:px-0']}>
                      {/* 进度条 */}
                      <ProgressBar data-app-player-progress="" />
                      {slots.progressCue && (
                        <div
                          class={[
                            'pointer-events-none absolute inset-x-0 flex -translate-y-1/2 justify-center transition-opacity ease-[var(--ui-ease-standard)] motion-reduce:transition-none',
                            isSeparateProgressBar.value
                              ? 'top-[calc(100%+1.875rem)]'
                              : 'top-[calc(100%+0.3125rem)] @max-[48rem]/player:top-[calc(100%+1.875rem)]',
                            dimCue.value && 'opacity-20',
                          ]}
                          inert={dimCue.value || undefined}
                        >
                          {slots.progressCue()}
                        </div>
                      )}
                    </div>
                    <div class="flex items-center gap-2">
                      <PlayerControlSurface>
                        {/* 画质控制 */}
                        <QualityButton />
                      </PlayerControlSurface>
                      <PlayerControlSurface>
                        <MoreButton />
                      </PlayerControlSurface>
                      <PlayerControlSurface>
                        {/* 画中画 */}
                        <PipButton />
                        {/* 全屏控制 */}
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
    )
  },
})
