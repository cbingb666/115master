import type { Share } from '@115master/drive115'
import type { MaybeElement } from '@vueuse/core'
import type { PropType, VNodeChild } from 'vue'
import type { FileDndSourceBindings, FileDndTargetBindings } from '../FileDnd'
import type { FileItemThumbnailParts } from './FileItemThumbnail'
import type { FileItemVideoPreviewHandle } from './FileItemVideoPreview'
import { Button, FileName } from '@115master/ui'
import { unrefElement } from '@vueuse/core'
import { computed, defineComponent, inject, onBeforeUnmount, shallowRef, watch, watchPostEffect } from 'vue'
import { routerKey } from 'vue-router'
import { router as applicationRouter } from '@/app/router'
import { fileListScrollingKey } from '@/components/FileList/scrolling'
import FilePathSummary from '@/components/FilePath/FilePathSummary'
import { ALL_FILES_LABEL } from '@/constants'
import { useActressAvatar } from '@/hooks/useActressAvatar'
import { isVideoCoverNotTranscodedError } from '@/hooks/useVideoCover'
import { I, Icon } from '@/icons'
import { prepareVideoIntent } from '@/pages/video/data/videoOpenIntent'
import { openVideoFromPreview } from '@/pages/video/data/videoPreviewHandoff'
import { isUntranscodedVideo } from '@/transcode'
import { getFilesItemId, getFilesItemParent, isNfoFile } from '@/utils/filesItem'
import { FileDndSource, FileDndTarget } from '../FileDnd'
import { Link } from '../Link'
import { appearance, cardMoreButtonHover, useFileItemHover } from './appearance'
import FileItemCheckbox from './FileItemCheckbox'
import FileItemContent from './FileItemContent'
import FileItemThumbnail from './FileItemThumbnail'
import FileItemVideoPreview from './FileItemVideoPreview'
import { useFileItem } from './useFileItem'
import './search.css'

const VIDEO_INTENT_DELAY = 100

const FileItem = defineComponent({
  name: 'FileItem',
  inheritAttrs: false,
  props: {
    viewType: {
      type: String as PropType<'card' | 'list'>,
      default: 'list',
    },
    data: {
      type: Object as PropType<Share.Entity.FilesItem>,
      required: true,
    },
    keyword: {
      type: String,
      default: '',
    },
    search: {
      type: Boolean,
      default: false,
    },
    location: {
      type: Object as PropType<{ name: string, path: string }>,
      default: undefined,
    },
    onVisible: Function as PropType<() => void>,
    index: {
      type: Number,
      default: 0,
    },
    setsize: {
      type: Number,
      default: 0,
    },
    pathSelect: {
      type: Boolean,
      default: false,
    },
    disabled: {
      type: Boolean,
      default: false,
    },
    selectMode: {
      type: Boolean,
      default: false,
    },
    checked: {
      type: Boolean,
      default: false,
    },
    dragging: {
      type: Boolean,
      default: false,
    },
    videoPreview: {
      type: Boolean,
      default: undefined,
    },
    videoPreviewScope: String,
    onClick: {
      type: Function as PropType<(event: MouseEvent) => void>,
      default: () => {},
    },
    onChecked: {
      type: Function as PropType<(checked: boolean) => void>,
      default: () => {},
    },
    /** 拖拽激活时惰性求值被拖项（自动勾选当前项后返回全集） */
    dragPayload: {
      type: Function as PropType<() => Share.Entity.FilesItem[]>,
      default: undefined,
    },
    onDragMove: {
      type: Function as PropType<(cid: string, items: Share.Entity.FilesItem[]) => void>,
      default: () => {},
    },
    onContextmenu: {
      type: Function as PropType<(event: MouseEvent) => void>,
      default: () => {},
    },
    onMore: {
      type: Function as PropType<(position: { x: number, y: number }) => void>,
      default: undefined,
    },
    menuOpen: {
      type: Boolean,
      default: false,
    },
    onPreview: {
      type: Function as PropType<(data: Share.Entity.FilesItem) => void>,
      default: () => {},
    },
    onNfoPreview: {
      type: Function as PropType<(data: Share.Entity.FileItem) => void>,
      default: undefined,
    },
    onSubtitlePreview: {
      type: Function as PropType<(data: Share.Entity.FilesItem) => void>,
      default: undefined,
    },
    onExtract: {
      type: Function as PropType<(data: Share.Entity.FilesItem) => void | Promise<void>>,
      default: undefined,
    },
    transcoding: {
      type: Boolean,
      default: false,
    },
    onAccelerate: {
      type: Function as PropType<(data: Share.Entity.FilesItem) => void | Promise<void>>,
      default: undefined,
    },
    /** 文件夹 CID（用于图片预览） */
    cid: {
      type: String,
      default: undefined,
    },
    /** 排序字段 */
    order: {
      type: String as PropType<Share.Base.Sorter['o']>,
      default: undefined,
    },
    /** 是否升序 */
    asc: {
      type: Number as PropType<Share.Base.Sorter['asc']>,
      default: undefined,
    },
  },
  setup: (props, { slots, attrs }) => {
    const router = inject(routerKey, applicationRouter)
    const scrolling = inject(fileListScrollingKey, undefined)
    const {
      itemRef,
      inViewport,
      isVideo,
      isFolder,
      link,
      actressUrl,
      hasVideoCover,
      isVideoCoverLoading,
      hasImagePreview,
      videoCoverResult,
      open,
    } = useFileItem({
      data: () => props.data,
      scrolling,
      cid: props.cid,
      order: props.order,
      asc: props.asc,
      onPreview: props.onPreview,
      onOpenVideo: (item) => {
        if (props.videoPreview !== undefined)
          prepareVideoIntent(item, 'open')
      },
      onNfoPreview: props.onNfoPreview,
      onSubtitlePreview: props.onSubtitlePreview,
      onExtract: props.onExtract,
    })
    const parent = computed(() => getFilesItemParent(props.data))
    const locationPath = computed(() => props.location?.path || (parent.value === '0' ? ALL_FILES_LABEL : undefined))
    const location = computed(() => locationPath.value ?? (parent.value ? '所在文件夹' : '所在目录未知'))
    const locationSegments = computed(() => location.value.split(' / '))
    const avatar = useActressAvatar(() => props.search && inViewport.value && parent.value && parent.value !== '0' ? props.location?.name : undefined)
    const failed = shallowRef<string>()
    const nfoAction = computed(() => !props.pathSelect && !!props.onNfoPreview && isNfoFile(props.data))
    const ItemAction = computed(() => props.pathSelect ? 'button' : Link)
    const actionProps = computed(() => {
      if (props.pathSelect)
        return { type: 'button' as const, disabled: props.disabled }
      if (nfoAction.value)
        return { 'role': 'button', 'tabindex': props.disabled ? -1 : 0, 'aria-disabled': props.disabled || undefined }
      return link.value
    })
    const previewHovered = shallowRef(false)
    const canHover = useFileItemHover()
    const videoPreviewRef = shallowRef<FileItemVideoPreviewHandle>()
    const hideCardActions = computed(() => props.viewType === 'card' && videoPreviewRef.value?.active === true)
    const hoverSelect = computed(() => props.viewType === 'list' && !props.pathSelect && canHover.value)
    const reserveCheckboxSpace = computed(() => props.viewType === 'list' && !props.pathSelect && (props.selectMode || hoverSelect.value))
    /** 滚动时不增删整屏的快览控件，停下再根据最新可见性更新。 */
    const previewControls = computed<boolean>((previous) => {
      if (!props.videoPreview || !isVideo.value || props.disabled || props.pathSelect || props.selectMode || props.dragging || props.menuOpen)
        return false
      return scrolling?.value ? !!previous : inViewport.value
    })
    const canPrefetch = computed(() => previewControls.value && !scrolling?.value)
    let intent: { type: 'pointer' | 'focus', timer: ReturnType<typeof setTimeout> } | undefined

    function cancelIntent(type?: 'pointer' | 'focus') {
      if (intent && (!type || intent.type === type)) {
        clearTimeout(intent.timer)
        intent = undefined
      }
    }

    function armIntent(type: 'pointer' | 'focus') {
      if (!canPrefetch.value || document.hidden || intent?.type === type)
        return
      cancelIntent()
      const timer = setTimeout(() => {
        if (canPrefetch.value && !document.hidden)
          prepareVideoIntent(props.data, 'hover')
      }, VIDEO_INTENT_DELAY)
      intent = { type, timer }
    }

    function handlePointerOver(event: PointerEvent) {
      if (event.pointerType === 'touch' || event.buttons)
        return
      if (event.target instanceof Element && event.target.closest('button, input, label, [data-file-tag], [data-video-preview-timeline]'))
        cancelIntent('pointer')
      else
        armIntent('pointer')
    }

    watch([canPrefetch, () => props.data.pc, () => props.videoPreviewScope], () => cancelIntent(), { flush: 'sync' })
    onBeforeUnmount(() => cancelIntent())

    // 可见性只切换动画样式，避免每次进出视口都重新渲染整张卡片。
    watchPostEffect(() => {
      if (itemRef.value)
        itemRef.value.dataset.inViewport = String(inViewport.value)
    })

    watch([inViewport, () => props.search, parent], ([visible, searching]) => {
      if (visible && searching)
        props.onVisible?.()
    }, { immediate: true })

    function handleClick(event: MouseEvent) {
      cancelIntent()
      if (props.disabled) {
        event.preventDefault()
        return
      }
      if (event.target instanceof Element && event.target.closest('[data-file-tag], button[data-video-cover-error]')) {
        event.preventDefault()
        return
      }
      if (!props.selectMode && !props.pathSelect && event.button === 0
        && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        const preview = videoPreviewRef.value?.takePlayback()
        if (preview) {
          event.preventDefault()
          void openVideoFromPreview(router, preview)
          return
        }
      }
      props.onClick(event)
    }

    function handleActionClick(event: MouseEvent) {
      event.preventDefault()
      handleClick(event)
    }

    function stopPropagation(event: Event): void {
      event.stopPropagation()
    }

    function renderTranscodeStatus(): VNodeChild {
      if (props.pathSelect || props.disabled || !isVideo.value || hasVideoCover.value)
        return undefined

      if (props.transcoding) {
        return (
          <span
            data-video-transcoding=""
            role="status"
            class={['text-primary inline-flex items-center gap-1.5 text-xs font-normal', !props.search && 'py-0.5']}
          >
            <Icon name={I.TRANSCODE} size="xs" class="shrink-0" aria-hidden="true" />
            加速中
          </span>
        )
      }

      if (
        !props.selectMode
        && props.onAccelerate
        && (isUntranscodedVideo(props.data) || isVideoCoverNotTranscodedError(videoCoverResult?.videoCover.error))
      ) {
        return (
          <button
            type="button"
            data-video-accelerate=""
            aria-label={`加速转码：${props.data.n}`}
            title="未转码，点击加速转码"
            class={[
              'hover:text-primary focus-visible:outline-primary inline-flex cursor-pointer items-center gap-1.5 rounded-sm text-xs font-normal transition-colors ease-[var(--ui-ease-standard)] focus:outline-none focus-visible:outline-2 motion-reduce:transition-none',
              props.search
                ? 'ui-text-muted'
                : 'text-base-content/75 py-0.5',
            ]}
            onPointerdown={stopPropagation}
            onMousedown={stopPropagation}
            onClick={(event: MouseEvent) => {
              event.preventDefault()
              event.stopPropagation()
              void props.onAccelerate?.(props.data)
            }}
          >
            <Icon name={I.TRANSCODE} size="xs" class="shrink-0" aria-hidden="true" />
            加速转码
          </button>
        )
      }

      return undefined
    }

    /** 触摸仅在多选态启用；路径选择模式保持禁用。 */
    function disabled(event: PointerEvent) {
      return props.pathSelect || (event.pointerType === 'touch' && !props.selectMode)
    }

    function more() {
      return props.onMore && (
        <div class={props.viewType === 'card' ? 'ui-z-cover absolute top-2 right-2' : props.search ? 'file-search-controls flex shrink-0 items-center justify-end' : 'flex w-11 shrink-0 items-center justify-end'}>
          <Button
            variant={props.viewType === 'card' ? 'solid' : 'ghost'}
            size={props.viewType === 'card' ? 'xs' : 'sm'}
            shape="circle"
            class={[
              'pointer-coarse:size-11',
              props.viewType === 'card' && cardMoreButtonHover,
              !props.menuOpen && '[@media(hover:hover)]:pointer-events-none [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:pointer-events-auto [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-has-[:focus-visible]:pointer-events-auto [@media(hover:hover)]:group-has-[:focus-visible]:opacity-100',
            ]}
            aria-label={`更多操作：${props.data.n}`}
            aria-haspopup="menu"
            aria-expanded={props.menuOpen}
            title="更多"
            onClick={(event: MouseEvent) => {
              event.stopPropagation()
              const button = event.currentTarget as HTMLElement
              button.focus({ preventScroll: true })
              const bounds = button.getBoundingClientRect()
              props.onMore?.({ x: bounds.left, y: bounds.bottom })
            }}
          >
            <Icon name={I.MORE} size="sm" aria-hidden="true" />
          </Button>
        </div>
      )
    }

    function filenameAction({ content }: { content: VNodeChild }) {
      return (
        <ItemAction.value
          class={[
            'focus-visible:outline-primary block w-fit max-w-full min-w-0 cursor-default group-data-[select-mode=true]:cursor-pointer focus:outline-none focus-visible:outline-2',
            props.search && 'file-search-link',
          ]}
          {...actionProps.value}
          draggable={false}
          onClickCapture={handleActionClick}
          onKeydown={(event: KeyboardEvent) => {
            if (nfoAction.value && !props.disabled && !event.repeat && (event.key === 'Enter' || event.key === ' ')) {
              event.preventDefault()
              if (event.currentTarget instanceof HTMLElement)
                event.currentTarget.click()
            }
          }}
          onFocus={(event: FocusEvent) => {
            if (event.target instanceof Element && event.target.matches(':focus-visible'))
              armIntent('focus')
          }}
          onBlur={() => cancelIntent('focus')}
        >
          {content}
        </ItemAction.value>
      )
    }

    function thumbnail(cover: VNodeChild) {
      return (
        <FileDndSource
          items={() => props.dragPayload?.() ?? [props.data]}
          disabled={disabled}
        >
          {{ default: ({ sourceProps }: { sourceProps: FileDndSourceBindings }) => {
            const coverAttrs = {
              class: [`
                  group-data-[view-type=card]:bg-base-content/10 flex items-center
                  justify-center group-data-[select-mode=true]:touch-none
                  group-data-[view-type=card]:relative group-data-[view-type=card]:aspect-video
                  group-data-[view-type=card]:w-full
                  group-data-[view-type=list]:relative
                  group-data-[view-type=list]:size-[var(--file-thumbnail-size,3.5rem)]
                `, !props.pathSelect && 'select-none', props.search && 'file-search-thumbnail'],
              onMousedown: stopPropagation,
              ...sourceProps,
            }
            const pickCode = props.data.pc
            if (props.videoPreview === undefined || props.viewType !== 'card' || !isVideo.value || !pickCode || props.pathSelect)
              return <span {...coverAttrs}>{cover}</span>

            return (
              <FileItemVideoPreview
                {...coverAttrs}
                ref={videoPreviewRef}
                pickCode={pickCode}
                filename={props.data.n}
                duration={props.data.play_long}
                hovered={previewHovered.value}
                scope={props.videoPreviewScope}
                enabled={previewControls.value}
              >
                {{ default: () => cover }}
              </FileItemVideoPreview>
            )
          } }}
        </FileDndSource>
      )
    }

    function renderWithThumbnail(render: (cover: VNodeChild, status: () => VNodeChild) => VNodeChild) {
      const thumbnailProps = {
        data: props.data,
        isFolder: isFolder.value,
        isVideo: isVideo.value,
        actressUrl: actressUrl.value,
        videoCover: hasVideoCover.value ? videoCoverResult?.videoCover.state[0] : undefined,
        videoCoverLoading: isVideoCoverLoading.value,
        videoCoverError: videoCoverResult?.videoCover.error,
        onVideoCoverRetry: videoCoverResult?.retry,
        hasImagePreview: hasImagePreview.value,
        onMouseDown: stopPropagation,
        transcoding: props.transcoding,
        selectMode: props.selectMode,
        hideUntranscodedError: Boolean(!props.pathSelect && !props.disabled && props.onAccelerate),
      }
      const custom = slots.thumbnail?.(thumbnailProps)
      if (custom || props.viewType !== 'card' || !thumbnailProps.isVideo || props.pathSelect)
        return render(thumbnail(custom ?? <FileItemThumbnail {...thumbnailProps} />), renderTranscodeStatus)

      return (
        <FileItemThumbnail {...thumbnailProps}>
          {{
            layout: ({ cover, status }: FileItemThumbnailParts) => render(thumbnail(cover), () => [renderTranscodeStatus(), status]),
          }}
        </FileItemThumbnail>
      )
    }

    return () => (
      <FileDndTarget
        cid={getFilesItemId(props.data)}
        disabled={!isFolder.value}
        onDrop={items => props.onDragMove?.(getFilesItemId(props.data), items)}
      >
        {{ default: ({ targetProps, hovering }: { targetProps: FileDndTargetBindings, hovering: boolean }) => (
          <div
            {...attrs}
            ref={(value) => {
              itemRef.value = (unrefElement(value as MaybeElement) as HTMLElement | null | undefined) ?? undefined
              targetProps.ref(value)
            }}
            class={[
              appearance,
              attrs.class,
              props.onMore && 'data-[view-type=card]:[&_[data-video-cover-error-overlay]]:top-auto data-[view-type=card]:[&_[data-video-cover-error-overlay]]:bottom-0',
              props.search && 'file-search-item',
            ]}
            data-checked={props.checked}
            data-dragging={props.dragging}
            data-dropzone={hovering}
            data-file-list-index={props.index}
            data-select-mode={props.selectMode}
            data-selection-space={reserveCheckboxSpace.value || undefined}
            data-stripe={props.index % 2 === 1 ? 'even' : 'odd'}
            data-view-type={props.viewType}
            aria-posinset={props.index + 1}
            aria-setsize={props.setsize || undefined}
            role="listitem"
            onPointerenter={(event) => {
              if (props.viewType === 'card' && canPrefetch.value && !event.buttons && event.pointerType !== 'touch')
                previewHovered.value = true
            }}
            onPointerdown={() => cancelIntent()}
            onPointerover={handlePointerOver}
            onPointerleave={(event) => {
              previewHovered.value = false
              cancelIntent('pointer')
              videoPreviewRef.value?.leave(event)
            }}
            onClick={(event) => {
              if (event.defaultPrevented)
                return
              if (event.target instanceof Element && event.target.closest('a, button, input, label, [data-video-preview-timeline]'))
                return
              handleClick(event)
            }}
            onContextmenu={props.onContextmenu}
          >
            {!props.pathSelect && !hideCardActions.value && (
              <FileItemCheckbox
                key={props.viewType}
                viewType={props.viewType}
                name={props.data.n}
                checked={props.checked}
                hoverSelect={hoverSelect.value}
                selectMode={props.selectMode}
                onChecked={props.onChecked}
                onEnter={open}
              />
            )}

            {renderWithThumbnail((cover, status) => props.search
              ? (
                  <>
                    {cover}
                    <FileItemContent
                      data={props.data}
                      keyword={props.keyword}
                      search
                      viewType={props.viewType}
                      pathSelect={props.pathSelect}
                    >
                      {{
                        name: filenameAction,
                        status,
                        location: () => (
                          parent.value
                            ? (
                                <Button
                                  variant="link"
                                  size="sm"
                                  aria-label={`打开所在文件夹：${props.data.n}`}
                                  title={locationPath.value ? `打开所在文件夹：${locationPath.value}` : '打开所在文件夹'}
                                  class="file-search-location ui-text-muted hover:text-primary focus-visible:text-primary active:text-primary min-w-0 justify-start gap-1.5 px-0 text-xs font-normal no-underline underline-offset-2 hover:underline"
                                  onClick={(event: MouseEvent) => {
                                    event.stopPropagation()
                                    void router.push(parent.value === '0' ? '/drive' : `/drive/${parent.value}`)
                                  }}
                                >
                                  {avatar.value && avatar.value !== failed.value && (
                                    <img
                                      src={avatar.value}
                                      alt=""
                                      aria-hidden="true"
                                      class="border-base-content/10 size-4 shrink-0 rounded-full border object-cover object-top"
                                      draggable={false}
                                      onError={(event) => {
                                        failed.value = (event.currentTarget as HTMLImageElement).getAttribute('src') ?? undefined
                                      }}
                                    />
                                  )}
                                  {props.viewType === 'card'
                                    ? <FileName name={props.location?.name || location.value} directory title={false} />
                                    : <FilePathSummary segments={locationSegments.value} title={false} />}
                                </Button>
                              )
                            : <FilePathSummary class="file-search-location ui-text-muted text-xs" segments={locationSegments.value} />
                        ),
                      }}
                    </FileItemContent>
                  </>
                )
              : (
                  <div
                    class={[
                      `
            focus-visible:outline-primary
            cursor-default
            group-data-[select-mode=true]:cursor-pointer group-data-[view-type=card]:flex
            group-data-[view-type=card]:min-w-0 group-data-[view-type=card]:flex-1
            group-data-[view-type=card]:flex-col group-data-[view-type=list]:flex
            group-data-[view-type=list]:min-w-0 group-data-[view-type=list]:flex-1
            group-data-[view-type=list]:items-center group-data-[view-type=list]:gap-2
            group-data-[view-type=list]:py-1
            focus:outline-none
            focus-visible:outline-2 @min-[42rem]/files:group-data-[view-type=list]:gap-4
          `,
                      props.viewType === 'list' && 'file-row-body motion-safe:transition-[padding-left] motion-safe:duration-300 motion-safe:ease-out',
                      reserveCheckboxSpace.value && 'pl-9',
                    ]}
                  >
                    {cover}

                    {/* 内容区域 */}
                    <FileItemContent
                      data={props.data}
                      keyword={props.keyword}
                      search={props.search}
                      viewType={props.viewType}
                      pathSelect={props.pathSelect}
                    >
                      {{
                        name: filenameAction,
                        status,
                      }}
                    </FileItemContent>
                  </div>
                ))}
            {!hideCardActions.value && more()}
          </div>
        ) }}
      </FileDndTarget>
    )
  },
})

export default FileItem
