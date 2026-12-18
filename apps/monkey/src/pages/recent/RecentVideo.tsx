import type { PropType, VNodeChild } from 'vue'
import type { RecentItem } from './model'
import type { useRecent } from './useRecent'
import { Button } from '@115master/ui'
import { format } from '@115master/utils'
import { computed, defineComponent, ref, shallowRef } from 'vue'
import FileIcon from '@/components/FileIcon/FileIcon'
import { appearance, cardMoreButtonHover, useFileItemHover } from '@/components/FileItem/appearance'
import FileItemCheckbox from '@/components/FileItem/FileItemCheckbox'
import FileItemThumbnail from '@/components/FileItem/FileItemThumbnail'
import FileItemVideoPreview from '@/components/FileItem/FileItemVideoPreview'
import FileVideoProgress from '@/components/FileItem/FileVideoProgress'
import { useFileItemVideoCover, useFileItemVideoPreview } from '@/components/FileItem/useFileItemVideo'
import { I, Icon } from '@/icons'

export const blockedReason = {
  trash: '已移入回收站',
  deleted: '已删除',
  denied: '无权访问',
  unlinked: '无法关联源文件',
}

export interface VideoMenu {
  item: RecentItem
  target: HTMLElement
  position?: { x: number, y: number }
}

function highlight(name: string, keyword: string) {
  const index = name.toLowerCase().indexOf(keyword.toLowerCase())
  if (!keyword || index < 0)
    return name
  return (
    <>
      {name.slice(0, index)}
      <mark class="bg-primary/15 text-primary">{name.slice(index, index + keyword.length)}</mark>
      {name.slice(index + keyword.length)}
    </>
  )
}

function videoFile(item: RecentItem, pickCode: string) {
  const dot = item.name.lastIndexOf('.')
  return {
    n: item.name,
    pc: pickCode,
    ico: dot > 0 ? item.name.slice(dot + 1) : '',
    sha: item.sha1 ?? '',
    play_long: item.duration ?? 0,
    fc: 1,
    iv: 1,
    u: '',
  } as const
}

const RecentCover = defineComponent({
  props: {
    data: { type: Object as PropType<ReturnType<typeof videoFile>>, required: true },
    active: Boolean,
  },
  setup(props, { expose }) {
    const { itemRef, inViewport, videoCoverProps } = useFileItemVideoCover(() => props.data, { active: () => props.active })
    expose({ visible: inViewport })
    return () => (
      <div ref={itemRef} class="pointer-events-none absolute inset-0">
        <FileItemThumbnail
          data={props.data}
          isVideo
          isFolder={false}
          hasImagePreview={false}
          {...videoCoverProps.value}
        />
      </div>
    )
  },
})

export default defineComponent({
  name: 'RecentVideo',
  props: {
    active: Boolean,
    previewScope: String,
    item: { type: Object as PropType<RecentItem>, required: true },
    list: Boolean,
    keyword: String,
    checked: Boolean,
    selecting: Boolean,
    menuOpen: Boolean,
    busy: Boolean,
    open: { type: Function as PropType<ReturnType<typeof useRecent>['open']>, required: true },
    onPick: { type: Function as PropType<(item: RecentItem, range: boolean) => void>, required: true },
    onMenu: { type: Function as PropType<(menu: VideoMenu) => void>, required: true },
  },
  setup(props) {
    const failed = ref<string>()
    const filename = shallowRef<HTMLButtonElement>()
    const more = shallowRef<InstanceType<typeof Button>>()
    const canHover = useFileItemHover()
    const coverRef = shallowRef<{ visible: boolean }>()
    const video = computed(() => {
      const { item } = props
      return !item.blocked && item.pickCode ? videoFile(item, item.pickCode) : undefined
    })
    const { preview, previewProps, hideActions, pointerEvents, openEvents, cancelIntent } = useFileItemVideoPreview({
      data: () => video.value,
      card: () => !props.list,
      enabled: () => !!props.previewScope && props.active && !props.busy && !props.list,
      selecting: () => props.selecting,
      menuOpen: () => props.menuOpen,
      scope: () => props.previewScope,
      visible: () => !!coverRef.value?.visible,
    })
    let shiftClick = false

    function check() {
      props.onPick(props.item, shiftClick)
      shiftClick = false
    }

    function showMenu(event: Event, position?: VideoMenu['position']) {
      event.preventDefault()
      const target = more.value?.$el
      if (!(target instanceof HTMLButtonElement) || props.busy)
        return
      if (!(event instanceof KeyboardEvent))
        target.focus({ preventScroll: true })
      props.onMenu({ item: props.item, target, position })
    }

    function click(event: MouseEvent) {
      if (props.busy || (event.target instanceof Element && event.target.closest('[data-video-cover-error]')))
        return
      if (event.target instanceof Element && event.target.closest('[data-recent-action="select"]')) {
        if (event.target instanceof HTMLInputElement) {
          // input 不带 Shift，取消 click 又会让浏览器回滚勾选。范围选择只追加。
          shiftClick = event.shiftKey
          if (shiftClick)
            event.target.checked = true
        }
        return
      }
      if (props.selecting || event.shiftKey || event.ctrlKey || event.metaKey) {
        props.onPick(props.item, event.shiftKey)
        return
      }
      if (props.item.blocked || !filename.value)
        return
      const button = event.target instanceof Element ? event.target.closest('button') : null
      const target = button ?? filename.value
      target.focus({ preventScroll: true })
      cancelIntent()
      if (event.button === 0 && !event.altKey && preview.value?.active)
        return void props.open(props.item, 'prompt', target, preview.value.takePlayback)
      void props.open(props.item, 'prompt', target)
    }

    function poster(content: VNodeChild) {
      const classes = 'recent-poster relative shrink-0 overflow-hidden'
      if (!previewProps.value)
        return <div class={classes}>{content}</div>
      return (
        <FileItemVideoPreview ref={preview} class={classes} fileId={props.item.fid} {...previewProps.value}>
          {{ default: () => content }}
        </FileItemVideoPreview>
      )
    }

    return () => {
      const { item, list, checked, selecting } = props
      const { name, cover, duration, seconds, blocked, fileSize } = item
      const viewType = list ? 'list' : 'card'
      const hoverSelect = list && canHover.value
      const time = format.dateTime(item.watchedAt)
      const watchedLabel = time ? `观看时间：${time}` : undefined
      return (
        <article
          data-recent-event={item.eventId}
          data-view-type={viewType}
          data-checked={checked || props.menuOpen}
          data-selection-space={(list && (selecting || hoverSelect)) || undefined}
          aria-label={name}
          data-ui-collection-selection-key={item.eventId}
          class={[
            'recent-item select-none',
            list ? appearance : 'group relative min-w-0',
            (!blocked || selecting) && 'cursor-pointer',
          ]}
          {...pointerEvents}
          onClick={click}
          onContextmenu={event => showMenu(event, { x: event.clientX, y: event.clientY })}
          onKeydown={(event) => {
            if (event.target instanceof HTMLElement && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
              const { left, bottom } = event.target.getBoundingClientRect()
              showMenu(event, { x: left, y: bottom })
            }
          }}
        >
          {!hideActions.value && (
            <FileItemCheckbox
              data-recent-action="select"
              viewType={viewType}
              name={name}
              checked={checked}
              disabled={props.busy}
              hoverSelect={hoverSelect}
              selectMode={selecting}
              onChecked={check}
              onEnter={() => props.onPick(item, false)}
            />
          )}
          {poster(
            <>
              {video.value && (
                <RecentCover ref={coverRef} data={video.value} active={props.active} />
              )}
              <button
                class="absolute inset-0 flex items-center justify-center focus-visible:-outline-offset-2"
                aria-label={`打开 ${name}`}
                data-recent-action="prompt"
                {...openEvents}
                type="button"
                disabled={!!blocked}
              >
                {!video.value && (props.active && !blocked && cover && failed.value !== cover
                  ? <img key={cover} alt="" src={cover} loading="lazy" referrerpolicy="no-referrer" draggable={false} class="absolute inset-0 size-full object-cover" onError={() => failed.value = cover} />
                  : blocked
                    ? <Icon name={I.PREVIEW_OFF} size="custom" class="ui-text-muted size-9" aria-hidden="true" />
                    : props.active && <FileIcon data={videoFile(item, '')} grab={false} />)}
              </button>
              {!blocked && <FileVideoProgress seconds={item.done ? duration : seconds} duration={duration} />}
            </>,
          )}
          <div class="recent-description flex min-w-0 flex-1">
            <button
              ref={filename}
              class="recent-name enabled:hover:text-primary min-w-0 text-left text-sm leading-5 focus-visible:-outline-offset-2"
              type="button"
              title={name}
              disabled={!!blocked}
              data-recent-action="prompt"
              {...openEvents}
            >
              {highlight(name, props.keyword ?? '')}
            </button>
            <div class="recent-meta ui-text-muted text-xs leading-[18px] tabular-nums">
              {blocked && <span class="recent-reason text-xs">{blockedReason[blocked]}</span>}
              <div class="recent-details flex min-w-0 flex-wrap items-center gap-x-3">
                {!blocked && !!fileSize && (
                  <span class="app-font-file-size text-right whitespace-nowrap">{format.fileSize(fileSize)}</span>
                )}
                <span title={watchedLabel} aria-label={watchedLabel} class="recent-time ui-font-time whitespace-nowrap">
                  {time ? time.slice(-5) : '时间未知'}
                </span>
              </div>
            </div>
          </div>
          <Button
            ref={more}
            variant={list ? 'ghost' : 'solid'}
            size="xs"
            shape="circle"
            class={['recent-more shrink-0 pointer-coarse:size-11', !list && cardMoreButtonHover, hideActions.value && 'invisible']}
            data-recent-action="more"
            aria-label={`更多操作：${name}`}
            aria-haspopup="menu"
            aria-expanded={props.menuOpen}
            title="更多"
            onClick={(event: MouseEvent) => {
              event.stopPropagation()
              showMenu(event)
            }}
          >
            <Icon name={I.MORE} size="sm" aria-hidden="true" />
          </Button>
        </article>
      )
    }
  },
})
