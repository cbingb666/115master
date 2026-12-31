import type { ActionMenuGroup } from '@115master/ui'
import type { PropType } from 'vue'
import type { RecentItem } from './model'
import type { VideoMenu } from './RecentVideo'
import type { DriveEntry } from '@/app/driveHistory'
import type { FileBadgeTag } from '@/components/FileItem/FileItemBadges'
import type { FileListViewportHandle } from '@/components/FileList/FileListViewport'
import { ActionMenu, Button, Dialog, Empty, FloatingDock, Loading, Pagination, SelectionHeader, StatusFeedback, useCollectionSelection, useModalMonitor } from '@115master/ui'
import { format } from '@115master/utils'
import { onLongPress, useEventListener, useResizeObserver } from '@vueuse/core'
import { computed, defineComponent, h, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useSpaceReady } from '@/app/spaceReady'
import FileListSkeleton from '@/components/FileList/FileListSkeleton'
import FileListViewport from '@/components/FileList/FileListViewport'
import FileRatingIcon from '@/components/FileRating/FileRatingIcon'
import LocationCapsule from '@/components/LocationCapsule/LocationCapsule'
import { Main } from '@/components/Main'
import { PAGINATION_LABELS, PAGINATION_PAGE_SIZE_OPTIONS } from '@/constants'
import { useGalleryDirectory } from '@/gallery/useGalleryDirectory'
import { useGalleryRows } from '@/gallery/useGalleryRows'
import { useAppCompact } from '@/hooks/useAppCompact'
import { useFixedHeaderHeight } from '@/hooks/useFixedHeaderHeight'
import { useRestoreDriveScroll } from '@/hooks/useRestoreDriveScroll'
import { I, Icon } from '@/icons'
import { useTagStore } from '@/store/tagList'
import { actionIcon } from '@/utils/action'
import { normalizeFileScore } from '@/utils/fileScore'
import { canDeleteHistory, canDeleteRecent } from './model'
import RecentToolbar from './RecentToolbar'
import RecentVideo, { blockedReason, recentGalleryFile } from './RecentVideo'
import { useRecent } from './useRecent'
import '../drive/drive.css'
import './recent.css'

export default defineComponent({
  name: 'RecentPage',
  props: {
    entry: { type: Object as PropType<DriveEntry>, required: true },
  },
  setup(props) {
    const recent = useRecent(props.entry)
    const { groups, view, page, size, total, loading, refreshing, checking, restoring, busy, error, moreError, retryable, filtered, notice } = recent
    const router = useRouter()
    const tagStore = useTagStore()
    const compact = useAppCompact()
    const modal = useModalMonitor()
    const header = shallowRef<HTMLElement>()
    const scroll = shallowRef<HTMLElement>()
    const viewport = shallowRef<FileListViewportHandle>()
    const getScrollElement = () => scroll.value
    const active = computed(() => props.entry.active.value && !restoring.value)
    useSpaceReady(() => active.value && !loading.value && !checking.value && !error.value)
    const blankMenu = shallowRef<{ x: number, y: number }>()
    const menu = shallowRef<VideoMenu>()
    const info = shallowRef<VideoMenu>()
    const items = computed(() => groups.value.flatMap(group => group.items))
    const tagMap = computed(() => new Map(
      tagStore.tags
        .filter(tag => !tagStore.deletedIds.has(tag.id))
        .map(tag => [tag.id, tag]),
    ))
    let tagLoadAttempted = false
    watch([active, items], () => {
      if (!active.value || tagStore.loading || tagLoadAttempted)
        return
      const hasMissingTag = items.value.some(item =>
        !item.blocked && item.tags.some(id => !tagStore.deletedIds.has(id) && !tagMap.value.has(id)),
      )
      if (hasMissingTag) {
        tagLoadAttempted = true
        void tagStore.load()
      }
    }, { immediate: true })
    const emptyTags: readonly FileBadgeTag[] = []
    const itemTags = computed(() => {
      const map = new Map<string, readonly FileBadgeTag[]>()
      for (const item of items.value) {
        if (item.blocked || !item.tags.length)
          continue
        const resolved = item.tags.flatMap((id) => {
          const tag = tagMap.value.get(id)
          return tag ? [tag] : []
        })
        if (resolved.length)
          map.set(item.eventId, resolved)
      }
      return map
    })
    function selectTag(id: string) {
      recent.tags.value = [id]
    }
    const groupSizes = computed(() => groups.value.map(group => group.items.length))
    const itemKey = (item: RecentItem) => item.eventId
    const pinnedIndex = computed(() => {
      const item = recent.restoreItem.value
      const index = item && items.value.indexOf(item)
      return index === -1 ? undefined : index
    })
    const estimateCardHeight = (width: number) => Math.ceil(width * 9 / 16 + 72)
    const selected = ref(new Set<string>())
    const selectedItems = computed(() => items.value.filter(item => selected.value.has(item.eventId)))
    const selection = useCollectionSelection<RecentItem>({
      items: () => items.value,
      key: itemKey,
      queryKeysInRect: rect => viewport.value?.queryKeysInRect(rect),
      container: () => active.value && !modal.active.value && !error.value && !loading.value && !busy.value ? scroll.value : undefined,
      selection: {
        has: item => selected.value.has(item.eventId),
        set: (item, checked) => checked ? selected.value.add(item.eventId) : selected.value.delete(item.eventId),
        clear: () => selected.value.clear(),
        size: () => selected.value.size,
      },
      onActivate: () => {},
    })
    /** 多选工具栏较矮，保留进入多选前的内容起点。 */
    const height = useFixedHeaderHeight(header, () => props.entry.active.value && !selection.active.value)
    useRestoreDriveScroll({
      entry: () => props.entry,
      active: () => active.value,
      ready: () => !loading.value && !checking.value && !error.value && items.value.length > 0,
      scroll: () => scroll.value,
      disabled: () => Boolean(recent.restoreItem.value),
    })
    const locked = computed(() => !active.value || loading.value || refreshing.value || checking.value || busy.value)
    const filmOpen = ref(false)
    const files = computed(() => view.value === 'gallery' ? items.value.map(recentGalleryFile) : [])
    const list = {
      get active() { return active.value && !checking.value && retryable.value && !error.value },
      get loading() { return loading.value },
      get items() { return files.value },
      get total() { return total.value },
      nav: { area: 'recent', cid: '' },
      get query() { return { keyword: recent.keyword.value } },
    }
    const gallery = useGalleryDirectory(list, recent.accountId, view, () => !!(busy.value || refreshing.value || selection.active.value || (modal.active.value && !filmOpen.value) || menu.value || blankMenu.value || info.value), props.entry.strips)
    props.entry.strips = gallery.strips
    const galleryRow = useGalleryRows(list, gallery, filmOpen)
    const previewScope = computed(() => view.value !== 'list' && !locked.value && retryable.value
      && !selection.active.value && !modal.active.value && !menu.value && !blankMenu.value && !info.value
      ? view.value === 'gallery' ? gallery.version.value : props.entry.route.value.fullPath
      : undefined)
    const blankActions: ActionMenuGroup[] = [
      [{ id: 'refresh', label: '刷新', leading: actionIcon(I.RESTART), disabled: () => locked.value || !retryable.value, onSelect: () => recent.refresh() }],
      [{ id: 'select-all', label: '全选', leading: actionIcon(I.SELECT_ALL), disabled: () => locked.value || !items.value.length, onSelect: selection.selectAll }],
    ]
    function onBlankMenu(event: MouseEvent) {
      if (event.defaultPrevented || !(event.target instanceof Element)
        || event.target.closest('[data-recent-event], button, a, input, textarea, select, [contenteditable], [role="menu"]')) {
        return
      }
      event.preventDefault()
      menu.value = undefined
      blankMenu.value = { x: event.clientX, y: event.clientY }
    }
    watch([menu, locked, modal.active], ([value]) => {
      blankMenu.value = undefined
      if (!value?.position)
        selection.closeMenu()
    }, { flush: 'sync' })

    function nearEnd() {
      if (locked.value || !recent.hasMore.value || modal.active.value || menu.value || blankMenu.value)
        return
      const el = scroll.value
      if (el && el.clientHeight && el.scrollHeight - el.scrollTop - el.clientHeight <= 480)
        recent.loadMore()
    }
    let nearEndFrame = 0
    let nearEndInnerFrame = 0
    function scheduleNearEnd() {
      if (nearEndFrame || nearEndInnerFrame)
        return
      nearEndFrame = requestAnimationFrame(() => {
        nearEndFrame = 0
        nearEndInnerFrame = requestAnimationFrame(() => {
          nearEndInnerFrame = 0
          nearEnd()
        })
      })
    }
    onBeforeUnmount(() => {
      cancelAnimationFrame(nearEndFrame)
      cancelAnimationFrame(nearEndInnerFrame)
    })
    useEventListener(scroll, 'scroll', nearEnd, { passive: true })
    useResizeObserver(scroll, nearEnd)
    watch([groups, locked, modal.active, recent.hasMore, view], scheduleNearEnd, { flush: 'post' })

    let anchor: string | undefined
    let held: string | undefined
    let cancelled = false
    useEventListener(scroll, 'pointerdown', () => {
      held = undefined
      cancelled = false
    })
    useEventListener(scroll, 'keydown', (event) => {
      if (event.key === ' ' || event.key === 'Enter')
        held = undefined
    }, { capture: true })
    useEventListener(scroll, 'click', (event) => {
      const { target } = event
      if (!held || !(target instanceof Element) || !target.matches('[data-recent-action="select"] input[type="checkbox"]'))
        return
      if (target.closest<HTMLElement>('[data-recent-event]')?.dataset.recentEvent === held) {
        // 长按松手后的 click 可能落在刚出现的复选框上，等到 input 再忽略就无法回滚勾选。
        event.preventDefault()
        held = undefined
      }
    })
    useEventListener(scroll, 'pointercancel', () => cancelled = true)
    onLongPress(scroll, (event) => {
      if (cancelled || event.button !== 0 || selection.active.value || !active.value || busy.value)
        return
      if (!(event.target instanceof Element) || !scroll.value?.contains(event.target) || event.target.closest('[data-recent-action="more"], [data-recent-action="select"], [data-video-cover-error], [data-file-tag], [data-gallery-strip], .file-preview-controls'))
        return
      const id = event.target.closest<HTMLElement>('[data-recent-event]')?.dataset.recentEvent
      const item = items.value.find(video => video.eventId === id)
      if (item) {
        held = anchor = item.eventId
        selection.set(item, true)
      }
    }, { delay: 200, distanceThreshold: 10 })

    function pick(item: RecentItem, range: boolean) {
      if (!items.value.includes(item))
        return
      if (held === item.eventId) {
        held = undefined
        return
      }
      const start = range && anchor ? items.value.findIndex(video => video.eventId === anchor) : -1
      if (start >= 0) {
        const end = items.value.indexOf(item)
        for (const video of items.value.slice(Math.min(start, end), Math.max(start, end) + 1))
          selection.set(video, true)
        return
      }
      anchor = item.eventId
      selection.set(item, !selected.value.has(item.eventId))
    }

    watch(selection.active, (on) => {
      if (!on)
        anchor = undefined
      if (!selection.menu.value)
        menu.value = undefined
    })
    watch([active, error, items], (_, previous) => {
      if (!active.value || error.value || (menu.value && !items.value.includes(menu.value.item)))
        menu.value = undefined
      if (!active.value || error.value || (info.value && !items.value.includes(info.value.item)))
        info.value = undefined
      if (!items.value.some(item => item.eventId === held))
        held = undefined
      if (!items.value.some(item => item.eventId === anchor))
        anchor = undefined
      if (!props.entry.active.value || error.value) {
        selection.clear()
      }
      else if (selected.value.size) {
        const old = new Map(previous[2].map(item => [item.eventId, item]))
        selected.value = new Set(selectedItems.value.filter((item) => {
          const before = old.get(item.eventId)
          return before && item.fid === before.fid && item.pickCode === before.pickCode && item.blocked === before.blocked
        }).map(item => item.eventId))
      }
    }, { flush: 'sync' })
    watch([() => recent.paginated.value ? page.value : 0, size, recent.status, recent.tags, recent.starred, recent.ascending, recent.keyword], () => {
      selection.clear()
      menu.value = info.value = undefined
      if (scroll.value && active.value)
        scroll.value.scrollTop = 0
    })

    function toggleMenu(value: VideoMenu) {
      const { item, position } = value
      if (!items.value.includes(item) || (position && held === item.eventId))
        return
      if (position) {
        selection.openMenu(item, position)
        anchor = item.eventId
      }
      menu.value = !position && menu.value?.target === value.target ? undefined : value
    }

    function menuGroups({ item, target, position }: VideoMenu): ActionMenuGroup[] {
      const records = position ? selectedItems.value : [item]
      const disabled = locked.value || !retryable.value || !records.length
      const manageable = records.every(canDeleteRecent)
      const starActive = records.some(record => record.starred)
      const firstScore = normalizeFileScore(records[0]?.score)
      const ratingScore = records.every(record => normalizeFileScore(record.score) === firstScore) ? firstScore : undefined
      const manageGroup: ActionMenuGroup = [
        {
          id: 'star',
          label: starActive ? '取消收藏' : '收藏',
          leading: actionIcon(starActive ? I.BOOKMARK_FILL : I.BOOKMARK),
          tone: starActive ? 'primary' : 'default',
          disabled: disabled || !manageable,
          onSelect: () => recent.starFiles(records),
        },
        {
          id: 'rating',
          label: '评分',
          leading: () => h(FileRatingIcon, { score: ratingScore ?? 0 }),
          tone: ratingScore ? 'primary' : 'default',
          disabled: disabled || !manageable,
          onSelect: () => recent.rateFiles(records),
        },
        {
          id: 'tag',
          label: '打标签',
          leading: actionIcon(I.TAG),
          disabled: disabled || !manageable,
          onSelect: () => recent.tagFiles(records),
        },
      ]
      const actions: ActionMenuGroup[] = [
        [{
          id: 'delete-history',
          label: '删除播放记录',
          leading: actionIcon(I.DELETE_HISTORY),
          disabled: disabled || !records.every(canDeleteHistory),
          onSelect: () => recent.removeHistory(records),
        }],
        [{
          id: 'delete-file',
          label: '删除文件',
          leading: actionIcon(I.DELETE),
          tone: 'destructive',
          disabled: disabled || !manageable,
          onSelect: () => recent.removeFiles(records),
        }],
      ]
      if (records.length !== 1)
        return [manageGroup, ...actions]
      if (item.blocked) {
        return [
          [{ id: 'reason', label: blockedReason[item.blocked], disabled: true, onSelect: () => {} }],
          ...actions,
        ]
      }
      return [
        [{ id: 'folder', label: '打开所在文件夹', leading: actionIcon(I.OPEN_FOLDER), onSelect: () => recent.open(item, 'folder', target) }],
        manageGroup,
        [{ id: 'info', label: '文件信息', leading: actionIcon(I.FILE_INFO), onSelect: () => {
          if (items.value.includes(item))
            info.value = { item, target }
        } }],
        ...actions,
      ]
    }

    function fileInfo({ item, target }: VideoMenu) {
      const progress = item.done ? '已看完' : item.seconds ? `已看 ${format.durationFromSeconds(item.seconds)}` : '进度未知'
      return (
        <Dialog open title="文件信息" onUpdate:open={() => info.value = undefined}>
          {{
            default: () => (
              <div class="space-y-2 text-sm">
                <p class="font-medium wrap-anywhere">{item.name}</p>
                <p class="ui-text-muted flex flex-wrap gap-3">
                  <span>{progress}</span>
                  <span>{item.duration ? `时长 ${format.durationFromSeconds(item.duration)}` : '时长未知'}</span>
                </p>
                <p class="ui-text-muted">{format.dateTime(item.watchedAt) || '时间未知'}</p>
              </div>
            ),
            actions: () => (
              <>
                <Button variant="ghost" onClick={() => info.value = undefined}>关闭</Button>
                <Button
                  color="primary"
                  onClick={() => {
                    info.value = undefined
                    void recent.open(item, 'folder', target)
                  }}
                >
                  打开所在文件夹
                </Button>
              </>
            ),
          }}
        </Dialog>
      )
    }

    function selectionHeader() {
      return (
        <SelectionHeader
          class="drive-header"
          align="end"
          count={selected.value.size}
          countLabel="项"
          exitLabel="退出多选"
          onExit={selection.clear}
          allSelected={selection.allSelected.value}
          selectAllLabel={recent.paginated.value ? '全选本页' : '全选'}
          onSelectAll={selection.selectAll}
          v-slots={{
            start: !compact.value
              ? () => (
                  <LocationCapsule>
                    <div class="flex min-h-8 items-center gap-2 px-2">
                      <Icon name={I.HISTORY} size="md" class="ui-text-muted" aria-hidden="true" />
                      <h1 class="text-sm font-medium">最近播放</h1>
                    </div>
                  </LocationCapsule>
                )
              : undefined,
            exitIcon: () => <Icon name={I.CLOSE} size="xs" aria-hidden="true" />,
            selectAllIcon: () => <Icon name={I.SELECT_ALL} aria-hidden="true" />,
          }}
        />
      )
    }

    function dock() {
      const single = selectedItems.value.length === 1 ? selectedItems.value[0] : undefined
      const disabled = locked.value || !retryable.value || !selectedItems.value.length
      const mode = selection.active.value ? 'actions' : recent.paginated.value && total.value > (compact.value ? size.value : 0) ? 'pagination' : null
      return (
        <div class="drive-bottom-dock ui-z-elevated pointer-events-none fixed right-0 bottom-(--drive-bottom-gap) left-(--sider-width) flex items-center justify-center" data-app-drive-bottom={mode ?? undefined}>
          <FloatingDock contentKey={mode}>
            {mode === 'actions'
              ? (
                  <div class="flex max-w-[var(--drive-dock-width)] items-center p-1">
                    {single && !single.blocked && (
                      <Button
                        variant="ghost"
                        class="app-compact:px-2 rounded-full"
                        aria-label="打开所在文件夹"
                        title="打开所在文件夹"
                        disabled={locked.value}
                        onClick={event => recent.open(single, 'folder', event.currentTarget as HTMLElement)}
                      >
                        <Icon name={I.OPEN_FOLDER} aria-hidden="true" />
                        {!compact.value && '打开所在文件夹'}
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      class="app-compact:px-2 rounded-full"
                      disabled={disabled || !selectedItems.value.every(canDeleteHistory)}
                      onClick={() => recent.removeHistory(selectedItems.value)}
                    >
                      {!compact.value && <Icon name={I.DELETE_HISTORY} aria-hidden="true" />}
                      删除播放记录
                    </Button>
                    <span class="border-base-content/15 h-4 border-l" aria-hidden="true" />
                    <Button
                      variant="ghost"
                      color="error"
                      class="app-compact:px-2 rounded-full"
                      disabled={disabled || !selectedItems.value.every(canDeleteRecent)}
                      onClick={() => recent.removeFiles(selectedItems.value)}
                    >
                      {!compact.value && <Icon name={I.DELETE} aria-hidden="true" />}
                      删除文件
                    </Button>
                  </div>
                )
              : (
                  <nav aria-label="最近播放分页" class="flex">
                    <Pagination
                      class="max-w-[var(--drive-dock-width)]"
                      currentPage={page.value}
                      currentPageSize={size.value}
                      total={total.value}
                      labels={PAGINATION_LABELS}
                      pageSizeOptions={PAGINATION_PAGE_SIZE_OPTIONS}
                      onCurrentPageChange={value => page.value = value}
                      onCurrentPageSizeChange={value => size.value = value}
                    />
                  </nav>
                )}
          </FloatingDock>
        </div>
      )
    }

    function skeleton() {
      return (
        <div class={['py-2', view.value === 'card' && 'px-(--main-content-gutter)']}>
          <FileListSkeleton viewType={view.value} label="正在加载最近播放…" />
        </div>
      )
    }

    function content() {
      if (error.value) {
        return (
          <StatusFeedback
            status={retryable.value ? 'error' : 'info'}
            layout="page"
            message={error.value}
            retryLabel={retryable.value ? '重试' : undefined}
            onRetry={retryable.value ? recent.retry : undefined}
            v-slots={{ actions: !retryable.value ? () => <Button variant="soft" size="sm" onClick={() => router.push('/drive')}>返回全部文件</Button> : undefined }}
          />
        )
      }
      if (!groups.value.length) {
        if (moreError.value)
          return
        return (
          <Empty
            layout="page"
            title={filtered.value ? '没有匹配的视频' : '还没有播放记录'}
            description={filtered.value ? '可更换关键词或查看全部记录。' : '在个人网盘中播放视频后，可以在这里找到它。'}
          >
            {{
              icon: () => <Icon name={filtered.value ? I.SEARCH_EMPTY : I.HISTORY} size="custom" aria-hidden="true" />,
              actions: filtered.value ? () => <Button variant="soft" size="sm" onClick={recent.clearFilters}>清除筛选</Button> : undefined,
            }}
          </Empty>
        )
      }
      return (
        <div class={view.value === 'list' ? 'recent-list' : view.value === 'gallery' ? 'recent-gallery' : 'recent-cards'} data-selecting={selection.active.value || undefined}>
          <FileListViewport
            ref={viewport}
            label="最近播放"
            items={items.value}
            onViewport={gallery.onViewport}
            groupSizes={groupSizes.value}
            pinnedIndex={pinnedIndex.value}
            estimateItemHeight={view.value === 'card' ? estimateCardHeight : undefined}
            getKey={itemKey}
            viewType={view.value}
            getScrollElement={getScrollElement}
            active={active.value}
          >
            {{
              group: ({ index, gap }: { index: number, gap: number }) => {
                const group = groups.value[index]!
                return (
                  <div class="recent-group ui-text-muted flex h-7 items-center gap-2.5 text-xs select-none" style={{ '--row-gap': `${gap}px` }} data-first={index === 0 || undefined}>
                    <h2 class="text-base-content text-[15px] leading-[22px] font-semibold tracking-[0.1px]">{group.title}</h2>
                    {group.continued && <span>接上页</span>}
                    <span>
                      {group.items.length}
                      {' '}
                      项
                    </span>
                    <span class="bg-base-content/10 ml-[3px] h-px flex-1" />
                  </div>
                )
              },
              item: ({ index }: { index: number }) => {
                const item = items.value[index]!
                return (
                  <RecentVideo
                    data-file-list-index={index}
                    data-stripe={index % 2 === 1 ? 'even' : 'odd'}
                    item={item}
                    galleryFile={files.value[index]}
                    gallery={files.value[index] && galleryRow(files.value[index])}
                    resolvedTags={itemTags.value.get(item.eventId) ?? emptyTags}
                    active={active.value}
                    previewScope={previewScope.value}
                    list={view.value === 'list'}
                    keyword={recent.keyword.value}
                    checked={selected.value.has(item.eventId)}
                    selecting={selection.active.value}
                    menuOpen={menu.value?.item === item}
                    busy={busy.value}
                    href={recent.videoHref(item)}
                    open={recent.open}
                    onPick={pick}
                    onMenu={toggleMenu}
                    onTagClick={selectTag}
                  />
                )
              },
            }}
          </FileListViewport>
        </div>
      )
    }

    return () => (
      <Main class="drive-page drive-page--split relative flex h-full flex-col">
        <div class="relative flex min-h-0 flex-1 flex-col" inert={checking.value} style={{ visibility: restoring.value ? 'hidden' : undefined }}>
          <div ref={header} class="drive-page__header">
            <div class={selection.active.value && 'hidden'}>
              <RecentToolbar recent={recent} active={active.value && !selection.active.value} />
            </div>
            {selection.active.value && selectionHeader()}
          </div>
          <div
            ref={scroll}
            class="drive-page__scroll relative min-h-0 flex-1 scroll-pb-20 overflow-y-auto overscroll-y-contain pb-[calc(4rem+var(--drive-bottom-gap))]"
            style={{ '--drive-header-height': height.value ? `${height.value}px` : undefined }}
            onContextmenu={onBlankMenu}
            data-recent-scroll=""
            data-app-drive-scroll=""
            aria-busy={loading.value || refreshing.value || busy.value}
          >
            {loading.value && !groups.value.length && !error.value
              ? !restoring.value && skeleton()
              : (
                  <div class="recent-content pt-2">
                    {error.value || !groups.value.length
                      ? <div class="flex min-h-[60dvh] items-center justify-center px-(--main-content-gutter)">{content()}</div>
                      : content()}
                  </div>
                )}
            {!recent.paginated.value && !error.value && !moreError.value && groups.value.length > 0 && (
              <div role="status" aria-label="文件加载状态" class="ui-text-muted flex h-16 items-center justify-center text-xs">
                {refreshing.value
                  ? <Loading variant="spinner" size="xs" layout="inline" tone="neutral" announce={false} />
                  : !recent.hasMore.value && `已加载全部 ${total.value} 项`}
              </div>
            )}
          </div>
          {!error.value && notice.value && (
            <div class="recent-banner" role="status">{notice.value}</div>
          )}
          {moreError.value && !error.value && (
            <div class="recent-banner" role="alert">
              {moreError.value}
              <Button variant="ghost" color="primary" size="sm" data-recent-resume="" disabled={refreshing.value || loading.value || !retryable.value} onClick={recent.retry}>重试</Button>
            </div>
          )}
          {!error.value && dock()}
          {active.value && blankMenu.value && (
            <ActionMenu
              aria-label="空白区域操作"
              open
              groups={blankActions}
              position={blankMenu.value}
              onUpdate:open={open => !open && (blankMenu.value = undefined)}
            />
          )}
          {active.value && menu.value && (
            <ActionMenu
              aria-label="更多操作"
              open
              groups={menuGroups(menu.value)}
              anchor={!menu.value.position ? menu.value.target : undefined}
              placement={menu.value.position ? 'bottom-start' : 'bottom-end'}
              position={menu.value.position}
              onUpdate:open={value => !value && (menu.value = undefined)}
            />
          )}
          {active.value && info.value && fileInfo(info.value)}
        </div>
        {restoring.value && (
          <div class="absolute inset-0 overflow-hidden pt-(--drive-header-height)" style={{ paddingTop: height.value ? `${height.value}px` : undefined }}>
            {skeleton()}
          </div>
        )}
      </Main>
    )
  },
})
