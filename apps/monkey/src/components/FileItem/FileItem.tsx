import type { Share } from '@115master/drive115'
import type { MaybeElement } from '@vueuse/core'
import type { PropType } from 'vue'
import type { FileDndSourceBindings, FileDndTargetBindings } from '../FileDnd'
import { Button } from '@115master/ui'
import { unrefElement } from '@vueuse/core'
import { defineComponent, withModifiers } from 'vue'
import { useViewportVisibility } from '@/hooks/useViewportVisibility'
import { I, Icon } from '@/icons'
import { getFilesItemId } from '@/utils/filesItem'
import { FileDndSource, FileDndTarget } from '../FileDnd'
import { Link } from '../Link'
import { appearance } from './appearance'
import FileItemCheckbox from './FileItemCheckbox'
import FileItemContent from './FileItemContent'
import FileItemThumbnail from './FileItemThumbnail'
import { useFileItem } from './useFileItem'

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
    onExtract: {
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
    const {
      itemRef,
      isVideo,
      isFolder,
      link,
      hasActressCover,
      hasVideoCover,
      isVideoCoverLoading,
      hasImagePreview,
      actressAsyncState,
      videoCoverResult,
      open,
    } = useFileItem({
      data: () => props.data,
      cid: props.cid,
      order: props.order,
      asc: props.asc,
      onPreview: props.onPreview,
      onExtract: props.onExtract,
    })
    const inViewport = useViewportVisibility(itemRef)

    function handleClick(event: Event) {
      if (event.target instanceof Element && event.target.closest('[data-file-tag], [data-video-cover-error-action]')) {
        event.preventDefault()
        return
      }
      props.onClick(event as MouseEvent)
    }

    function handleMouseDown(e: MouseEvent) {
      e.stopPropagation()
    }

    /** 触摸仅在多选态启用；路径选择模式保持禁用。 */
    function disabled(event: PointerEvent) {
      return props.pathSelect || (event.pointerType === 'touch' && !props.selectMode)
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
              props.onMore && 'data-[view-type=card]:[&_[data-video-cover-error-action]]:top-auto data-[view-type=card]:[&_[data-video-cover-error-action]]:bottom-0',
            ]}
            data-checked={props.checked}
            data-dragging={props.dragging}
            data-dropzone={hovering}
            data-file-list-index={props.index}
            data-in-viewport={inViewport.value}
            data-select-mode={props.selectMode}
            data-stripe={props.index % 2 === 1 ? 'even' : 'odd'}
            data-view-type={props.viewType}
            aria-posinset={props.index + 1}
            aria-setsize={props.setsize || undefined}
            role="listitem"
            onContextmenu={event => props.onContextmenu(event)}
          >
            {/* 复选框 */}
            <FileItemCheckbox
              key={props.viewType}
              viewType={props.viewType}
              name={props.data.n}
              checked={props.checked}
              animate={inViewport.value}
              pathSelect={props.pathSelect}
              selectMode={props.selectMode}
              onChecked={props.onChecked}
              onEnter={open}
            />

            {/* 链接区域 */}
            <Link
              class={[
                `
            focus-visible:outline-primary
            cursor-default
            group-data-[select-mode=true]:cursor-pointer group-data-[view-type=card]:flex
            group-data-[view-type=card]:min-w-0 group-data-[view-type=card]:flex-1
            group-data-[view-type=card]:flex-col group-data-[view-type=list]:flex
            group-data-[view-type=list]:min-w-0 group-data-[view-type=list]:flex-1
            group-data-[view-type=list]:items-center group-data-[view-type=list]:gap-3
            group-data-[view-type=list]:py-1
            focus:outline-none focus-visible:outline-2
          `,
                inViewport.value
                  ? 'group-data-[view-type=list]:transition-[padding-left] group-data-[view-type=list]:duration-300 group-data-[view-type=list]:ease-out motion-reduce:transition-none'
                  : '',
                props.selectMode && props.viewType === 'list' ? 'pl-9' : '',
              ]}
              {...link.value}
              draggable={false}
              onClickCapture={withModifiers(handleClick, ['prevent'])}
            >
              {/* 缩略图容器 */}
              <FileDndSource
                items={() => props.dragPayload?.() ?? [props.data]}
                disabled={disabled}
              >
                {{ default: ({ sourceProps }: { sourceProps: FileDndSourceBindings }) => (
                  <span
                    class="
                  group-data-[view-type=card]:bg-base-content/10 flex items-center
                  justify-center group-data-[select-mode=true]:touch-none
                  group-data-[view-type=card]:relative group-data-[view-type=card]:aspect-video
                  group-data-[view-type=card]:w-full
                  group-data-[view-type=card]:rounded-lg group-data-[view-type=list]:relative
                  group-data-[view-type=list]:size-14
                "
                    onMousedown={handleMouseDown}
                    {...sourceProps}
                  >
                    {slots.thumbnail?.({
                      data: props.data,
                      isFolder: isFolder.value,
                      isVideo: isVideo.value,
                      actressUrl: hasActressCover.value ? actressAsyncState.state.value?.url : undefined,
                      videoCover: hasVideoCover.value ? videoCoverResult?.videoCover.state[0] : undefined,
                      videoCoverLoading: isVideoCoverLoading.value,
                      videoCoverError: videoCoverResult?.videoCover.error,
                      onVideoCoverRetry: videoCoverResult?.retry,
                      hasImagePreview: hasImagePreview.value,
                      onMouseDown: handleMouseDown,
                    }) ?? (
                      <FileItemThumbnail
                        data={props.data}
                        isFolder={isFolder.value}
                        isVideo={isVideo.value}
                        actressUrl={hasActressCover.value ? actressAsyncState.state.value?.url : undefined}
                        videoCover={hasVideoCover.value ? videoCoverResult?.videoCover.state[0] : undefined}
                        videoCoverLoading={isVideoCoverLoading.value}
                        videoCoverError={videoCoverResult?.videoCover.error}
                        onVideoCoverRetry={videoCoverResult?.retry}
                        hasImagePreview={hasImagePreview.value}
                        onMouseDown={handleMouseDown}
                      />
                    )}
                  </span>
                ) }}
              </FileDndSource>

              {/* 内容区域 */}
              <FileItemContent
                data={props.data}
                keyword={props.keyword}
                pathSelect={props.pathSelect}
              />
            </Link>
            {props.onMore && (
              <div class={props.viewType === 'card' ? 'ui-z-cover absolute top-2 right-2' : 'flex w-11 shrink-0 items-center justify-end pl-2'}>
                <Button
                  variant={props.viewType === 'card' ? 'solid' : 'ghost'}
                  size={props.viewType === 'card' ? 'xs' : 'sm'}
                  shape="circle"
                  class={!props.menuOpen && '[@media(hover:hover)]:pointer-events-none [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:pointer-events-auto [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-has-[:focus-visible]:pointer-events-auto [@media(hover:hover)]:group-has-[:focus-visible]:opacity-100'}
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
            )}
          </div>
        ) }}
      </FileDndTarget>
    )
  },
})

export default FileItem
