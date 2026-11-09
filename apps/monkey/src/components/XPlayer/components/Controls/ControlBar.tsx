import { computed, defineComponent, shallowRef, Transition } from 'vue'
import { useControlsMouseDetection } from '@/components/XPlayer/hooks/useControlsMouseDetection'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { clsx } from '@/utils/clsx'
import EpisodeButton from './EpisodeButton'
import FullscreenButton from './FullscreenButton'
import MoreButton from './MoreButton'
import PipButton from './PipButton'
import PlayButton from './PlayButton'
import PlayerControlSurface from './PlayerControlSurface'
import ProgressBar from './ProgressBar'
import QualityButton from './QualityButton'
import TimeDisplay from './TimeDisplay'
import VolumeControl from './VolumeControl'

export default defineComponent({
  name: 'ControlBar',

  setup() {
    /** 样式抽象 */
    const styles = clsx({
      controlBar: {
        main: [
          'ui-z-elevated pointer-events-auto relative',
          'transform-gpu',
        ],
        bg: [
          'absolute inset-0 top-[-300%]',
          'bg-[linear-gradient(to_top,rgba(0,0,0,0.45)_0%,rgba(0,0,0,0.32)_22%,rgba(0,0,0,0.26)_32%,rgba(0,0,0,0.20)_42%,rgba(0,0,0,0.14)_52%,rgba(0,0,0,0.08)_62%,rgba(0,0,0,0.03)_72%,rgba(0,0,0,0)_100%)]',
          'pointer-events-none',
        ],
        mainContent: 'relative flex flex-col gap-y-2 px-6 pb-6 @max-[48rem]/player:px-3 @max-[48rem]/player:pb-3',
        mainBar: 'flex items-center justify-between gap-2 @max-[48rem]/player:flex-wrap',
        mainBarLeft: 'flex items-center gap-2',
        mainBarCenter: 'flex-1 px-6 @max-[48rem]/player:order-first @max-[48rem]/player:w-full @max-[48rem]/player:flex-none @max-[48rem]/player:px-0',
        mainBarCenterSeparate: 'order-first w-full flex-none px-0',
        mainBarRight: 'flex items-center gap-2',
        subBar: 'flex items-center justify-between',
        subBarLeft: 'flex items-center gap-2',
        subBarRight: 'flex items-center gap-2',
      },
    })

    /** 视频播放器上下文 */
    const ctx = usePlayerContext()

    const { controls, rootProps, rootEmit } = ctx
    const preferences = usePlayerPreferences()

    /** 控制栏引用 */
    const controlBarRef = shallowRef<HTMLDivElement | null>(null)

    useControlsMouseDetection(controlBarRef)

    /** 显示/隐藏控制栏 */
    const show = computed(() => {
      return controls.visible.value
    })

    /** 播放上一集 */
    function handlePlayPrevious() {
      rootEmit('playPrevious', ctx)
    }

    /** 播放下一集 */
    function handlePlayNext() {
      rootEmit('playNext', ctx)
    }

    return () => (
      <Transition
        enterActiveClass="transition-all duration-300 ease-[var(--ui-ease-enter)]"
        leaveActiveClass="transition-all duration-300 ease-[var(--ui-ease-exit)]"
        enterFromClass="opacity-0"
        leaveToClass="opacity-0"
        v-slots={{
          default: () => (
            (show.value && (
              <div ref={controlBarRef} class={styles.controlBar.main}>
                <div class={styles.controlBar.bg} />
                {/* 视频控制栏 */}
                <div ref={controls.mainRef} class={styles.controlBar.mainContent}>
                  <div class={styles.controlBar.subBar}>
                    <div class={styles.controlBar.subBarLeft} />
                    <div class={styles.controlBar.subBarRight} />
                  </div>
                  <div class={[styles.controlBar.mainBar, preferences.value.progressBarLayout === 'separate' && 'flex-wrap']}>
                    <div class={styles.controlBar.mainBarLeft}>
                      <PlayerControlSurface>
                        {/* 上一集按钮 */}
                        <EpisodeButton
                          type="playPrevious"
                          disabled={!rootProps.hasPrevious}
                          onClick={handlePlayPrevious}
                        />
                        {/* 播放按钮 */}
                        <PlayButton />
                        {/* 下一集按钮 */}
                        <EpisodeButton
                          type="playNext"
                          disabled={!rootProps.hasNext}
                          onClick={handlePlayNext}
                        />
                      </PlayerControlSurface>
                      {/* 音量胶囊向上扩展 */}
                      <VolumeControl />
                      <PlayerControlSurface class="hidden lg:flex @max-[48rem]/player:hidden!">
                        <TimeDisplay />
                      </PlayerControlSurface>
                    </div>
                    <div class={preferences.value.progressBarLayout === 'separate' ? styles.controlBar.mainBarCenterSeparate : styles.controlBar.mainBarCenter}>
                      {/* 进度条 */}
                      <ProgressBar data-app-player-progress="" />
                    </div>
                    <div class={styles.controlBar.mainBarRight}>
                      <PlayerControlSurface>
                        <MoreButton />
                      </PlayerControlSurface>
                      <PlayerControlSurface>
                        {/* 画质控制 */}
                        <QualityButton />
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
