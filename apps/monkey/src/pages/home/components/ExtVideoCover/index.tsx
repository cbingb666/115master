import type { PropType } from 'vue'
import PhotoSwipeLightbox from 'photoswipe/lightbox'
import { computed, defineComponent, nextTick, onBeforeUnmount, ref, shallowRef, watch, withModifiers } from 'vue'
import { ErrorStatusFeedback } from '@/components/ErrorStatusFeedback'
import { useSmartVideoCover } from '@/hooks/useVideoCover'
import { clsx } from '@/utils/clsx'
import { usePhotoSwipeMotion } from '@/utils/photoSwipeMotion'
import 'photoswipe/style.css'

/** 文件列表视频封面数量 */
const FILELIST_VIDEO_COVER_NUM = 5

/** 样式常量定义 */
const styles = clsx({
  // 容器样式
  container: {
    main: 'h-24 w-full max-w-214 px-20 [content-visibility:auto]',
    content:
      'bg-base-300 relative flex h-full items-center overflow-hidden rounded',
  },
  // 状态样式
  states: {
    error: 'flex flex-1 items-center justify-center',
  },
  // 骨架样式
  skeleton: 'skeleton h-full w-full rounded',
  // 视频封面
  cover: {
    container: [
      'flex h-full w-full overflow-hidden select-none',
    ],
    thumbItem: [
      'aspect-video h-full',
      'overflow-hidden',
      'cursor-zoom-in no-underline',
      'transition-opacity ease-[var(--ui-ease-standard)] hover:opacity-90',
    ],
    thumbImage: ['h-full w-full object-contain object-center align-top'],
  },
})

export default defineComponent({
  name: 'ExtVideoCover',

  props: {
    pickCode: {
      type: String,
      required: true,
    },
    sha1: {
      type: String,
      required: true,
    },
    duration: {
      type: [Number, String],
      required: true,
    },
    listScrollBoxNode: {
      type: Object as PropType<HTMLElement>,
      required: true,
    },
  },

  setup(props) {
    /** 根元素引用 */
    const rootRef = ref<HTMLElement>()
    /** PhotoSwipe 实例 */
    const lightbox = shallowRef<PhotoSwipeLightbox | null>(null)
    usePhotoSwipeMotion(lightbox)

    /** 滚动目标 ref（用于 useScroll） */
    const scrollTargetRef = computed(() => props.listScrollBoxNode)

    /** 选项 */
    const options = computed(() => ({
      sha1: props.sha1,
      pickCode: props.pickCode,
      coverNum: FILELIST_VIDEO_COVER_NUM,
      duration: Number(props.duration),
    }))

    /** 配置 */
    const config = {
      elementRef: rootRef,
      scrollTarget: scrollTargetRef,
    }

    /** smart 视频封面 hook */
    const { retry, videoCover } = useSmartVideoCover(options, config)

    /** 初始化 PhotoSwipe */
    function initPhotoSwipe() {
      if (lightbox.value) {
        lightbox.value.destroy()
        lightbox.value = null
      }

      lightbox.value = new PhotoSwipeLightbox({
        dataSource: videoCover.state.map(item => ({
          src: item.img,
          width: item.width,
          height: item.height,
          alt: '视频封面',
        })),
        showHideAnimationType: 'fade',
        pswpModule: () => import('photoswipe'),
        mouseMovePan: true,
        initialZoomLevel: 'fit',
        secondaryZoomLevel: 2,
        maxZoomLevel: 4,
        wheelToZoom: true,
        bgOpacity: 0.9,
      })

      lightbox.value.init()
    }

    /** 打开 PhotoSwipe */
    function openPhotoSwipe(index: number) {
      if (!lightbox.value || !videoCover.isReady)
        return
      lightbox.value.loadAndOpen(index)
    }

    // 监听有效图片变化，初始化 PhotoSwipe
    watch(
      () => videoCover.isReady,
      async (isReady) => {
        if (isReady) {
          await nextTick()
          initPhotoSwipe()
        }
      },
    )

    // 组件销毁时清理
    onBeforeUnmount(() => {
      if (lightbox.value) {
        lightbox.value.destroy()
        lightbox.value = null
      }
    })

    function renderContent() {
      if (videoCover.error) {
        return (
          <div class={styles.states.error}>
            <ErrorStatusFeedback
              error={videoCover.error}
              title="视频封面加载失败"
              size="xs"
              padded={false}
              detailLabel="查看视频封面加载错误"
              retryLabel="重试加载"
              closeLabel="关闭"
              onRetry={retry}
            />
          </div>
        )
      }

      if (videoCover.isLoading) {
        return <div class={styles.skeleton} />
      }

      if (!videoCover.isReady) {
        return null
      }

      return (
        <div id={`gallery-${props.pickCode}`} class={['pswp-gallery', styles.cover.container]}>
          {videoCover.state.map((thumbnail, index) => (
            <a
              key={index}
              class={styles.cover.thumbItem}
              onClick={withModifiers(() => openPhotoSwipe(index), ['prevent', 'stop'])}
            >
              <img
                src={thumbnail.img}
                alt={`视频封面 ${index + 1}`}
                class={styles.cover.thumbImage}
              />
            </a>
          ))}
        </div>
      )
    }

    return () => (
      <div ref={rootRef} class={styles.container.main}>
        <div class={styles.container.content}>{renderContent()}</div>
      </div>
    )
  },
})
