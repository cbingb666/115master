<template>
  <div class="relative min-h-full w-full" :data-view-type="viewType">
    <template v-if="error">
      <div v-if="$slots.error" class="absolute inset-0 flex items-center justify-center p-4">
        <slot name="error" :error="error" />
      </div>
      <StatusFeedback v-else class="absolute inset-0 m-auto" status="error" size="xs" :padded="false" v-bind="errorFeedback(error)" />
    </template>
    <Progress v-if="!error" :active="loading || refreshing" />
    <div v-if="!error && !loading && empty" class="absolute inset-0 flex justify-center pt-30" data-file-list-empty>
      <Empty :description="emptyDescription" size="xl">
        <template v-if="$slots.emptyAction" #default>
          <slot name="emptyAction" />
        </template>
      </Empty>
    </div>
    <div
      v-if="!error && !loading && !empty"
      :aria-label="label" class="relative min-h-full w-full focus-within:outline-none"
      :data-file-list-total="items.length" :data-view-type="viewType" role="list" tabindex="0"
      @focusin="handleFocusin" @focusout="handleFocusout"
    >
      <div ref="track" class="relative grid w-full items-stretch" :style="{ columnGap: `${gap}px`, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridTemplateRows: tracks }">
        <div
          v-for="(row, index) in visible" :key="`row:${row.key}`"
          :ref="value => measure(value as MaybeElement)" :data-index="row.index"
          aria-hidden="true" class="pointer-events-none"
          :style="{ gridRow: index * 2 + 2, gridColumn: '1 / -1' }"
        />
        <div
          v-for="cell in cells" :key="`file:${getKey(cell.item)}`"
          class="grid min-w-0 items-stretch"
          :style="{ gridRow: cell.row, gridColumn: cell.column }"
        >
          <slot name="item" :item="cell.item" :index="cell.index" />
        </div>
      </div>
      <slot name="overlay" />
    </div>
    <div
      v-if="!error && !loading && !empty && infinite"
      ref="sentinel" aria-live="polite" class="text-base-content/50 flex h-16 items-center justify-center text-xs" data-file-list-sentinel
    >
      <span v-if="loadingMore" class="flex items-center gap-2"><span class="loading loading-spinner loading-sm" aria-hidden="true" />正在加载更多</span>
      <button v-if="loadMoreError" type="button" class="btn btn-ghost btn-sm" @click="onLoadMore">
        加载失败，点击重试
      </button>
      <template v-if="completion && !hasMore && !loadingMore && !loadMoreError">
        已加载全部 {{ items.length }} 项
      </template>
    </div>
  </div>
</template>

<script setup lang="ts" generic="T">
import type { Range } from '@tanstack/vue-virtual'
import type { MaybeElement } from '@vueuse/core'
import type { VNodeChild } from 'vue'
import { Empty, Progress, StatusFeedback } from '@115master/ui'
import { defaultRangeExtractor, useVirtualizer, useWindowVirtualizer } from '@tanstack/vue-virtual'
import { unrefElement, useEventListener, useResizeObserver, useThrottleFn } from '@vueuse/core'
import { computed, nextTick, onMounted, onUpdated, ref, shallowRef, watch } from 'vue'
import { errorFeedback } from '@/utils/errorFeedback'
import { group } from './layout'

const props = withDefaults(defineProps<{
  items: T[]
  getKey: (item: T) => string
  /** 常驻历史页面失活时暂停滚动副作用，返回后等待实际滚动才继续补页。 */
  active?: boolean
  viewType?: 'card' | 'list'
  columns?: number
  getScrollElement?: () => HTMLElement | undefined
  loading?: boolean
  refreshing?: boolean
  infinite?: boolean
  hasMore?: boolean
  loadingMore?: boolean
  loadMoreError?: Error | string | null
  onLoadMore?: () => void | Promise<unknown>
  error?: Error | string | null
  empty?: boolean
  emptyDescription?: string
  label?: string
  completion?: boolean
}>(), {
  active: true,
  viewType: 'list',
  loading: false,
  refreshing: false,
  infinite: false,
  hasMore: false,
  loadingMore: false,
  loadMoreError: null,
  onLoadMore: () => {},
  error: null,
  empty: false,
  emptyDescription: '暂无文件',
  label: '文件列表',
  completion: true,
})

defineSlots<{
  error?: (props: { error: Error | string }) => VNodeChild
  emptyAction?: () => VNodeChild
  item: (props: { item: T, index: number }) => VNodeChild
  overlay: () => VNodeChild
}>()

const track = ref<HTMLElement>()
const sentinel = ref<HTMLElement>()
const margin = shallowRef(0)
const width = shallowRef(0)
const focus = shallowRef<number>()
const paused = shallowRef(!props.active)
let offset = 0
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
  offset = props.getScrollElement?.()?.scrollTop ?? window.scrollY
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

function updateMargin() {
  if (!props.active || !track.value)
    return
  const rect = track.value.getBoundingClientRect()
  width.value = rect.width
  const scroll = props.getScrollElement?.()
  if (!scroll) {
    margin.value = rect.top + window.scrollY
    return
  }
  margin.value = rect.top
    - scroll.getBoundingClientRect().top
    + scroll.scrollTop
    - scroll.clientTop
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
})))
const elementList = useVirtualizer<HTMLElement, HTMLElement>(computed(() => ({
  ...options.value,
  enabled: props.getScrollElement !== undefined,
  getScrollElement: () => props.getScrollElement?.() ?? null,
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
  const scroll = props.getScrollElement?.()
  if (scroll) {
    scroll.scrollTo({ top: 0, behavior: 'auto' })
    return
  }
  window.scrollTo({ top: 0, behavior: 'auto' })
}

async function reset() {
  if (!props.active || paused.value)
    return
  updateMargin()
  await nextTick()
  if (!props.active || paused.value)
    return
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
  if (!props.active)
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
useResizeObserver(track, updateMargin)
useEventListener(window, 'resize', updateMargin)
const handleScroll = useThrottleFn(() => {
  checkMore()
}, 50)

function scroll() {
  if (!props.active)
    return
  if (paused.value) {
    if ((props.getScrollElement?.()?.scrollTop ?? window.scrollY) === offset)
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
</script>
