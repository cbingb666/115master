import type { Share } from '@115master/drive115'
import type { PropType, SlotsType, VNodeChild } from 'vue'
import { Image } from '@115master/ui'
import { image as imageUtil } from '@115master/utils'
import { computed, defineComponent, shallowRef, watch } from 'vue'
import FileIcon from '@/components/FileIcon/FileIcon'
import { getFileImagePreview } from '@/utils/cache/fileImagePreviewUrls'
import { ErrorStatusFeedback } from '../ErrorStatusFeedback'
import FileKindIcon from './FileKindIcon'
import { getFileItemMediaRuntime } from './mediaRuntime'

export interface FileItemThumbnailParts {
  cover: VNodeChild
  status?: VNodeChild
}

const FileItemThumbnail = defineComponent({
  name: 'FileItemThumbnail',
  props: {
    data: {
      type: Object as PropType<Pick<Share.Entity.FilesItem, 'n' | 'u' | 'fc' | 'iv' | 'ico' | 'vdi'>>,
      required: true,
    },
    driveIcons: Boolean,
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
    hideUntranscodedError: {
      type: Boolean,
      default: false,
    },
  },
  slots: Object as SlotsType<{
    layout?: (parts: FileItemThumbnailParts) => VNodeChild
  }>,
  setup(props, { slots }) {
    const isNotTranscoded = (error: unknown) => getFileItemMediaRuntime()?.isVideoCoverNotTranscodedError(error) ?? false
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

    function renderCoverError(error: Error | string, inline: boolean) {
      return (
        <ErrorStatusFeedback
          error={error}
          title="视频封面加载失败"
          iconOnly={!inline}
          inlineLabel={inline ? (isNotTranscoded(error) ? '未转码' : '封面加载失败') : undefined}
          layout="compact"
          padded={false}
          detailLabel={inline ? '查看原因' : '查看视频封面加载错误'}
          retryLabel="重试加载"
          closeLabel="关闭"
          onRetry={retryVideoCover}
          class={!inline && `
            ui-z-raised absolute top-0 right-0 flex items-center justify-center rounded-full
            transition-transform ease-[var(--ui-ease-standard)] group-data-[view-type=card]:size-7
            group-data-[view-type=list]:size-5 motion-reduce:transition-none motion-safe:[&:is(button)]:hover:scale-105
          `}
          data-video-cover-error=""
          data-video-cover-error-overlay={inline ? undefined : ''}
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
          fallback={props.driveIcons ? () => renderFallback(true) : undefined}
          fit="cover"
          lazy
          draggable={false}
          {...imagePreview.value}
          {...{ onMousedown: props.onMouseDown }}
        />
      )
    }

    function renderFallback(fill = false) {
      if (!props.driveIcons)
        return <FileIcon data={props.data} fill={fill} onMouseDown={props.onMouseDown} />
      return <FileKindIcon data={props.data} fill={fill} {...{ onMousedown: props.onMouseDown }} />
    }

    function renderIconFallback(
      overlay: VNodeChild,
      containerAttrs: Record<string, unknown>,
      fallbackAttrs?: Record<string, unknown>,
    ) {
      return (
        <div
          class="relative flex h-full w-full items-center justify-center"
          {...containerAttrs}
        >
          <div
            class="group-data-[view-type=card]:aspect-square group-data-[view-type=card]:h-[61%] group-data-[view-type=list]:size-[var(--file-thumbnail-size,3.5rem)]"
            {...fallbackAttrs}
          >
            {renderFallback(true)}
          </div>
          {overlay}
        </div>
      )
    }

    function renderParts(inline: boolean): FileItemThumbnailParts {
      if (props.actressUrl) {
        return { cover: renderActressCover() }
      }

      if (props.isVideo && props.transcoding && !props.videoCover) {
        return { cover: renderIconFallback(null, {}) }
      }

      const error = coverError.value
      if (props.isVideo && error) {
        const hideNotTranscodedError = isNotTranscoded(error)
          && (props.hideUntranscodedError || props.selectMode)
        const feedback = hideNotTranscodedError ? undefined : renderCoverError(error, inline)
        return {
          cover: renderIconFallback(
            inline ? undefined : feedback,
            { 'data-video-cover-error-anchor': '' },
            { 'data-video-cover-error-fallback': '' },
          ),
          status: inline ? feedback : undefined,
        }
      }

      if (props.isVideo && (coverLoading.value || props.videoCover)) {
        return { cover: renderVideoCover() }
      }

      if (props.hasImagePreview) {
        return { cover: renderImageCover() }
      }

      return { cover: renderFallback() }
    }

    return () => {
      const layout = slots.layout
      const parts = renderParts(Boolean(layout))
      return layout ? layout(parts) : parts.cover
    }
  },
})

export default FileItemThumbnail
