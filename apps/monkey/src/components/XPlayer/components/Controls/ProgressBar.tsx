import { computed, defineComponent, ref, watch } from 'vue'
import Thumbnail from '@/components/XPlayer/components/Thumbnail/index'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { clsx } from '@/utils/clsx'
import ThumbnailDebugRuler from './ThumbnailDebugRuler'

export default defineComponent({
  name: 'ProgressBar',

  setup() {
    /** 样式抽象 */
    const styles = clsx({
      progressBar: {
        root: [
          'relative',
          'hidden',
          'data-[canplay=true]:block',
        ],
        wrapper: 'relative flex h-10 cursor-pointer items-center',
        track:
          [
            'h-2 w-full',
            'relative',
            'rounded-full',
            'overflow-hidden',
            'bg-[rgb(40_40_46_/0.65)]',
            'backdrop-blur-md',
            'shadow-[0_1px_3px_rgb(0_0_0_/0.24)]',
          ],
      },
      thumb: {
        current:
          'absolute h-full w-full origin-left rounded-full bg-white transition-transform duration-100 ease-[var(--ui-ease-settle)] motion-reduce:transition-none',
        dragging: 'transition-none',
        hover: 'pointer-events-none absolute h-full w-full origin-left rounded-full bg-white/25',
      },
    })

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

    /** 将 thumbnailRef 传递给 hook */
    watch(thumbnailRef, (newRef) => {
      setThumbnailRef(newRef)
    }, { immediate: true })

    return () => (
      <div
        class={styles.progressBar.root}
        data-dragging={isDragging.value}
        data-canplay={canplay.value}
      >
        {/* 进度条外容器 */}
        <div
          ref={progressBarWrapperRef}
          data-app-player-progress-track=""
          class={styles.progressBar.wrapper}
          onMousedown={handleBarWrapperMouseDown}
          onMouseenter={handleBarWrapperMouseEnter}
          onMousemove={handleBarWrapperMouseMove}
          onMouseleave={handleBarWrapperMouseLeave}
        >
          {/* 进度条内容器 */}
          <div class={[styles.progressBar.track]}>
            {/* 原始播放进度（拖拽时保持显示） */}
            <div
              class={styles.thumb.current}
              style={{
                transform: `scaleX(${progressValue.value / 100})`,
                opacity: isDragging.value ? 0 : 1,
              }}
            />
            {/* 拖拽时的实时进度 */}
            {isDragging.value && (
              <div
                class={[styles.thumb.current, styles.thumb.dragging]}
                style={{ transform: `scaleX(${dragProgress.value / 100})` }}
              />
            )}
            {/* 预览进度 */}
            <div
              v-show={isPreviewVisible.value && !isDragging.value}
              class={styles.thumb.hover}
              style={{ transform: `scaleX(${previewProgress.value / 100})` }}
            />
          </div>
        </div>
        {rootProps.thumbnailDebug && <ThumbnailDebugRuler snapshot={rootProps.thumbnailDebug} timelineDuration={playerCore.value?.duration} />}
        {/* 缩略图预览 */}
        <Thumbnail
          ref={thumbnailRef}
          visible={isPreviewVisible.value || isDragging.value}
          position={isDragging.value ? dragProgress.value : previewProgress.value}
          time={previewTime.value}
          progressBarWidth={progressBarWidth.value}
        />
      </div>
    )
  },
})
