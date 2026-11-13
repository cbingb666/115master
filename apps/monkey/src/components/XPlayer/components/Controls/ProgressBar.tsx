import { computed, defineComponent, ref, watch } from 'vue'
import Thumbnail from '@/components/XPlayer/components/Thumbnail/index'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { clsx } from '@/utils/clsx'

export default defineComponent({
  name: 'ProgressBar',

  setup() {
    /** 样式抽象 */
    const styles = clsx({
      progressBar: {
        root: [
          'relative',
          'group',
          'hidden',
          'data-[canplay=true]:block',
        ],
        wrapper: 'relative cursor-pointer py-4',
        track:
          [
            'h-2',
            'relative',
            'transition-[height]',
            'duration-100',
            'ease-[var(--ui-ease-linear)]',
            'rounded-full',
            'overflow-hidden',
            'bg-white/25',
            'shadow-[0_0_1px_rgba(0,0,0,0.1),0_0_32px_rgba(0,0,0,0.1)]',
          ],
      },
      thumb: {
        current:
          'absolute h-full w-full origin-left bg-white/95 transition-transform duration-100 ease-[var(--ui-ease-settle)] motion-reduce:transition-none',
        dragging: 'transition-none',
        hover: 'pointer-events-none absolute h-full w-full origin-left bg-white/15',
      },
    })

    const { progressBar, playerCore } = usePlayerContext()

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
      isLongPressDragging,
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
        data-long-press={isLongPressDragging.value}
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
