import { computed, defineComponent, ref, watch } from 'vue'
import Thumbnail from '@/components/XPlayer/components/Thumbnail/index'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import ThumbnailDebugRuler from './ThumbnailDebugRuler'

export default defineComponent({
  name: 'ProgressBar',
  props: {
    immersive: Boolean,
  },

  setup(props) {
    const { progressBar, playerCore, rootProps } = usePlayerContext()

    /** 缩略图组件引用 */
    const thumbnailRef = ref<{ getCurrentFrameTime?: () => number | null } | null>(null)

    /** 是否可以播放 */
    const canplay = computed(() => {
      return playerCore.value?.canplay ?? false
    })

    /** 从 hook 中解构所有需要的状态和方法 */
    const {
      progressBarWrapperRef,
      progressBarWidth,
      progressValue,
      isDragging,
      isSeeking,
      dragProgress,
      previewTime,
      previewProgress,
      isPreviewVisible,
      handleBarWrapperMouseDown,
      handleBarWrapperMouseEnter,
      handleBarWrapperMouseMove,
      handleBarWrapperMouseLeave,
      setThumbnailRef,
    } = progressBar

    const isPositionPending = computed(() => isDragging.value || isSeeking.value)
    const displayedProgress = computed(() => isPositionPending.value ? dragProgress.value : progressValue.value)

    /** 将 thumbnailRef 传递给 hook */
    watch(thumbnailRef, (newRef) => {
      if (!props.immersive)
        setThumbnailRef(newRef)
    }, { immediate: true })

    return () => (
      <div
        class={['hidden data-[canplay=true]:block', props.immersive ? 'ui-z-elevated pointer-events-none absolute inset-x-0 bottom-0' : 'relative']}
        aria-hidden={props.immersive || undefined}
        data-dragging={isDragging.value}
        data-canplay={canplay.value}
      >
        {/* 进度条外容器 */}
        <div
          ref={props.immersive ? undefined : progressBarWrapperRef}
          data-app-player-progress-track=""
          class={['relative flex items-center', props.immersive ? 'h-1' : 'h-10 cursor-pointer']}
          {...(!props.immersive && {
            onMousedown: handleBarWrapperMouseDown,
            onMouseenter: handleBarWrapperMouseEnter,
            onMousemove: handleBarWrapperMouseMove,
            onMouseleave: handleBarWrapperMouseLeave,
          })}
        >
          {/* 进度条内容器 */}
          <div class={['relative w-full overflow-hidden bg-[rgb(40_40_46_/0.65)] shadow-[0_1px_3px_rgb(0_0_0_/0.24)] backdrop-blur-md', props.immersive ? 'h-1 rounded-none' : 'h-2 rounded-full']}>
            {/* 拖动与跳转期间保持目标进度，交接后跟随播放位置。 */}
            <div
              data-app-player-progress-value=""
              class={['absolute h-full w-full origin-left bg-white transition-transform duration-100 ease-[var(--ui-ease-settle)] motion-reduce:transition-none', isPositionPending.value && 'transition-none']}
              style={{
                transform: `scaleX(${displayedProgress.value / 100})`,
              }}
            />
            {/* 预览进度 */}
            <div
              v-show={!props.immersive && isPreviewVisible.value && !isPositionPending.value}
              class="pointer-events-none absolute h-full w-full origin-left bg-white/25"
              style={{ transform: `scaleX(${previewProgress.value / 100})` }}
            />
          </div>
        </div>
        {!props.immersive && rootProps.thumbnailDebug && <ThumbnailDebugRuler snapshot={rootProps.thumbnailDebug} timelineDuration={playerCore.value?.duration} />}
        {/* 缩略图预览 */}
        {!props.immersive && (
          <Thumbnail
            ref={thumbnailRef}
            visible={isPreviewVisible.value || isDragging.value}
            position={isDragging.value ? dragProgress.value : previewProgress.value}
            time={previewTime.value}
            progressBarWidth={progressBarWidth.value}
          />
        )}
      </div>
    )
  },
})
