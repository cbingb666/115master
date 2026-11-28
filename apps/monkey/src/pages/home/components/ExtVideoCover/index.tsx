import type { PropType } from 'vue'
import { ModalHost } from '@115master/ui'
import { computed, defineComponent, ref, watch, withModifiers } from 'vue'
import { createLocalizedModalService } from '@/app/modal'
import { ErrorStatusFeedback } from '@/components/ErrorStatusFeedback'
import { useImageGallery } from '@/components/ImagePreviewer/useImageGallery'
import { useSmartVideoCover } from '@/hooks/useVideoCover'

/** 文件列表视频封面数量 */
const FILELIST_VIDEO_COVER_NUM = 5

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
    const gallery = useImageGallery()
    const modal = createLocalizedModalService()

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

    const covers = computed(() => videoCover.state.map((item, index) => ({
      src: item.img,
      alt: `视频封面 ${index + 1}`,
    })))
    watch(covers, gallery.destroy, { flush: 'sync' })

    function renderContent() {
      if (videoCover.error) {
        return (
          <div class="flex flex-1 items-center justify-center">
            <ErrorStatusFeedback
              error={videoCover.error}
              title="视频封面加载失败"
              layout="compact"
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
        return <div class="skeleton h-full w-full rounded" />
      }

      if (!videoCover.isReady) {
        return null
      }

      return (
        <div class="flex h-full w-full overflow-hidden select-none">
          {covers.value.map((cover, index) => (
            <a
              key={cover.src}
              href={cover.src}
              class="aspect-video h-full cursor-zoom-in overflow-hidden no-underline transition-opacity ease-[var(--ui-ease-standard)] hover:opacity-90"
              onClick={withModifiers(event => gallery.open(covers.value, index, event.currentTarget), ['prevent', 'stop'])}
            >
              <img
                src={cover.src}
                alt={cover.alt}
                class="h-full w-full object-contain object-center align-top"
              />
            </a>
          ))}
        </div>
      )
    }

    return () => (
      <ModalHost service={modal}>
        <div ref={rootRef} class="h-24 w-full max-w-214 px-20 [content-visibility:auto]">
          <div class="bg-base-300 relative flex h-full items-center overflow-hidden rounded">{renderContent()}</div>
        </div>
      </ModalHost>
    )
  },
})
