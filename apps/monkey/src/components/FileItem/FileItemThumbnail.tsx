import type { Share } from '@115master/drive115'
import type { PropType } from 'vue'
import { Image } from '@115master/ui'
import { image as imageUtil } from '@115master/utils'
import { computed, defineComponent, shallowRef, watch } from 'vue'
import FileIcon from '@/components/FileIcon/FileIcon'
import { isVideoCoverNotTranscodedError } from '@/hooks/useVideoCover'
import { I, Icon } from '@/icons'
import { getFileImagePreview } from '@/utils/cache/fileImagePreviewUrls'
import { ErrorStatusFeedback } from '../ErrorStatusFeedback'

const FileItemThumbnail = defineComponent({
  name: 'FileItemThumbnail',
  props: {
    data: {
      type: Object as PropType<Share.Entity.FilesItem>,
      required: true,
    },
    isFolder: {
      type: Boolean,
      required: true,
    },
    isVideo: {
      type: Boolean,
      required: true,
    },
    actressUrl: {
      type: String,
      default: undefined,
    },
    videoCover: {
      type: Object as PropType<{
        img: string
        width: number
        height: number
        displayed?: boolean
        markDisplayed?: () => void
      }>,
      default: undefined,
    },
    videoCoverLoading: {
      type: Boolean,
      default: false,
    },
    videoCoverError: {
      type: [Object, String] as PropType<Error | string>,
      default: undefined,
    },
    onVideoCoverRetry: {
      type: Function as PropType<() => void | Promise<void>>,
      default: undefined,
    },
    hasImagePreview: {
      type: Boolean,
      required: true,
    },
    onMouseDown: {
      type: Function as PropType<(e: MouseEvent) => void>,
      default: undefined,
    },
    transcoding: {
      type: Boolean,
      default: false,
    },
    selectMode: {
      type: Boolean,
      default: false,
    },
    onAccelerate: {
      type: Function as PropType<(item: Share.Entity.FilesItem) => void | Promise<void>>,
      default: undefined,
    },
  },
  setup(props) {
    const imageReady = shallowRef(props.videoCover?.displayed ?? false)
    const imageError = shallowRef<Error | string>()
    const imagePreview = computed(() => getFileImagePreview(props.data.u))
    const coverError = computed(() => imageError.value ?? props.videoCoverError)
    const coverLoading = computed(() =>
      props.isVideo
      && !coverError.value
      && !imageReady.value
      && (props.videoCoverLoading || !!props.videoCover),
    )

    watch(() => props.videoCover?.img, () => {
      imageReady.value = props.videoCover?.displayed ?? false
      imageError.value = undefined
    })

    function renderActressCover() {
      return (
        <Image
          class="
            group-data-[view-type=card]:border-base-content/5
            group-data-[view-type=list]:border-base-content/10
            aspect-square cursor-grab rounded-full
            group-data-[view-type=card]:absolute group-data-[view-type=card]:h-[61%]!
            group-data-[view-type=card]:rounded-full
            group-data-[view-type=card]:border-3 group-data-[view-type=list]:size-[calc(var(--file-thumbnail-size,3.5rem)_-_0.25rem)]
            group-data-[view-type=list]:border
          "
          imgClass="object-top"
          src={props.actressUrl ?? ''}
          fit="cover"
          draggable={false}
          {...{ onMousedown: props.onMouseDown }}
        />
      )
    }

    function renderVideoCover() {
      const cover = props.videoCover
      return (
        <div
          class={[
            `
              absolute inset-0 m-auto h-full w-full
              cursor-grab overflow-hidden bg-clip-padding
              group-data-[view-type=card]:overflow-hidden
              group-data-[view-type=list]:rounded-md
            `,
            !coverLoading.value && 'group-data-[view-type=list]:bg-base-content/10',
          ]}
          aria-busy={coverLoading.value ? 'true' : undefined}
          data-video-cover=""
          onMousedown={props.onMouseDown}
        >
          {cover && (
            <img
              key={cover.img}
              class={[
                'block h-full w-full object-cover transition-[opacity,scale] duration-300 ease-[var(--ui-ease-move)] group-data-[view-type=card]:data-[portrait=true]:object-contain motion-safe:group-data-[view-type=card]:group-hover:scale-105 motion-reduce:transition-opacity',
                imageReady.value ? 'opacity-100' : 'opacity-0',
              ]}
              src={cover.img}
              alt={`${props.data.n} 视频封面`}
              draggable={false}
              data-portrait={imageUtil.isPortrait(cover.width, cover.height)}
              onLoad={() => {
                if (cover.img === props.videoCover?.img) {
                  imageReady.value = true
                  cover.markDisplayed?.()
                }
              }}
              onError={() => {
                if (cover.img === props.videoCover?.img)
                  imageError.value = new Error('视频封面图片加载失败')
              }}
            />
          )}
          {coverLoading.value && (
            <div
              aria-hidden="true"
              class="skeleton ui-z-cover absolute inset-0 h-full w-full rounded-[inherit]"
              data-video-cover-skeleton=""
            />
          )}
        </div>
      )
    }

    function retryVideoCover() {
      imageReady.value = false
      imageError.value = undefined
      return props.onVideoCoverRetry?.()
    }

    function renderCoverError() {
      const error = coverError.value

      if (!error)
        return null

      return (
        <ErrorStatusFeedback
          error={error}
          title="视频封面加载失败"
          iconOnly
          layout="compact"
          padded={false}
          detailLabel="查看视频封面加载错误"
          retryLabel="重试加载"
          closeLabel="关闭"
          onRetry={retryVideoCover}
          class="
            ui-z-raised absolute top-0 right-0 flex items-center justify-center rounded-full
            transition-transform ease-[var(--ui-ease-standard)] group-data-[view-type=card]:size-7
            group-data-[view-type=list]:size-5 motion-reduce:transition-none motion-safe:[&:is(button)]:hover:scale-105
          "
          data-video-cover-error=""
        />
      )
    }

    function renderImageCover() {
      const src = props.data.u
      return (
        <Image
          key={src}
          class="
            group-data-[view-type=list]:ring-base-content/10 cursor-grab
            group-data-[view-type=card]:relative
            group-data-[view-type=card]:aspect-square group-data-[view-type=card]:h-[70%]
            group-data-[view-type=card]:rounded-md
            group-data-[view-type=card]:transition-all group-data-[view-type=card]:ease-[var(--ui-ease-move)] group-data-[view-type=list]:size-[var(--file-thumbnail-size,3.5rem)]
            group-data-[view-type=list]:rounded-sm
            group-data-[view-type=list]:ring-1
          "
          imgClass="group-data-[view-type=card]:object-contain"
          src={src}
          fit="cover"
          lazy
          draggable={false}
          {...imagePreview.value}
          {...{ onMousedown: props.onMouseDown }}
        />
      )
    }

    function renderFallback(fill = false) {
      return <FileIcon data={props.data} fill={fill} onMouseDown={props.onMouseDown} />
    }

    function renderIconFallback(
      overlay: ReturnType<typeof renderCoverError>,
      containerAttrs: Record<string, unknown>,
      fallbackAttrs?: Record<string, unknown>,
      lifted = false,
    ) {
      return (
        <div
          class="relative flex h-full w-full items-center justify-center"
          {...containerAttrs}
        >
          <div
            class={[
              'group-data-[view-type=card]:aspect-square group-data-[view-type=list]:size-[var(--file-thumbnail-size,3.5rem)]',
              lifted
                ? 'group-data-[view-type=card]:h-[52%] group-data-[view-type=card]:-translate-y-2'
                : 'group-data-[view-type=card]:h-[61%]',
            ]}
            {...fallbackAttrs}
          >
            {renderFallback(true)}
          </div>
          {overlay}
        </div>
      )
    }

    function stopPointer(event: Event) {
      event.stopPropagation()
    }

    function renderTranscodingFallback() {
      return renderIconFallback(
        (
          <span
            data-video-transcoding=""
            role="status"
            aria-label="正在云端加速转码"
            class="
              ui-z-raised bg-base-100/85 border-primary/28
              pointer-events-none absolute right-2 bottom-2 inline-flex items-center gap-1.5 rounded-full border
              px-2.5 py-1 text-[11px] font-medium
              text-[color-mix(in_oklab,var(--color-primary)_78%,var(--color-base-content))]
              shadow-xs backdrop-blur-xs
              group-data-[view-type=list]:hidden
            "
          >
            <span class="bg-primary size-1.5 rounded-full motion-safe:animate-pulse" aria-hidden="true" />
            <span>加速中</span>
          </span>
        ),
        {},
        undefined,
        true,
      )
    }

    function renderUntranscodedAccelerateFallback() {
      return renderIconFallback(
        (
          <button
            type="button"
            data-video-cover-accelerate=""
            aria-label={`加速转码：${props.data.n}`}
            title="未转码，点击加速转码"
            class="
              group/accel ui-z-raised bg-base-100/85 border-base-content/12 text-base-content
              hover:bg-primary hover:border-primary hover:text-primary-content
              group-hover:bg-primary group-hover:border-primary group-hover:text-primary-content
              focus-visible:outline-primary absolute right-2 bottom-2 inline-flex cursor-pointer items-center justify-center
              gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium shadow-xs backdrop-blur-xs
              transition-colors ease-[var(--ui-ease-standard)]
              group-data-[view-type=list]:hidden
              focus:outline-none focus-visible:outline-2 motion-reduce:transition-none
            "
            onPointerdown={stopPointer}
            onMousedown={stopPointer}
            onClick={(event: MouseEvent) => {
              event.preventDefault()
              event.stopPropagation()
              void props.onAccelerate?.(props.data)
            }}
          >
            <Icon
              name={I.TRANSCODE}
              size="xs"
              class="group-hover:text-primary-content group-hover/accel:text-primary-content shrink-0 text-[color-mix(in_oklab,var(--color-warning)_56%,var(--color-base-content))]"
              aria-hidden="true"
            />
            <span class="group-hover:hidden group-hover/accel:hidden">未转码</span>
            <span class="hidden group-hover:inline group-hover/accel:inline">加速转码</span>
          </button>
        ),
        { 'data-video-cover-error-anchor': '' },
        { 'data-video-cover-error-fallback': '' },
        true,
      )
    }

    return () => {
      if (props.actressUrl) {
        return renderActressCover()
      }

      if (props.isVideo && props.transcoding && !props.videoCover) {
        return renderTranscodingFallback()
      }

      if (props.isVideo && coverError.value) {
        if (isVideoCoverNotTranscodedError(coverError.value)) {
          if (props.onAccelerate)
            return renderUntranscodedAccelerateFallback()
          if (props.selectMode) {
            return renderIconFallback(
              null,
              { 'data-video-cover-error-anchor': '' },
              { 'data-video-cover-error-fallback': '' },
            )
          }
        }
        return renderIconFallback(
          renderCoverError(),
          { 'data-video-cover-error-anchor': '' },
          { 'data-video-cover-error-fallback': '' },
        )
      }

      if (props.isVideo && (coverLoading.value || props.videoCover)) {
        return renderVideoCover()
      }

      if (props.hasImagePreview) {
        return renderImageCover()
      }

      return renderFallback()
    }
  },
})

export default FileItemThumbnail
