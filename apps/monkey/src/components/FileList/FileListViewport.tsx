import type { EmptyLayout } from '@115master/ui'
import type { Range } from '@tanstack/vue-virtual'
import type { MaybeElement } from '@vueuse/core'
import type { PropType, SlotsType, StyleValue, VNodeChild } from 'vue'
import { Empty, Loading, Progress, Skeleton, StatusFeedback } from '@115master/ui'
import { defaultRangeExtractor, useVirtualizer, useWindowVirtualizer } from '@tanstack/vue-virtual'
import { unrefElement, useEventListener, useResizeObserver, useThrottleFn } from '@vueuse/core'
import { computed, defineComponent, nextTick, onMounted, onUpdated, ref, shallowRef, watch } from 'vue'
import { errorFeedback } from '@/utils/errorFeedback'
import { group } from './layout'

export type FileListViewportItem = object

const CARD_SKELETON_WIDTHS = [
  ['w-4/5', 'w-3/5', 'w-2/5'],
  ['w-3/4', 'w-1/2', 'w-1/3'],
  ['w-5/6', 'w-2/3', 'w-1/2'],
  ['w-2/3', 'w-1/2', 'w-2/5'],
  ['w-4/5', 'w-3/5', 'w-1/3'],
  ['w-3/5', 'w-2/5', 'w-1/2'],
  ['w-5/6', 'w-1/2', 'w-2/5'],
  ['w-3/4', 'w-3/5', 'w-1/3'],
] as const

const LIST_SKELETON_WIDTHS = ['w-2/5', 'w-1/2', 'w-1/3', 'w-3/5', 'w-2/5', 'w-1/2'] as const

const FileListViewport = defineComponent({
  name: 'FileListViewport',
  inheritAttrs: false,
  props: {
    items: { type: Array as PropType<FileListViewportItem[]>, required: true },
    getKey: { type: Function as PropType<(item: never) => string>, required: true },
    active: { type: Boolean, default: true },
    viewType: { type: String as PropType<'card' | 'list'>, default: 'list' },
    columns: Number,
    getScrollElement: Function as PropType<() => HTMLElement | undefined>,
    loading: { type: Boolean, default: false },
    refreshing: { type: Boolean, default: false },
    infinite: { type: Boolean, default: false },
    hasMore: { type: Boolean, default: false },
    loadingMore: { type: Boolean, default: false },
    loadMoreError: { type: [Object, String] as PropType<Error | string | null>, default: null },
    onLoadMore: { type: Function as PropType<() => void | Promise<unknown>>, default: () => {} },
    error: { type: [Object, String] as PropType<Error | string | null>, default: null },
    empty: { type: Boolean, default: false },
    emptyTitle: { type: String, default: '暂无文件' },
    emptyDescription: String,
    emptyLayout: { type: String as PropType<EmptyLayout>, default: 'page' },
    label: { type: String, default: '文件列表' },
    loadingLabel: String,
    completion: { type: Boolean, default: true },
  },
  slots: Object as SlotsType<{
    feedback?: () => VNodeChild
    error?: (props: { error: Error | string }) => VNodeChild
    emptyAction?: () => VNodeChild
    item: (props: { item: FileListViewportItem, index: number }) => VNodeChild
    overlay: () => VNodeChild
  }>,
  setup(props, { slots, attrs }) {
    const container = ref<HTMLElement>()
    const track = ref<HTMLElement>()
    const sentinel = ref<HTMLElement>()
    const margin = shallowRef(0)
    const width = shallowRef(0)
    const focus = shallowRef<number>()
    const paused = shallowRef(!props.active)
    let offset = 0
    let lastScrollOffset = 0
    const gap = computed(() => props.viewType === 'list' ? 4 : width.value >= 640 ? 16 : 8)
    /** 卡片以可用容器宽度排版；窄屏在每张仍有 160px 时保留双列。 */
    const columns = computed(() => props.viewType === 'list'
      ? 1
      : props.columns ?? Math.max(
        width.value >= 320 + gap.value ? 2 : 1,
        Math.floor((width.value + gap.value) / (200 + gap.value)),
      ))
    const rows = computed(() => group(props.items, columns.value))

    watch(() => props.active, (active) => {
      if (active) {
        void nextTick(updateMargin)
        return
      }
      paused.value = true
      offset = lastScrollOffset
    }, { flush: 'sync' })

    function key(index: number) {
      return `${columns.value}:${index}`
    }

    function range(value: Range) {
      const indexes = defaultRangeExtractor(value)
      if (focus.value === undefined)
        return indexes
      const index = Math.floor(focus.value / columns.value)
      if (indexes.includes(index))
        return indexes
      return [...indexes, index].sort((a, b) => a - b)
    }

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
      if (marginChanged)
        margin.value = nextMargin
      return {
        marginChanged,
        layoutChanged: marginChanged || columns.value !== prevColumns || gap.value !== prevGap,
      }
    }

    const options = computed(() => ({
      count: rows.value.length,
      estimateSize: () => props.viewType === 'list' ? 64 : 320,
      gap: gap.value,
      getItemKey: key,
      overscan: props.viewType === 'list' ? 8 : 3,
      rangeExtractor: range,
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
      },
    })))
    const virtualizer = () => props.getScrollElement ? elementList.value : windowList.value
    const visible = computed(() => virtualizer().getVirtualItems())
    /** 平铺文件节点，保留 Drive 换行时不重挂载封面的行为。 */
    const cells = computed(() => visible.value.flatMap((row, index) =>
      (rows.value[row.index] ?? []).map((item, column) => ({
        item,
        index: row.index * columns.value + column,
        row: index * 2 + 2,
        column: column + 1,
      })),
    ))
    const tracks = computed(() => {
      const rendered = visible.value
      const last = rendered[rendered.length - 1]
      return [
        ...rendered.flatMap((row, index) => [
          `${Math.max(0, row.start - (rendered[index - 1]?.end ?? margin.value))}px`,
          'auto',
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
        return
      }
      if (window.scrollY !== 0)
        window.scrollTo({ top: 0, behavior: 'auto' })
      lastScrollOffset = 0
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
          virtualizer().measure()
      }
      start()
    }

    watch(() => props.loading, (value, previous) => {
      if (value) {
        if (props.active && !paused.value)
          virtualizer().measure()
        start()
        return
      }
      if (previous)
        void reset()
    }, { flush: 'post' })
    watch([() => props.viewType, columns, gap], () => {
      if (!props.active || !track.value)
        return
      virtualizer().measure()
    }, { flush: 'post' })

    function checkMore() {
      if (!props.active || paused.value || !props.infinite || !props.hasMore || props.loading || props.loadingMore || props.loadMoreError || !sentinel.value)
        return
      const scroll = props.getScrollElement?.()
      const bottom = scroll?.getBoundingClientRect().bottom ?? window.innerHeight
      if (sentinel.value.getBoundingClientRect().top <= bottom + 480)
        void props.onLoadMore()
    }

    onMounted(() => void reset().then(checkMore))
    useResizeObserver(container, (entries) => {
      if (!props.active)
        return
      const nextWidth = entries[0]?.contentRect.width
      if (nextWidth !== undefined)
        setWidth(nextWidth)
    })
    useResizeObserver(track, updateMargin)
    useEventListener(window, 'resize', updateMargin)
    const handleScroll = useThrottleFn(() => {
      checkMore()
    }, 50)

    function scroll() {
      if (!props.active)
        return
      const currentOffset = props.getScrollElement?.()?.scrollTop ?? window.scrollY
      lastScrollOffset = currentOffset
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
    }

    const measurements = new Set<HTMLElement | null>()

    function measure(value: MaybeElement) {
      if (!props.active)
        return
      measurements.add((unrefElement(value) as HTMLElement | null | undefined) ?? null)
    }

    /** ref 在网格内容写入期间触发；等整批 DOM 完成后读尺寸，避免逐行强制布局。 */
    function measureRows() {
      const elements = [...measurements]
      measurements.clear()
      if (!props.active)
        return
      const list = virtualizer()
      elements.forEach((element) => {
        if (element === null || element.isConnected)
          list.measureElement(element)
      })
    }

    onMounted(measureRows)
    onUpdated(measureRows)

    return () => (
      <div ref={container} class={[attrs.class, 'relative min-h-full w-full']} style={attrs.style as StyleValue} data-view-type={props.viewType}>
        <Progress active={props.loading || props.refreshing} />
        {props.error && (slots.feedback
          ? slots.feedback()
          : slots.error
            ? <div class="absolute inset-0 flex items-center justify-center p-4">{slots.error({ error: props.error })}</div>
            : <StatusFeedback class="absolute inset-0 m-auto" status="error" size="xs" padded={false} {...errorFeedback(props.error)} />)}
        {!props.error && props.loading && (
          <div role="status" class="@container/files w-full">
            <span class="sr-only">{props.loadingLabel ?? `正在加载${props.label}…`}</span>
            {props.viewType === 'card'
              ? (
                  <div
                    aria-hidden="true"
                    class={[
                      'grid gap-2 @min-[640px]/files:gap-4',
                      !(props.columns && props.columns > 0) && 'grid-cols-1 @min-[328px]/files:grid-cols-2 @min-[616px]/files:grid-cols-3 @min-[848px]/files:grid-cols-4 @min-[1064px]/files:grid-cols-5 @min-[1280px]/files:grid-cols-6',
                    ]}
                    style={props.columns && props.columns > 0 ? { gridTemplateColumns: `repeat(${props.columns}, minmax(0, 1fr))` } : undefined}
                  >
                    {CARD_SKELETON_WIDTHS.map((widths, index) => (
                      <div key={index} class="flex min-w-0 flex-col overflow-hidden rounded-lg">
                        <Skeleton class="aspect-video w-full" />
                        <div class="flex flex-col gap-2 p-3">
                          <Skeleton shape="line" class={['h-3.5', widths[0]]} />
                          <Skeleton shape="line" class={['h-3', widths[1]]} />
                          <Skeleton shape="line" class={['h-3', widths[2]]} />
                        </div>
                      </div>
                    ))}
                  </div>
                )
              : (
                  <div aria-hidden="true" class="flex flex-col gap-1">
                    {LIST_SKELETON_WIDTHS.map((titleWidth, index) => (
                      <div key={index} class={['@container flex items-center gap-3 px-[var(--main-content-gutter,1rem)] py-1 sm:px-[var(--main-content-gutter,1.5rem)]', index % 2 === 1 && 'bg-base-content/[0.03]']}>
                        <Skeleton class="size-14 shrink-0" />
                        <div class="flex min-w-0 flex-1 flex-col gap-2 @[560px]:flex-row @[560px]:items-center @[560px]:gap-4">
                          <div class="flex min-w-0 flex-1 flex-col gap-1.5">
                            <Skeleton shape="line" class={['h-3.5', titleWidth]} />
                            <Skeleton shape="line" class="h-3 w-1/3 max-w-44" />
                          </div>
                          <div class="flex shrink-0 items-center gap-x-4">
                            <Skeleton shape="line" class="h-3 w-14" />
                            <Skeleton shape="line" class="h-3 w-28" />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
          </div>
        )}
        {!props.error && !props.loading && props.empty && (slots.feedback
          ? slots.feedback()
          : (
              <div class="absolute inset-0 flex items-start justify-center pt-8" data-file-list-empty="">
                <Empty layout={props.emptyLayout} title={props.emptyTitle} description={props.emptyDescription} v-slots={slots.emptyAction ? { actions: slots.emptyAction } : undefined} />
              </div>
            ))}
        {!props.error && !props.loading && !props.empty && (
          <div aria-label={props.label} class="@container/files relative min-h-full w-full focus-within:outline-none" data-file-list-total={props.items.length} data-view-type={props.viewType} role="list" tabindex={0} onFocusin={handleFocusin} onFocusout={handleFocusout}>
            <div ref={track} class="relative grid w-full items-stretch" style={{ columnGap: `${gap.value}px`, gridTemplateColumns: `repeat(${columns.value}, minmax(0, 1fr))`, gridTemplateRows: tracks.value }}>
              {visible.value.map((row, index) => (
                <div key={`row:${row.key}`} ref={value => measure(value as MaybeElement)} data-index={row.index} aria-hidden="true" class="pointer-events-none" style={{ gridRow: index * 2 + 2, gridColumn: '1 / -1' }} />
              ))}
              {cells.value.map(cell => (
                <div key={`file:${props.getKey(cell.item as never)}`} class="grid min-w-0 items-stretch" style={{ gridRow: cell.row, gridColumn: cell.column }}>
                  {slots.item?.({ item: cell.item, index: cell.index })}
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
