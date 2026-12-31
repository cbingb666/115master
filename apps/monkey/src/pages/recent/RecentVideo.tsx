import type { Share } from '@115master/drive115'
import type { FileNamePart } from '@115master/ui'
import type { PropType, VNodeChild } from 'vue'
import type { RecentItem } from './model'
import type { useRecent } from './useRecent'
import type { FileBadgeTag } from '@/components/FileItem/FileItemBadges'
import type { GalleryRowData } from '@/components/FileItem/gallery'
import { Button, FileName } from '@115master/ui'
import { format } from '@115master/utils'
import { computed, defineComponent, ref, shallowRef } from 'vue'
import FileIcon from '@/components/FileIcon/FileIcon'
import { appearance, cardMoreButtonHover, useFileItemHover } from '@/components/FileItem/appearance'
import FileItemBadges from '@/components/FileItem/FileItemBadges'
import FileItemCheckbox from '@/components/FileItem/FileItemCheckbox'
import FileItemThumbnail from '@/components/FileItem/FileItemThumbnail'
import FileItemVideoPreview from '@/components/FileItem/FileItemVideoPreview'
import FileVideoProgress from '@/components/FileItem/FileVideoProgress'
import GalleryRow from '@/components/FileItem/GalleryRow'
import { useFileItemVideoCover, useFileItemVideoPreview } from '@/components/FileItem/useFileItemVideo'
import { I, Icon } from '@/icons'
import { normalizeFileScore } from '@/utils/fileScore'
import '@/components/FileItem/inAppMediaRuntime'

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

function highlightSlice(text: string, start: number, end: number, match: { start: number, end: number } | null) {
  if (!match || match.end <= start || match.start >= end)
    return text
  const from = Math.max(0, match.start - start)
  const to = Math.min(text.length, match.end - start)
  return (
    <>
      {text.slice(0, from)}
      <mark class="bg-primary/30 rounded-xs font-semibold text-[color-mix(in_oklab,var(--color-primary)_60%,var(--color-base-content))]">{text.slice(from, to)}</mark>
      {text.slice(to)}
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

export function recentGalleryFile(item: RecentItem): Share.Entity.FileItem {
  const available = !item.blocked && !item.unverifiedFile
  return {
    ...videoFile(item, available ? item.pickCode ?? '' : ''),
    fid: item.fid ?? `event:${item.eventId}`,
    pid: available ? item.parentId ?? '' : '',
    iv: available ? 1 : 0,
    s: item.fileSize ?? 0,
    score: 0,
    m: 0,
    current_time: (item.done ? item.duration : item.seconds) ?? 0,
    u: available ? item.cover ?? '' : '',
    ns: '',
    t: 0,
    tu: 0,
    is_top: 0,
  }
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
    gallery: Object as PropType<GalleryRowData>,
    galleryFile: Object as PropType<Share.Entity.FileItem>,
    item: { type: Object as PropType<RecentItem>, required: true },
    list: Boolean,
    keyword: String,
    checked: Boolean,
    selecting: Boolean,
    menuOpen: Boolean,
    busy: Boolean,
    href: String,
    resolvedTags: { type: Array as PropType<readonly FileBadgeTag[]>, default: () => [] },
    open: { type: Function as PropType<ReturnType<typeof useRecent>['open']>, required: true },
    onPick: { type: Function as PropType<(item: RecentItem, range: boolean) => void>, required: true },
    onMenu: { type: Function as PropType<(menu: VideoMenu) => void>, required: true },
    onTagClick: Function as PropType<(tagId: string) => void>,
  },
  setup(props) {
    const failed = ref<string>()
    const filename = shallowRef<HTMLElement>()
    const more = shallowRef<InstanceType<typeof Button>>()
    const canHover = useFileItemHover()
    const coverRef = shallowRef<{ visible: boolean }>()
    const video = computed(() => {
      const { item } = props
      return !item.blocked && (!props.gallery || !item.unverifiedFile) && item.pickCode ? videoFile(item, item.pickCode) : undefined
    })
    const { preview, previewProps, hideActions, pointerEvents, openEvents, cancelIntent } = useFileItemVideoPreview({
      data: () => video.value,
      card: () => !props.list && !props.gallery,
      gallery: () => !!props.gallery,
      enabled: () => !!props.previewScope && props.active && !props.busy && !props.list,
      selecting: () => props.selecting,
      menuOpen: () => props.menuOpen,
      scope: () => props.previewScope,
      visible: () => props.gallery ? !props.gallery.isPreviewPaused?.() : !!coverRef.value?.visible,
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
      const target = event.target instanceof Element ? event.target : undefined
      if (target?.closest('a.file-video-hit-area, a[data-recent-action="prompt"]'))
        event.preventDefault()
      if (props.busy || target?.closest('[data-video-cover-error], [data-file-tag]'))
        return
      if (target?.closest('[data-recent-action="select"]')) {
        if (target instanceof HTMLInputElement) {
          // input 不带 Shift，取消 click 又会让浏览器回滚勾选。范围选择只追加。
          shiftClick = event.shiftKey
          if (shiftClick)
            target.checked = true
        }
        return
      }
      if (props.selecting || event.shiftKey || event.ctrlKey || event.metaKey) {
        props.onPick(props.item, event.shiftKey)
        return
      }
      if (props.item.blocked || !filename.value)
        return
      const trigger = target?.closest<HTMLElement>('[data-recent-action="prompt"]') ?? filename.value
      trigger.focus({ preventScroll: true })
      cancelIntent()
      if (event.button === 0 && !event.altKey && preview.value?.active)
        return void props.open(props.item, 'prompt', trigger, preview.value.takePlayback)
      void props.open(props.item, 'prompt', trigger)
    }

    const href = computed(() => props.active && !props.selecting ? props.href : undefined)

    function hitArea() {
      return href.value && <a class="file-video-hit-area" href={href.value} tabindex={-1} aria-hidden="true" draggable={false} />
    }

    function openWithSpace(event: KeyboardEvent) {
      if (href.value && event.key === ' ' && event.currentTarget instanceof HTMLElement) {
        event.preventDefault()
        if (!event.repeat)
          event.currentTarget.click()
      }
    }

    function poster(content: VNodeChild) {
      const classes = [props.gallery ? 'gallery-cover' : 'recent-poster relative shrink-0 overflow-hidden', href.value && 'file-video-cover']
      if (!previewProps.value)
        return <div class={classes}>{content}</div>
      return (
        <FileItemVideoPreview ref={preview} gallery={!!props.gallery} onPreviewChange={props.gallery?.onPreviewChange} class={classes} fileId={props.item.fid} {...previewProps.value}>
          {{ default: () => content }}
        </FileItemVideoPreview>
      )
    }

    return () => {
      const { item, list, checked, selecting, resolvedTags } = props
      const { name, cover, duration, seconds, blocked, fileSize } = item
      const viewType = list ? 'list' : 'card'
      const hoverSelect = list && canHover.value
      const reserveCheckboxSpace = list && (selecting || hoverSelect)
      const time = format.dateTime(item.watchedAt)
      const watchedLabel = time ? `观看时间：${time}` : undefined
      const score = normalizeFileScore(item.score)
      const gallery = props.gallery
      const hasBadges = !blocked && (Boolean(item.starred) || score > 0 || resolvedTags.length > 0)
      const kw = props.keyword?.trim() ?? ''
      const matchIndex = kw ? name.toLowerCase().indexOf(kw.toLowerCase()) : -1
      const matchRange = matchIndex >= 0 ? { start: matchIndex, end: matchIndex + kw.length } : null
      const OpenAction = href.value ? 'a' : 'button'
      const action = href.value ? { href: href.value, draggable: false } : { type: 'button' as const, disabled: !!blocked }

      const posterNode = !gallery && poster(
        <>
          {video.value && (
            <RecentCover ref={coverRef} data={video.value} active={props.active} />
          )}
          <OpenAction
            class="absolute inset-0 flex items-center justify-center focus-visible:-outline-offset-2"
            aria-label={`打开 ${name}`}
            data-recent-action="prompt"
            {...openEvents}
            {...action}
            onKeydown={openWithSpace}
          >
            {!video.value && (props.active && !blocked && cover && failed.value !== cover
              ? <img key={cover} alt="" src={cover} loading="lazy" referrerpolicy="no-referrer" draggable={false} class="absolute inset-0 size-full object-cover" onError={() => failed.value = cover} />
              : blocked
                ? <Icon name={I.PREVIEW_OFF} size="custom" class="ui-text-muted size-9" aria-hidden="true" />
                : props.active && <FileIcon data={videoFile(item, '')} grab={false} />)}
          </OpenAction>
          {!blocked && <FileVideoProgress seconds={item.done ? duration : seconds} duration={duration} />}
        </>,
      )

      const titleNode = (
        <OpenAction
          ref={filename}
          class={[
            'recent-name text-base-content not-disabled:hover:text-primary block max-w-full min-w-0 text-left text-sm leading-5 focus-visible:-outline-offset-2',
            list ? 'w-fit' : 'w-full font-medium',
            href.value && 'file-video-name-link',
          ]}
          title={name}
          data-recent-action="prompt"
          {...openEvents}
          {...action}
          onKeydown={openWithSpace}
        >
          <FileName
            name={name}
            directory={false}
            title={false}
            lines={list ? 1 : 4}
            matchRange={matchRange}
            class={['text-sm', !list && 'font-medium']}
          >
            {({ text, start, end }: FileNamePart) => highlightSlice(text, start, end, matchRange)}
          </FileName>
        </OpenAction>
      )

      const badgesNode = hasBadges && (
        <span class="mt-1.5">
          <FileItemBadges
            viewType={viewType}
            starred={Boolean(item.starred)}
            score={score}
            tags={resolvedTags}
            interactiveTags={!selecting}
            onTagClick={tag => props.onTagClick?.(tag.id)}
          />
        </span>
      )

      const moreNode = (
        <div class={[
          list || gallery ? 'flex w-11 shrink-0 items-center justify-end' : 'ui-z-cover absolute top-2 right-2',
          href.value && 'pointer-events-none',
        ]}
        >
          <Button
            ref={more}
            variant={list || gallery ? 'ghost' : 'solid'}
            size={list || gallery ? 'sm' : 'xs'}
            shape="circle"
            class={['recent-more shrink-0 pointer-coarse:size-11', !list && !gallery && cardMoreButtonHover, hideActions.value && 'invisible', href.value && 'pointer-events-auto']}
            data-gallery-control={gallery ? 'more' : undefined}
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
        </div>
      )

      return (
        <article
          data-recent-event={item.eventId}
          data-view-type={gallery ? 'gallery' : viewType}
          data-checked={checked || props.menuOpen}
          data-select-mode={selecting}
          data-selection-space={reserveCheckboxSpace || undefined}
          data-video-linked={href.value ? '' : undefined}
          aria-label={name}
          data-ui-collection-selection-key={item.eventId}
          class={[
            'recent-item select-none',
            appearance,
            gallery && 'gallery-row',
            list && 'px-(--main-content-gutter)',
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
              viewType={gallery ? 'gallery' : viewType}
              name={name}
              checked={checked}
              disabled={props.busy}
              hoverSelect={hoverSelect}
              selectMode={selecting}
              onChecked={check}
              onEnter={() => props.onPick(item, false)}
            />
          )}
          {gallery && props.galleryFile
            ? (
                <GalleryRow history data={props.galleryFile} gallery={gallery} selectMode={selecting} checked={checked} onSelect={click}>
                  {{
                    cover: (content: VNodeChild) => poster(
                      <>
                        {content}
                        {!blocked && <FileVideoProgress seconds={item.done ? duration : seconds} duration={duration} />}
                        {hitArea()}
                      </>,
                    ),
                    name: ({ content }: { content: VNodeChild }) => (
                      <OpenAction ref={filename} class={['min-w-0 text-left', href.value && 'file-video-name-link']} data-gallery-name="" data-recent-action="prompt" {...openEvents} {...action} onKeydown={openWithSpace}>
                        {content}
                      </OpenAction>
                    ),
                    status: () => blocked ? <span>{blockedReason[blocked]}</span> : <span title={watchedLabel}>{time}</span>,
                    badges: () => badgesNode,
                  }}
                </GalleryRow>
              )
            : list
              ? (
                  <div
                    class={[
                      'file-row-body flex min-w-0 flex-1 items-center gap-2 py-1 motion-safe:transition-[padding-left] motion-safe:duration-300 motion-safe:ease-out @min-[42rem]/files:gap-4',
                      reserveCheckboxSpace && 'pl-9',
                    ]}
                  >
                    {posterNode}
                    <div class="recent-description flex min-w-0 flex-1 flex-col @min-[42rem]/files:flex-row @min-[42rem]/files:items-center @min-[42rem]/files:gap-4">
                      <div class="flex min-w-0 flex-1 flex-col">
                        <span class="relative flex min-w-0 flex-col text-left">
                          {titleNode}
                        </span>
                        {badgesNode}
                      </div>
                      <div class="recent-meta ui-text-muted flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs tabular-nums @min-[42rem]/files:grid @min-[42rem]/files:shrink-0 @min-[42rem]/files:grid-cols-[6rem_9rem] @min-[42rem]/files:gap-x-4 @min-[42rem]/files:text-sm">
                        {blocked
                          ? <span class="recent-reason text-right whitespace-nowrap @min-[42rem]/files:col-start-1">{blockedReason[blocked]}</span>
                          : !!fileSize && <span class="app-font-file-size shrink-0 text-right whitespace-nowrap @min-[42rem]/files:col-start-1">{format.fileSize(fileSize)}</span>}
                        <span title={watchedLabel} aria-label={watchedLabel} class="recent-time ui-font-time whitespace-nowrap @min-[42rem]/files:col-start-2 @min-[42rem]/files:w-full @min-[42rem]/files:text-right">
                          {time ? time.slice(-5) : '时间未知'}
                        </span>
                      </div>
                    </div>
                  </div>
                )
              : (
                  <>
                    {posterNode}
                    <div class="recent-description flex min-w-0 flex-1 flex-col p-3">
                      {titleNode}
                      {badgesNode}
                      <div class="recent-meta ui-text-muted mt-auto flex flex-col gap-1 pt-1.5 text-xs leading-[18px] tabular-nums">
                        {blocked && <span class="recent-reason text-xs">{blockedReason[blocked]}</span>}
                        <div class="recent-details flex min-w-0 flex-wrap items-center gap-x-3">
                          <span title={watchedLabel} aria-label={watchedLabel} class="recent-time ui-font-time whitespace-nowrap">
                            {time ? time.slice(-5) : '时间未知'}
                          </span>
                          {!blocked && !!fileSize && (
                            <span class="app-font-file-size ml-auto text-right whitespace-nowrap">{format.fileSize(fileSize)}</span>
                          )}
                        </div>
                      </div>
                    </div>
                  </>
                )}
          {hitArea()}
          {moreNode}
        </article>
      )
    }
  },
})
