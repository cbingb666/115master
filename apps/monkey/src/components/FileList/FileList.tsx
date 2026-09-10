import type { Share } from '@115master/drive115'
import type { Range } from '@tanstack/vue-virtual'
import type { PropType, SlotsType, VNodeChild } from 'vue'
import { Empty, Progress, StatusFeedback } from '@115master/ui'
import { defaultRangeExtractor, useVirtualizer, useWindowVirtualizer } from '@tanstack/vue-virtual'
import { breakpointsTailwind, useBreakpoints, useEventListener, useResizeObserver, useThrottleFn } from '@vueuse/core'
import {
  computed,
  defineComponent,
  nextTick,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue'
import { errorFeedback } from '@/utils/errorFeedback'
import { getFilesItemId } from '@/utils/filesItem'
import { group } from './layout'

const FileList = defineComponent({
  name: 'FileList',
  props: {
    items: {
      type: Array as PropType<Share.Entity.FilesItem[]>,
      default: () => [],
    },
    viewType: {
      type: String as PropType<'card' | 'list'>,
      default: 'list',
    },
    getScrollElement: {
      type: Function as PropType<() => HTMLElement | undefined>,
      default: undefined,
    },
    loading: {
      type: Boolean,
      default: false,
    },
    refreshing: {
      type: Boolean,
      default: false,
    },
    infinite: {
      type: Boolean,
      default: false,
    },
    hasMore: {
      type: Boolean,
      default: false,
    },
    loadingMore: {
      type: Boolean,
      default: false,
    },
    loadMoreError: {
      type: Object as PropType<Error | string | null>,
      default: null,
    },
    onLoadMore: {
      type: Function as PropType<() => void | Promise<unknown>>,
      default: () => {},
    },
    error: {
      type: Object as PropType<Error | string | null>,
      default: null,
    },
    empty: {
      type: Boolean,
      default: false,
    },
    emptyDescription: {
      type: String,
      default: '暂无文件',
    },
  },
  slots: Object as SlotsType<{
    item: (props: { item: Share.Entity.FilesItem, index: number }) => VNodeChild
    overlay: () => VNodeChild
  }>,
  setup: (props, { slots }) => {
    const track = ref<HTMLElement>()
    const sentinel = ref<HTMLElement>()
    const margin = shallowRef(0)
    const focus = shallowRef<number>()
    const breakpoints = useBreakpoints(breakpointsTailwind)
    const sm = breakpoints.greaterOrEqual('sm')
    const xxl = breakpoints.greaterOrEqual('2xl')
    const columns = computed(() => props.viewType === 'list' ? 1 : xxl.value ? 5 : sm.value ? 4 : 2)
    const gap = computed(() => props.viewType === 'list' ? 4 : sm.value ? 16 : 8)
    const rows = computed(() => group(props.items, columns.value))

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

    function updateMargin() {
      if (!track.value)
        return
      const scroll = props.getScrollElement?.()
      if (!scroll) {
        margin.value = track.value.getBoundingClientRect().top + window.scrollY
        return
      }
      margin.value = track.value.getBoundingClientRect().top
        - scroll.getBoundingClientRect().top
        + scroll.scrollTop
        - scroll.clientTop
    }

    const options = computed(() => ({
      count: rows.value.length,
      estimateSize: () => props.viewType === 'list' ? 64 : 320,
      gap: gap.value,
      getItemKey: (index: number) => key(index),
      overscan: props.viewType === 'list' ? 8 : 3,
      rangeExtractor: range,
      scrollMargin: margin.value,
    }))
    const windowList = useWindowVirtualizer<HTMLElement>(computed(() => ({
      ...options.value,
      enabled: props.getScrollElement === undefined,
    })))
    const elementList = useVirtualizer<HTMLElement, HTMLElement>(computed(() => ({
      ...options.value,
      enabled: props.getScrollElement !== undefined,
      getScrollElement: () => props.getScrollElement?.() ?? null,
    })))
    const virtualizer = () => props.getScrollElement ? elementList.value : windowList.value

    const visible = computed(() => virtualizer().getVirtualItems())
    /** 用空白轨道表示未渲染的行，让文件节点始终共享父节点，跨行移动也不会重挂载封面。 */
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
      const scroll = props.getScrollElement?.()
      if (scroll) {
        scroll.scrollTo({ top: 0, behavior: 'auto' })
        return
      }
      window.scrollTo({ top: 0, behavior: 'auto' })
    }

    async function reset() {
      updateMargin()
      await nextTick()
      virtualizer().measure()
      start()
    }

    watch(() => props.loading, (value, previous) => {
      if (value) {
        start()
        return
      }
      if (previous)
        void reset()
    }, { flush: 'post' })
    watch([() => props.viewType, columns], () => {
      virtualizer().measure()
    }, { flush: 'post' })

    function checkMore() {
      if (!props.infinite || !props.hasMore || props.loading || props.loadingMore || props.loadMoreError || !sentinel.value)
        return
      const scroll = props.getScrollElement?.()
      const bottom = scroll?.getBoundingClientRect().bottom ?? window.innerHeight
      if (sentinel.value.getBoundingClientRect().top <= bottom + 480)
        void props.onLoadMore()
    }

    onMounted(() => void reset().then(checkMore))
    useResizeObserver(track, updateMargin)
    useEventListener(window, 'resize', updateMargin)
    const handleScroll = useThrottleFn(() => {
      checkMore()
    }, 50)
    useEventListener(window, 'scroll', () => {
      if (!props.getScrollElement)
        handleScroll()
    }, { passive: true })
    useEventListener(() => props.getScrollElement?.(), 'scroll', handleScroll, { passive: true })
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

    return () => (
      <div class="relative min-h-full w-full" data-view-type={props.viewType}>
        {props.error && (
          <StatusFeedback
            class="absolute inset-0 m-auto"
            status="error"
            size="xs"
            padded={false}
            {...errorFeedback(props.error)}
          />
        )}

        {!props.error && <Progress active={props.loading || props.refreshing} />}

        {!props.error && !props.loading && props.empty && (
          <div
            class="absolute inset-0 flex justify-center pt-30"
            data-file-list-empty
          >
            <Empty
              description={props.emptyDescription}
              size="xl"
            />
          </div>
        )}

        {!props.error && !props.loading && !props.empty && (
          <div
            aria-label="文件列表"
            class="relative min-h-full w-full focus-within:outline-none"
            data-file-list-total={props.items.length}
            data-view-type={props.viewType}
            role="list"
            tabindex="0"
            onFocusin={handleFocusin}
            onFocusout={handleFocusout}
          >
            <div
              ref={track}
              class="relative grid w-full items-stretch"
              style={{
                columnGap: `${gap.value}px`,
                gridTemplateColumns: `repeat(${columns.value}, minmax(0, 1fr))`,
                gridTemplateRows: tracks.value,
              }}
            >
              {visible.value.flatMap((row, index) => [
                /** 测量节点属于行，文件节点属于文件；两者都平铺，换行不改变文件的父节点。 */
                <div
                  key={`row:${row.key}`}
                  ref={element => virtualizer().measureElement(element instanceof HTMLElement ? element : null)}
                  data-index={row.index}
                  aria-hidden="true"
                  class="pointer-events-none"
                  style={{ gridRow: index * 2 + 2, gridColumn: '1 / -1' }}
                />,
                ...(rows.value[row.index]?.map((item, column) => (
                  <div
                    key={`file:${getFilesItemId(item)}`}
                    class="grid min-w-0 items-stretch"
                    style={{ gridRow: index * 2 + 2, gridColumn: column + 1 }}
                  >
                    {slots.item?.({ item, index: row.index * columns.value + column })}
                  </div>
                )) ?? []),
              ])}
            </div>
            {slots.overlay?.()}
          </div>
        )}

        {!props.error && !props.loading && !props.empty && props.infinite && (
          <div
            ref={sentinel}
            aria-live="polite"
            class="text-base-content/50 flex h-16 items-center justify-center text-xs"
            data-file-list-sentinel
          >
            {props.loadingMore && (
              <span class="flex items-center gap-2">
                <span class="loading loading-spinner loading-sm" aria-hidden="true" />
                正在加载更多
              </span>
            )}
            {props.loadMoreError && (
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                onClick={() => props.onLoadMore()}
              >
                加载失败，点击重试
              </button>
            )}
            {!props.hasMore && !props.loadingMore && !props.loadMoreError && `已加载全部 ${props.items.length} 项`}
          </div>
        )}
      </div>
    )
  },
})

export default FileList
