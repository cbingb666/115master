import type { CollectionSelectionRect, EmptyLayout } from '@115master/ui'
import type { Range, VirtualItem } from '@tanstack/vue-virtual'
import type { ComponentPublicInstance, PropType, SlotsType, StyleValue, VNodeChild } from 'vue'
import type { FileAnchor, FileViewport } from './anchor'
import type { CoverMode } from './scrolling'
import type { DriveView } from '@/gallery/useDriveView'
import { Empty, errorFeedback, Loading, StatusFeedback } from '@115master/ui'
import { defaultRangeExtractor, useVirtualizer, useWindowVirtualizer } from '@tanstack/vue-virtual'
import { useEventListener, useResizeObserver, useThrottleFn } from '@vueuse/core'
import { computed, defineComponent, nextTick, onMounted, onUpdated, provide, ref, shallowRef, watch } from 'vue'
import { anchorIndex, captureAnchor as readAnchor, restoreFocus } from './anchor'
import FileListSkeleton from './FileListSkeleton'
import { galleryRowHeight, group, groupSections } from './layout'
import { fileCoverModeKey, fileListScrollingKey } from './scrolling'

export type FileListViewportItem = object

interface FileListCellProps {
  item: FileListViewportItem
  index: number
}

/** 滚动只改变外层网格位置。让每项独立跟踪插槽内的选中、菜单等状态。 */
const FileListCell = defineComponent((props: FileListCellProps & {
  renderItem: (props: FileListCellProps) => VNodeChild
  coverMode?: (index: number) => CoverMode
}) => {
  const mode = props.coverMode
  if (mode)
    provide(fileCoverModeKey, computed(() => mode(props.index)))
  return () => props.renderItem({ item: props.item, index: props.index })
}, { props: ['item', 'index', 'renderItem', 'coverMode'] })

export interface FileListViewportHandle {
  queryKeysInRect: (rect: CollectionSelectionRect) => string[] | undefined
  scrollToItem: (index: number) => void
  captureAnchor: () => FileAnchor | undefined
  restoreAnchor: (anchor: FileAnchor) => void
}

const FileListViewport = defineComponent({
  name: 'FileListViewport',
  inheritAttrs: false,
  props: {
    items: { type: Array as PropType<FileListViewportItem[]>, required: true },
    getKey: { type: Function as PropType<(item: never) => string>, required: true },
    active: { type: Boolean, default: true },
    viewType: { type: String as PropType<DriveView>, default: 'list' },
    columns: Number,
    groupSizes: Array as PropType<readonly number[]>,
    estimateItemHeight: Function as PropType<(itemWidth: number) => number>,
    pinnedIndex: Number,
    onViewport: Function as PropType<(viewport: FileViewport) => void>,
    preserveAnchor: Boolean,
    bottomBar: Boolean,
    getScrollElement: Function as PropType<() => HTMLElement | undefined>,
    loading: { type: Boolean, default: false },
    infinite: { type: Boolean, default: false },
    hasMore: { type: Boolean, default: false },
    loadingMore: { type: Boolean, default: false },
    loadMoreError: { type: [Object, String] as PropType<Error | string | null>, default: null },
    onLoadMore: { type: Function as PropType<() => void | Promise<unknown>>, default: () => {} },
    error: { type: [Object, String] as PropType<Error | string | null>, default: null },
    empty: { type: Boolean, default: false },
    emptyTitle: { type: String, default: '暂无文件' },
    emptyDescription: String,
    feedbackLayout: { type: String as PropType<EmptyLayout>, default: 'page' },
    label: { type: String, default: '文件列表' },
    loadingLabel: String,
    completion: { type: Boolean, default: true },
  },
  slots: Object as SlotsType<{
    feedback?: () => VNodeChild
    error?: (props: { error: Error | string }) => VNodeChild
    emptyAction?: () => VNodeChild
    group?: (props: { index: number, gap: number }) => VNodeChild
    item: (props: FileListCellProps) => VNodeChild
    overlay: () => VNodeChild
  }>,
  setup(props, { slots, attrs, expose }) {
    const container = ref<HTMLElement>()
    const track = ref<HTMLElement>()
    const sentinel = ref<HTMLElement>()
    const margin = shallowRef(0)
    const width = shallowRef(0)
    const focus = shallowRef<number>()
    const paused = shallowRef(!props.active)
    let offset = 0
    let lastScrollOffset = 0
    let viewportScrollTop = 0
    let viewportScrollTopValid = false
    let scrollPadding: { start: number, end: number } | undefined
    let restoring = false
    let restoredTop: number | undefined
    const gap = computed(() => {
      if (props.viewType === 'card')
        return width.value >= 640 ? 16 : 8
      return props.viewType === 'gallery' ? 0 : 4
    })
    /** 卡片以可用容器宽度排版；窄屏在每张仍有 160px 时保留双列。 */
    const columns = computed(() => props.viewType !== 'card'
      ? 1
      : props.columns ?? Math.max(
        width.value >= 320 + gap.value ? 2 : 1,
        Math.floor((width.value + gap.value) / (200 + gap.value)),
      ))
    const sections = computed(() => props.groupSizes && groupSections(props.items, columns.value, props.groupSizes))
    const rows = computed(() => sections.value?.rows ?? group(props.items, columns.value))

    function rowOf(index: number) {
      return sections.value ? sections.value.rowByItem[index] : Math.floor(index / columns.value)
    }

    let viewportDirty = true
    watch(() => props.active, (active) => {
      viewportDirty = true
      if (active) {
        void nextTick(updateMargin)
        return
      }
      paused.value = true
      offset = lastScrollOffset
    }, { flush: 'sync' })

    const key = computed(() => {
      const headings = sections.value?.headings
      const count = columns.value
      const layout = props.viewType
      return (index: number) => headings?.has(index) ? `heading:${index}` : `${layout}:${count}:${index}`
    })

    const range = computed(() => {
      const item = props.pinnedIndex ?? focus.value
      const index = item === undefined ? undefined : rowOf(item)
      /** 屏外焦点的前后行也要留在 Tab 顺序中。 */
      const neighbors = props.preserveAnchor && props.viewType === 'list' && props.pinnedIndex === undefined ? 1 : 0
      return (value: Range) => {
        const indexes = defaultRangeExtractor(value)
        if (index === undefined || index >= value.count)
          return indexes
        const pinned = defaultRangeExtractor({ ...value, startIndex: index, endIndex: index, overscan: neighbors })
        const missing = pinned.filter(row => !indexes.includes(row))
        return missing.length ? [...indexes, ...missing].sort((a, b) => a - b) : indexes
      }
    })

    function setWidth(nextWidth: number) {
      if (nextWidth > 0 && width.value !== nextWidth) {
        width.value = nextWidth
        return true
      }
      return false
    }

    function readContainerMetrics() {
      const element = container.value
      if (!element)
        return null
      const rect = element.getBoundingClientRect()
      const boxWidth = element.clientWidth || rect.width
      if (boxWidth <= 0)
        return null
      const style = window.getComputedStyle(element)
      const paddingLeft = Number.parseFloat(style.paddingLeft) || 0
      const paddingRight = Number.parseFloat(style.paddingRight) || 0
      const paddingTop = Number.parseFloat(style.paddingTop) || 0
      return {
        width: Math.max(0, boxWidth - paddingLeft - paddingRight),
        top: rect.top + paddingTop,
      }
    }

    function computeMargin(top: number) {
      const scroll = props.getScrollElement?.()
      if (!scroll)
        return top + window.scrollY
      return top - scroll.getBoundingClientRect().top + scroll.scrollTop - scroll.clientTop
    }

    function updateMargin() {
      if (!props.active)
        return { marginChanged: false, layoutChanged: false }
      const scroll = props.getScrollElement?.()
      if (scroll) {
        viewportScrollTop = scroll.scrollTop
        viewportScrollTopValid = true
      }
      const prevColumns = columns.value
      const prevGap = gap.value

      let nextMargin: number
      if (track.value) {
        const rect = track.value.getBoundingClientRect()
        setWidth(rect.width)
        nextMargin = computeMargin(rect.top)
      }
      else {
        const metrics = readContainerMetrics()
        if (!metrics)
          return { marginChanged: false, layoutChanged: false }
        setWidth(metrics.width)
        nextMargin = computeMargin(metrics.top)
      }

      const marginChanged = margin.value !== nextMargin
      if (marginChanged) {
        margin.value = nextMargin
        scrollPadding = undefined
      }
      return {
        marginChanged,
        layoutChanged: marginChanged || columns.value !== prevColumns || gap.value !== prevGap,
      }
    }

    const galleryHeight = computed(() => props.viewType === 'gallery' ? galleryRowHeight(width.value) : 0)
    let cardHeight: number | undefined
    const estimatedHeight = computed(() => {
      if (galleryHeight.value)
        return galleryHeight.value
      const itemWidth = (width.value - gap.value * (columns.value - 1)) / columns.value
      return props.estimateItemHeight?.(itemWidth) ?? (props.viewType === 'list' ? 64 : 320)
    })
    function estimateSize(index: number) {
      if (sections.value?.headings.has(index))
        return 40
      return props.viewType === 'card' ? cardHeight ?? estimatedHeight.value : estimatedHeight.value
    }
    const initialList = shallowRef(false)
    watch(() => props.viewType, (view, previous) => {
      initialList.value = props.preserveAnchor && previous === 'gallery' && view === 'list'
    })
    const options = computed(() => ({
      count: rows.value.length,
      estimateSize,
      gap: gap.value,
      getItemKey: key.value,
      overscan: props.viewType === 'list' && !initialList.value ? 8 : 3,
      isScrollingResetDelay: 100,
      rangeExtractor: range.value,
      scrollMargin: margin.value,
      /** 历史页面保留测量；disabled 会清空虚拟列表的尺寸缓存。 */
      useCachedMeasurements: !props.active,
    }))
    const windowList = useWindowVirtualizer<HTMLElement>(computed(() => ({
      ...options.value,
      enabled: props.getScrollElement === undefined,
      scrollToFn: (targetOffset, scrollOptions) => {
        const top = targetOffset + (scrollOptions.adjustments ?? 0)
        if (top === 0 && !scrollOptions.adjustments && lastScrollOffset === 0)
          return
        if (window.scrollY === top)
          return
        window.scrollTo({ top, behavior: scrollOptions.behavior })
      },
    })))
    const elementList = useVirtualizer<HTMLElement, HTMLElement>(computed(() => ({
      ...options.value,
      enabled: props.getScrollElement !== undefined,
      getScrollElement: () => props.getScrollElement?.() ?? null,
      scrollToFn: (targetOffset, scrollOptions, instance) => {
        const element = instance.scrollElement
        if (!element)
          return
        const top = targetOffset + (scrollOptions.adjustments ?? 0)
        if (top === 0 && !scrollOptions.adjustments && lastScrollOffset === 0)
          return
        if (element.scrollTop === top)
          return
        element.scrollTo({ top, behavior: scrollOptions.behavior })
        if (restoredTop !== undefined && scrollOptions.adjustments)
          restoredTop = element.scrollTop
      },
    })))
    const virtualizer = () => props.getScrollElement ? elementList.value : windowList.value
    const scrolling = computed(() => virtualizer().isScrolling)
    provide(fileListScrollingKey, scrolling)

    /** 起步时先停用快览和扫光，稍后再补齐屏外卡片。 */
    const deferOverscan = shallowRef(false)
    watch(scrolling, (moving, _, cleanup) => {
      if (!moving)
        return
      scrollPadding = undefined
      if (restoring || columns.value < 2)
        return
      deferOverscan.value = true
      const timer = setTimeout(() => {
        deferOverscan.value = false
      }, 16)
      cleanup(() => {
        clearTimeout(timer)
        deferOverscan.value = false
      })
    })
    const visible = computed<VirtualItem[]>((previous) => {
      const list = virtualizer()
      const next = list.getVirtualItems()
      if (!props.active && !next.length && previous?.length)
        return previous
      if (!deferOverscan.value || !previous || !list.range || focus.value !== undefined || props.pinnedIndex !== undefined)
        return next
      /** 跨区跳转时新行只有估计高度，需要完整缓冲区填满视口。 */
      const { startIndex, endIndex } = list.range
      const mounted = new Set(previous.map(row => row.key))
      if (next.some(row => row.index >= startIndex && row.index <= endIndex && !mounted.has(row.key)))
        return next
      return next.filter(row => mounted.has(row.key))
    })

    function itemKey(item: FileListViewportItem) {
      return props.getKey(item as never)
    }

    function queryKeysInRect(rect: CollectionSelectionRect): string[] | undefined {
      if (!props.active || props.loading || props.error || props.empty || !track.value)
        return undefined
      const bounds = track.value.getBoundingClientRect()
      if (bounds.width <= 0)
        return undefined

      const count = columns.value
      const columnGap = gap.value
      const columnWidth = Math.max(0, (bounds.width - (count - 1) * columnGap) / count)
      const left = rect.left - bounds.left
      const right = rect.right - bounds.left
      const matchingColumns: number[] = []
      for (let column = 0; column < count; column++) {
        const start = column * (columnWidth + columnGap)
        if (start <= right && start + columnWidth >= left)
          matchingColumns.push(column)
      }
      if (!matchingColumns.length)
        return []

      const list = virtualizer()
      const origin = bounds.top - list.options.scrollMargin
      const top = rect.top - origin
      const bottom = rect.bottom - origin
      /** TanStack 在完整测量缓存中二分查找起始行，包含尚未挂载的行。 */
      const first = list.getVirtualItemForOffset(top)
      if (!first)
        return []
      const keys: string[] = []
      for (let index = first.index; index < list.measurementsCache.length; index++) {
        const row = list.measurementsCache[index]
        if (row.start > bottom)
          break
        if (row.end < top)
          continue
        const items = rows.value[row.index]
        for (const column of matchingColumns) {
          const item = items?.[column]
          if (item)
            keys.push(itemKey(item))
        }
      }
      return keys
    }

    function scrollToItem(index: number) {
      if (!props.active || index < 0 || index >= props.items.length)
        return
      cancelRestore()
      updateMargin()
      const row = rowOf(index)
      if (row !== undefined)
        virtualizer().scrollToIndex(row, { align: 'center' })
    }
    const keys = computed(() => props.items.map(itemKey))
    watch(() => props.preserveAnchor ? keys.value : [], (current, previous) => {
      if (!props.preserveAnchor || !props.active || props.loading || !previous.length || !track.value)
        return
      const anchor = captureAnchor(previous)
      if (!anchor)
        return
      if (current[previous.indexOf(anchor.id)] !== anchor.id) {
        void restoreAnchor(anchor)
      }
      else if (anchor.focus) {
        void nextTick(() => {
          if (props.active && track.value)
            restoreFocus(track.value, keys.value, anchor)
        })
      }
    })
    function viewportBounds(scroll: HTMLElement, height: number) {
      if (!scrollPadding) {
        const style = getComputedStyle(scroll)
        scrollPadding = {
          start: Number.parseFloat(style.scrollPaddingTop) || 0,
          end: Number.parseFloat(style.scrollPaddingBottom) || 0,
        }
      }
      const { start, end } = scrollPadding
      return { start, height: Math.max(0, height - start - end) }
    }

    function captureAnchor(previous = keys.value) {
      const scroll = props.getScrollElement?.()
      if (!scroll || !track.value)
        return
      const { start, height } = viewportBounds(scroll, scroll.clientHeight)
      const top = scroll.getBoundingClientRect().top + start
      return readAnchor(track.value, top, top + height, previous)
    }

    let revision = 0
    function cancelRestore() {
      revision++
      restoring = false
      restoredTop = undefined
    }
    useEventListener(() => props.getScrollElement?.(), ['pointerdown', 'touchmove', 'keydown'], cancelRestore, { passive: true })
    useEventListener(() => props.getScrollElement?.(), 'wheel', (event) => {
      const resumed = restoredTop !== undefined && event.deltaY > 0
      cancelRestore()
      // 定位恰好落在底部时，滚轮不会再产生 scroll 事件。
      if (resumed)
        checkMore()
    }, { passive: true })

    async function restoreAnchor(anchor: FileAnchor) {
      const token = ++revision
      restoring = true
      try {
        await nextTick()
        const scroll = props.getScrollElement?.()
        if (!scroll || !props.active || token !== revision)
          return
        const index = anchorIndex(keys.value, anchor)
        if (index < 0) {
          if (track.value)
            restoreFocus(track.value, keys.value, anchor)
          else if (anchor.focus && document.activeElement === document.body)
            container.value?.focus({ preventScroll: true })
          return
        }
        updateMargin()
        // 估算定位后再用实测行校正一次，尤其是首次切换到多列卡片时。
        for (let pass = 0; pass < 3; pass++) {
          await nextTick()
          if (token !== revision || !props.active || !track.value)
            return
          const list = virtualizer()
          list.getTotalSize()
          const row = list.measurementsCache[rowOf(index)]
          if (!row)
            return
          const { start } = viewportBounds(scroll, scroll.clientHeight)
          const offset = Math.max(1 - row.size, anchor.offset)
          const cell = track.value.querySelector<HTMLElement>(`[data-file-cell="${index}"]`)
          const target = cell
            ? scroll.scrollTop + cell.getBoundingClientRect().top - scroll.getBoundingClientRect().top
            : row.start
          scroll.scrollTop = target - start - offset
          viewportScrollTop = scroll.scrollTop
          viewportScrollTopValid = true
          // 紧接的按下事件可能先取消还原，再收到这次定位的 scroll 事件。
          if (initialList.value)
            lastScrollOffset = scroll.scrollTop
          if (pass === 2) {
            restoredTop = scroll.scrollTop
            restoreFocus(track.value, keys.value, anchor)
            break
          }
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
        }
      }
      finally {
        if (revision === token) {
          restoring = false
          checkMore()
        }
      }
    }
    expose({ queryKeysInRect, scrollToItem, captureAnchor, restoreAnchor } satisfies FileListViewportHandle)

    /** 平铺文件节点，保留 Drive 换行时不重挂载封面的行为。 */
    const cells = computed(() => {
      const result: ({ row: number, group: number } | FileListCellProps & { row: number, column: number })[] = []
      visible.value.forEach(({ index }, position) => {
        const row = position * 2 + 2
        const heading = sections.value?.headings.get(index)
        if (heading !== undefined) {
          result.push({ row, group: heading })
          return
        }
        const start = sections.value?.starts[index] ?? index * columns.value
        rows.value[index]?.forEach((item, column) => {
          result.push({
            item,
            index: start + column,
            row,
            column: column + 1,
          })
        })
      })
      return result
    })
    const tracks = computed(() => {
      const rendered = visible.value
      const last = rendered[rendered.length - 1]
      return [
        ...rendered.flatMap((row, index) => [
          `${Math.max(0, row.start - (rendered[index - 1]?.end ?? margin.value))}px`,
          galleryHeight.value ? `${estimateSize(row.index)}px` : 'auto',
        ]),
        `${Math.max(0, virtualizer().getTotalSize() - (last ? last.end - margin.value : 0))}px`,
      ].join(' ')
    })

    function start() {
      if (!props.active || paused.value)
        return
      if (lastScrollOffset === 0)
        return
      const scroll = props.getScrollElement?.()
      if (scroll) {
        if (scroll.scrollTop !== 0)
          scroll.scrollTo({ top: 0, behavior: 'auto' })
        lastScrollOffset = 0
        viewportScrollTop = 0
        viewportScrollTopValid = true
        return
      }
      if (window.scrollY !== 0)
        window.scrollTo({ top: 0, behavior: 'auto' })
      lastScrollOffset = 0
      viewportScrollTop = 0
      viewportScrollTopValid = true
    }

    async function reset() {
      if (!props.active || paused.value)
        return
      const { marginChanged, layoutChanged } = updateMargin()
      if (layoutChanged) {
        await nextTick()
        if (!props.active || paused.value)
          return
        if (marginChanged && track.value)
          resetMeasurements()
      }
      start()
    }

    watch(() => props.loading, (value, previous) => {
      if (value) {
        cancelRestore()
        if (props.active && !paused.value)
          resetMeasurements()
        start()
        return
      }
      if (previous)
        void reset()
    }, { flush: 'post' })
    const layout = [() => props.viewType, columns, gap, galleryHeight] as const
    watch(layout, () => {
      if (props.preserveAnchor && props.active && !props.loading && width.value && !restoring) {
        const anchor = captureAnchor()
        if (anchor)
          void restoreAnchor(anchor)
      }
    })
    watch(layout, () => {
      if (!props.active || !track.value)
        return
      resetMeasurements()
    }, { flush: 'post' })

    function checkMore() {
      if (restoring || !props.active || paused.value || !props.infinite || !props.hasMore || props.loading || props.loadingMore || props.loadMoreError || !sentinel.value)
        return
      const scroll = props.getScrollElement?.()
      // 卡片实测行高可能在定位后继续修正滚动位置，只有未填满的视口需要自动补页。
      if (restoredTop !== undefined && scroll && scroll.scrollHeight > scroll.clientHeight)
        return
      const bottom = scroll?.getBoundingClientRect().bottom ?? window.innerHeight
      if (sentinel.value.getBoundingClientRect().top <= bottom + 480)
        void props.onLoadMore()
    }

    onMounted(() => void reset().then(checkMore))
    const scrollElement = computed(() => props.getScrollElement?.())
    useResizeObserver(container, (entries) => {
      if (!props.active)
        return
      const nextWidth = entries[0]?.contentRect.width
      if (nextWidth !== undefined)
        setWidth(nextWidth)
    })
    const viewportHeight = shallowRef(0)
    let viewportHeightSource: HTMLElement | undefined
    const windowRange = shallowRef<FileViewport>()
    let previousTop = 0
    let direction = 1
    let lastMove = 0
    function coverMode(index: number): CoverMode {
      const view = windowRange.value
      if (!view || !props.active)
        return 'off'
      const visible = index >= view.start && index < view.end
      if (!visible && !view.ahead?.includes(index))
        return 'off'
      return view.fast ? 'cache' : visible ? 'visible' : 'ahead'
    }

    function publishViewport() {
      if (!galleryHeight.value && !props.onViewport)
        return
      const scroll = props.getScrollElement?.()
      if (!scroll || !props.active)
        return
      if (viewportDirty || viewportHeightSource !== scroll) {
        viewportHeightSource = scroll
        viewportHeight.value = scroll.clientHeight
        viewportDirty = false
      }
      if (!props.onViewport || !track.value)
        return
      const bounds = viewportBounds(scroll, viewportHeight.value)
      if (!viewportScrollTopValid) {
        viewportScrollTop = scroll.scrollTop
        viewportScrollTopValid = true
      }
      const scrollTop = viewportScrollTop
      const top = scrollTop + bounds.start
      const bottom = top + bounds.height
      const groups = sections.value
      let start = -1
      let end = 0
      for (const row of virtualizer().getVirtualItems()) {
        const items = rows.value[row.index]
        if (!items?.length || row.end <= top || row.start >= bottom || !bounds.height)
          continue
        const index = groups?.starts[row.index] ?? row.index * columns.value
        if (start < 0)
          start = index
        end = index + items.length
      }
      const previous = windowRange.value
      let fast = scrolling.value && !!previous?.fast
      if (!restoring && restoredTop === undefined && previous && previousTop !== scrollTop) {
        const delta = scrollTop - previousTop
        direction = Math.sign(delta)
        const now = performance.now()
        const elapsed = Math.max(16, Math.min(100, now - lastMove))
        // 单次跳滚和连续快滑都只查缓存，虚拟列表报告停止后立刻恢复。
        fast = scrolling.value && Math.abs(delta) > 4 * elapsed
        lastMove = now
      }
      previousTop = scrollTop
      const ahead: number[] = []
      if (start >= 0) {
        for (let i = direction > 0 ? end : start - 1; ahead.length < 3 && i >= 0 && i < props.items.length; i += direction)
          ahead.push(i)
      }
      const view = { start: Math.max(0, start), end, ahead, scrollTop, height: bounds.height, scrolling: scrolling.value, fast }
      if (previous && previous.start === view.start && previous.end === end && previous.height === view.height
        && previous.fast === fast && previous.scrolling === view.scrolling && previous.ahead?.length === ahead.length && previous.ahead[0] === ahead[0]) {
        return
      }
      windowRange.value = view
      props.onViewport(view)
    }
    watch(() => props.bottomBar, () => {
      if (props.viewType === 'gallery')
        scrollPadding = undefined
    })
    watch([track, () => props.viewType, () => props.active], () => {
      direction = 1
      lastMove = 0
      viewportDirty = true
      viewportScrollTopValid = false
      scrollPadding = undefined
      windowRange.value = undefined
    })
    watch([track, scrolling, margin, galleryHeight, visible, () => props.bottomBar, () => props.active, () => props.items.length, () => props.onViewport], () => publishViewport(), { flush: 'post' })
    useResizeObserver(scrollElement, () => {
      viewportDirty = true
      updateMargin()
      publishViewport()
    })
    useResizeObserver(track, updateMargin)
    useEventListener(window, 'resize', updateMargin)
    const handleScroll = useThrottleFn(() => {
      checkMore()
    }, 50)

    function scroll() {
      if (!props.active)
        return
      const currentOffset = virtualizer().scrollOffset ?? props.getScrollElement?.()?.scrollTop ?? window.scrollY
      const moved = currentOffset !== lastScrollOffset
      lastScrollOffset = currentOffset
      viewportScrollTop = currentOffset
      viewportScrollTopValid = true
      if (restoredTop !== undefined && currentOffset > restoredTop)
        restoredTop = undefined
      publishViewport()
      if (restoring || restoredTop !== undefined)
        return
      if (moved)
        initialList.value = false
      if (paused.value) {
        if (currentOffset === offset)
          return
        paused.value = false
        checkMore()
        return
      }
      handleScroll()
    }

    useEventListener(window, 'scroll', () => {
      if (!props.getScrollElement)
        scroll()
    }, { passive: true })
    useEventListener(() => props.getScrollElement?.(), 'scroll', scroll, { passive: true })
    watch(
      [() => props.items.length, () => props.loadingMore, () => props.hasMore, () => props.infinite],
      () => void nextTick(checkMore),
      { flush: 'post' },
    )

    function handleFocusin(event: FocusEvent) {
      const item = (event.target as HTMLElement).closest<HTMLElement>('[data-file-list-index]')
      if (item)
        focus.value = Number(item.dataset.fileListIndex)
    }

    function handleFocusout(event: FocusEvent) {
      if ((event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null))
        return
      focus.value = undefined
      // 图片加载失败等行内更新不会改变文件集合。
      if (event.relatedTarget || !props.preserveAnchor || restoring)
        return
      const target = event.target as HTMLElement
      const cell = target.closest<HTMLElement>('[data-file-cell]')
      if (!cell)
        return
      void nextTick(() => {
        if (props.active && cell.isConnected && !target.isConnected && document.activeElement === document.body)
          cell.querySelector<HTMLElement>('[data-gallery-name]')?.focus({ preventScroll: true })
      })
    }

    const measurements = new Set<HTMLElement | null>()
    let observedRows = new WeakSet<HTMLElement>()

    function measureRow(value: Element | ComponentPublicInstance | null) {
      if (galleryHeight.value)
        return
      if (value === null) {
        measurements.add(null)
      }
      else if (props.active && value instanceof HTMLElement && !observedRows.has(value)) {
        measurements.add(value)
      }
    }

    function resetMeasurements() {
      cardHeight = undefined
      observedRows = new WeakSet()
      const list = virtualizer()
      for (const element of list.elementsCache.values()) {
        if (element.isConnected)
          measurements.add(element)
      }
      list.measure()
      // 重置后立即重建估算，否则同一轮更新的实测高度会和旧缓存比较并被丢弃。
      list.getTotalSize()
    }

    /** ref 在网格内容写入期间触发；等整批 DOM 完成后读尺寸，避免逐行强制布局。 */
    function measureRows() {
      const elements = [...measurements]
      measurements.clear()
      if (!props.active)
        return
      const list = virtualizer()
      elements.forEach((element) => {
        if (element === null) {
          list.measureElement(null)
        }
        else if (element.isConnected) {
          observedRows.add(element)
          list.measureElement(element)
        }
      })
      // 用首批实测行高的中位数估计未访问区域，避免宽屏多列跳滚时高估行高、渲染不足。
      if (!cardHeight && props.viewType === 'card' && !list.isScrolling) {
        const heights: number[] = []
        list.itemSizeCache.forEach((height, key) => {
          if (height > 0 && !String(key).startsWith('heading:'))
            heights.push(height)
        })
        heights.sort((a, b) => a - b)
        cardHeight = heights[Math.floor(heights.length / 2)]
      }
    }

    onMounted(measureRows)
    onUpdated(measureRows)

    return () => (
      <div ref={container} tabindex={props.preserveAnchor ? -1 : undefined} class={['relative flex w-full shrink-0 grow flex-col', attrs.class]} style={attrs.style as StyleValue} data-view-type={props.viewType} data-file-list-scrolling={scrolling.value || undefined}>
        {props.error && (slots.feedback
          ? slots.feedback()
          : (
              <div class="flex flex-1 flex-col items-center justify-center" data-file-list-error="">
                {slots.error
                  ? slots.error({ error: props.error })
                  : <StatusFeedback status="error" layout={props.feedbackLayout} {...errorFeedback(props.error)} />}
              </div>
            ))}
        {!props.error && props.loading && (
          <FileListSkeleton height={galleryHeight.value} viewportHeight={viewportHeight.value} active={props.active} viewType={props.viewType} columns={props.columns} label={props.loadingLabel ?? `正在加载${props.label}…`} />
        )}
        {!props.error && !props.loading && props.empty && (slots.feedback
          ? slots.feedback()
          : (
              <div class="flex flex-1 flex-col items-center justify-center" data-file-list-empty="">
                <Empty layout={props.feedbackLayout} title={props.emptyTitle} description={props.emptyDescription} v-slots={slots.emptyAction ? { actions: slots.emptyAction } : undefined} />
              </div>
            ))}
        {!props.error && !props.loading && !props.empty && (
          <div aria-label={props.label} class="@container/files relative min-h-full w-full focus-within:outline-none" data-file-list-total={props.items.length} data-view-type={props.viewType} role="list" tabindex={0} onFocusin={handleFocusin} onFocusout={handleFocusout}>
            <div ref={track} class="relative grid w-full items-stretch" style={{ '--gallery-row-height': galleryHeight.value ? `${galleryHeight.value}px` : undefined, 'columnGap': `${gap.value}px`, 'gridTemplateColumns': `repeat(${columns.value}, minmax(0, 1fr))`, 'gridTemplateRows': tracks.value }}>
              {visible.value.map((row, index) => (
                <div key={`row:${row.key}`} ref={measureRow} data-index={row.index} aria-hidden="true" class="pointer-events-none" style={{ gridRow: index * 2 + 2, gridColumn: '1 / -1' }} />
              ))}
              {cells.value.map(cell => 'group' in cell
                ? (
                    <div key={`group:${cell.group}`} class="grid" style={{ gridRow: cell.row, gridColumn: '1 / -1' }}>
                      {slots.group?.({ index: cell.group, gap: gap.value })}
                    </div>
                  )
                : (
                    <div key={`file:${itemKey(cell.item)}`} data-file-cell={cell.index} class="grid min-w-0 items-stretch" style={{ gridRow: cell.row, gridColumn: cell.column }}>
                      <FileListCell coverMode={props.onViewport ? coverMode : undefined} item={cell.item} index={cell.index} renderItem={slots.item} />
                    </div>
                  ))}
            </div>
            {slots.overlay?.()}
          </div>
        )}
        {!props.error && !props.loading && !props.empty && props.infinite && (
          <div ref={sentinel} role="status" aria-label="文件加载状态" aria-live="polite" class="ui-text-muted flex h-16 items-center justify-center text-xs" data-file-list-sentinel="">
            {props.loadingMore && (
              <Loading variant="spinner" size="xs" layout="inline" tone="neutral" announce={false} label="正在加载更多…" />
            )}
            {props.loadMoreError && (
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                title={typeof props.loadMoreError === 'string' ? props.loadMoreError : props.loadMoreError.message}
                onClick={props.onLoadMore}
              >
                加载失败，点击重试
              </button>
            )}
            {props.completion && !props.hasMore && !props.loadingMore && !props.loadMoreError && (
              <>
                {`已加载全部 ${props.items.length} 项`}
              </>
            )}
          </div>
        )}
      </div>
    )
  },
})

export default FileListViewport
