<template>
  <aside
    class="ui-surface-panel flex h-full min-h-0 w-full flex-col overflow-hidden rounded-[inherit]"
    aria-label="字幕预览"
    @keydown="onPanelKeydown"
    @keyup.esc.stop
  >
    <SubtitlePanelHeader
      ref="header"
      :title="canApply ? '字幕内容' : '字幕预览'"
      :close-label="canReturn ? '关闭字幕内容面板' : '关闭字幕预览'"
      :can-return="canReturn"
      :back-label="backLabel"
      @back="$emit('back')"
      @close="$emit('close')"
    >
      <template #actions>
        <slot name="actions" />
      </template>
    </SubtitlePanelHeader>

    <div v-if="item" class="shrink-0 space-y-2 px-4 py-3">
      <h3 class="line-clamp-2 text-base leading-6 font-medium [overflow-wrap:anywhere]" :title="item.label">
        {{ item.label }}
      </h3>
      <div class="flex items-center justify-between gap-2">
        <div class="flex min-w-0 flex-wrap gap-2">
          <span v-if="item.format" class="badge badge-sm bg-base-content/20 text-base-content max-w-16 shrink-0 truncate border-0" :title="item.format.toUpperCase()">
            {{ item.format.toUpperCase() }}
          </span>
          <span v-if="item.source" class="badge badge-sm bg-base-content/20 text-base-content max-w-24 min-w-0 truncate border-0" :title="subtitleSourceLabel(item.source)">
            {{ subtitleSourceLabel(item.source) }}
          </span>
        </div>
        <div v-if="cues.length && !loading && !error" class="flex shrink-0 items-center gap-2">
          <Button v-if="mode === 'cues'" ref="searchButton" size="sm" shape="square" color="neutral" variant="solid" class="rounded-lg" aria-label="搜索台词" title="搜索台词" :aria-expanded="searchOpen" @click="searchOpen ? closeSearch() : openSearch()">
            <Icon :name="I.SEARCH" size="sm" aria-hidden="true" />
          </Button>
          <Button size="sm" color="neutral" variant="solid" class="rounded-lg" @click="mode = mode === 'cues' ? 'raw' : 'cues'">
            {{ mode === 'cues' ? '显示原文' : '显示时间轴' }}
          </Button>
        </div>
      </div>
    </div>

    <div v-if="searchOpen && mode === 'cues'" class="flex shrink-0 items-center gap-1 px-4 pb-3">
      <Input ref="searchInput" v-model="query" size="sm" class="app-field-soft min-w-0 flex-1" aria-label="搜索台词" placeholder="搜索台词" autocomplete="off" @keydown.enter="onSearchEnter">
        <template #prefix>
          <Icon :name="I.SEARCH" size="sm" aria-hidden="true" />
        </template>
        <template v-if="query" #suffix>
          <Button size="xs" shape="square" variant="ghost" class="ui-text-muted border-0" aria-label="清空搜索" @click="clearSearch">
            <Icon :name="I.CLOSE" size="xs" aria-hidden="true" />
          </Button>
        </template>
      </Input>
      <span v-if="query" role="status" aria-label="搜索匹配数" class="ui-text-muted shrink-0 px-1 text-xs tabular-nums">{{ matches.length ? matchIndex + 1 : 0 }} / {{ matches.length }}</span>
      <Button size="sm" shape="square" variant="ghost" aria-label="上一处匹配" title="上一处匹配" :disabled="!matches.length" @click="moveMatch(-1)">
        <Icon :name="I.KEY_UP" size="sm" aria-hidden="true" />
      </Button>
      <Button size="sm" shape="square" variant="ghost" aria-label="下一处匹配" title="下一处匹配" :disabled="!matches.length" @click="moveMatch(1)">
        <Icon :name="I.KEY_DOWN" size="sm" aria-hidden="true" />
      </Button>
      <Button size="sm" shape="square" variant="ghost" aria-label="关闭搜索" title="关闭搜索" @click="closeSearch">
        <Icon :name="I.CLOSE" size="sm" aria-hidden="true" />
      </Button>
    </div>

    <div ref="content" :class="[scrollbar('sm'), mode !== 'cues' && 'py-1']" class="min-h-0 flex-1 overflow-auto overscroll-contain px-4" :aria-busy="loading" role="region" aria-label="字幕正文" tabindex="0" @wheel.passive="cancelPendingLocation" @touchstart.passive="cancelPendingLocation" @pointerdown="cancelPendingLocation">
      <div v-if="loading" role="status" class="ui-text-muted flex h-full min-h-24 flex-col items-center justify-center gap-3 py-8 text-sm">
        <span class="loading loading-spinner loading-sm" aria-hidden="true" />
        字幕加载中…
      </div>
      <StatusFeedback v-else-if="error" status="error" :message="error" size="sm" class="h-full min-h-24 py-8 [overflow-wrap:anywhere]" retry-label="重试" :on-retry="reload" />
      <Empty v-else-if="!text.trim()" description="字幕没有内容" size="sm" class="h-full min-h-24 py-8" role="status">
        <template #icon>
          <Icon :name="I.SUBTITLES" aria-hidden="true" />
        </template>
      </Empty>
      <ol v-else-if="mode === 'cues'" class="relative -mx-4" :style="{ height: `${virtualizer.getTotalSize()}px` }" @focusin="onCueFocus" @focusout="onCueBlur" @keydown="onCueKeydown">
        <li v-for="row in virtualRows" :key="String(row.key)" :ref="element => measureCue(element as HTMLElement | null)" :data-index="row.index" :aria-posinset="row.index + 1" :aria-setsize="cues.length" class="group absolute top-0 left-0 flex w-full items-center gap-3 px-4 py-3 transition-colors duration-200 ease-[var(--ui-ease-standard)] motion-reduce:transition-none" :class="isCurrentCue(cues[row.index]!) ? 'bg-primary/15 hover:bg-primary/20' : [row.index % 2 === 1 && 'bg-base-content/[0.03]', canSeek && 'hover:bg-base-content/5 dark:hover:bg-base-content/10']" :style="{ transform: `translateY(${row.start}px)` }" :aria-current="isCurrentCue(cues[row.index]!) ? 'time' : undefined">
          <div class="min-w-0 flex-1 space-y-1.5">
            <span class="app-font-time block text-xs [overflow-wrap:anywhere]" :class="isCurrentCue(cues[row.index]!) ? 'text-primary' : 'ui-text-muted'">{{ cues[row.index]!.start }} → {{ cues[row.index]!.end }}</span>
            <span class="block text-sm leading-6 break-words whitespace-pre-wrap select-text">
              <template v-for="(part, partIndex) in cueParts(row.index)" :key="partIndex"><mark v-if="part.match !== undefined" :data-match-index="part.match" class="[background-color:Mark] [color:MarkText]" :class="part.match === matchIndex && 'outline-1 outline-current'">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template>
            </span>
          </div>
          <Button v-if="canSeek" size="sm" color="primary" variant="solid" class="x-player-subtitle-seek shrink-0 rounded-full group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:opacity-0" :aria-label="seekLabel(cues[row.index]!.start)" :aria-disabled="seekDisabled" :title="seekLabel(cues[row.index]!.start)" @click="!seekDisabled && $emit('seek', cues[row.index]!.startSeconds)">
            跳转
          </Button>
          <p v-if="gapBeforeCue === cues[row.index]" role="img" aria-label="播放位置，等待下一句" aria-current="time" class="pointer-events-none absolute inset-x-0 top-0 flex h-1 -translate-y-1/2 items-center">
            <progress class="progress progress-primary h-1 w-full [--radius-box:0px]" :value="gapProgress" max="100" aria-hidden="true" />
          </p>
        </li>
      </ol>
      <pre v-else class="py-3 font-mono text-xs leading-6 break-all whitespace-pre-wrap select-text">{{ text }}</pre>
    </div>

    <p v-if="canApply && applyError" role="alert" class="text-error shrink-0 px-4 py-2 text-xs [overflow-wrap:anywhere]">
      {{ applyError }}
    </p>
    <footer class="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--ui-surface-border)] px-4 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      <Button v-if="canLocateCurrent" size="sm" variant="ghost" class="mr-auto rounded-lg" @click="locateCurrent">
        <Icon :name="I.LOCATION_ON" size="sm" aria-hidden="true" />定位当前
      </Button>
      <Button size="sm" :variant="canApply ? 'ghost' : 'solid'" class="rounded-lg" :disabled="!blob || loading" @click="download">
        <Icon :name="I.DOWNLOAD" size="sm" aria-hidden="true" />下载
      </Button>
      <Button v-if="canApply" size="sm" color="primary" variant="solid" class="rounded-lg" :disabled="!blob || loading || !!error || !text.trim()" :aria-disabled="applyPending || currentId === previewId" :aria-busy="applyPending" @click="apply">
        {{ applyPending ? '正在启用…' : currentId === previewId ? '使用中' : applyError ? '重试启用' : '使用此字幕' }}
      </Button>
    </footer>
  </aside>
</template>

<script setup lang="ts">
import type { InputHandle } from '@115master/ui'
import type { Range } from '@tanstack/vue-virtual'
import type { SubtitlePreviewCue } from './parseSubtitlePreview'
import type { SubtitlePreviewItem, SubtitlePreviewLoader } from './types'
import { Button, Empty, Input, scrollbar, StatusFeedback } from '@115master/ui'
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/vue-virtual'
import { computed, nextTick, onMounted, shallowRef, useTemplateRef, watch } from 'vue'
import SubtitlePanelHeader from '@/components/SubtitlePanelHeader.vue'
import { I, Icon } from '@/icons'
import { toSubtitleMilliseconds } from '@/utils/subtitleTime'
import { parseSubtitlePreview } from './parseSubtitlePreview'
import { subtitleSourceLabel } from './subtitleSourceLabel'
import { useSubtitlePreviewContent } from './useSubtitlePreviewContent'

const props = withDefaults(defineProps<{
  items: readonly SubtitlePreviewItem[]
  previewId: string
  currentId?: string | null
  currentTime?: number
  canApply?: boolean
  canSeek?: boolean
  backLabel?: string
  canReturn?: boolean
  seekDisabled?: boolean
  applyPending?: boolean
  applyError?: string | null
  load: SubtitlePreviewLoader
  initialView?: { mode: 'cues' | 'raw', scrollTop: number }
}>(), { currentId: null, canApply: false, canSeek: false, canReturn: false, seekDisabled: false, applyPending: false, applyError: null })
const emit = defineEmits<{ close: [], back: [], apply: [id: string], seek: [seconds: number] }>()
const item = computed(() => props.items.find(item => item.id === props.previewId))
const seekEnablesSubtitle = computed(() => props.canApply && props.currentId !== props.previewId)
const seekAction = computed(() => seekEnablesSubtitle.value ? '使用并跳转' : '跳转')
const { text, blob, loading, error, reload } = useSubtitlePreviewContent(item, () => props.load)
const cues = computed(() => parseSubtitlePreview(text.value, item.value?.format || ''))
const currentMilliseconds = computed(() => props.currentTime === undefined ? undefined : toSubtitleMilliseconds(props.currentTime))
const searchOpen = shallowRef(false)
const query = shallowRef('')
const matchIndex = shallowRef(0)
const matches = computed(() => {
  if (!searchOpen.value || !query.value)
    return []
  const pattern = new RegExp(query.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
  return cues.value.flatMap((cue, cueIndex) => {
    const found: { cueIndex: number, start: number, end: number }[] = []
    pattern.lastIndex = 0
    for (const match of cue.text.matchAll(pattern))
      found.push({ cueIndex, start: match.index, end: match.index + match[0].length })
    return found
  })
})
const matchesByCue = computed(() => {
  const grouped = new Map<number, { start: number, end: number, match: number }[]>()
  matches.value.forEach((match, index) => {
    const group = grouped.get(match.cueIndex) ?? []
    group.push({ start: match.start, end: match.end, match: index })
    grouped.set(match.cueIndex, group)
  })
  return grouped
})
function cueParts(index: number) {
  const value = cues.value[index]!.text
  const parts: { text: string, match?: number }[] = []
  let start = 0
  for (const match of matchesByCue.value.get(index) ?? []) {
    parts.push({ text: value.slice(start, match.start) }, { text: value.slice(match.start, match.end), match: match.match })
    start = match.end
  }
  parts.push({ text: value.slice(start) })
  return parts
}
const gap = computed(() => {
  const time = currentMilliseconds.value
  if (props.currentId !== props.previewId || time === undefined || !Number.isFinite(time))
    return undefined

  let previous: SubtitlePreviewCue | undefined
  let next: SubtitlePreviewCue | undefined
  for (const cue of cues.value) {
    const start = toSubtitleMilliseconds(cue.startSeconds)
    const end = toSubtitleMilliseconds(cue.endSeconds)
    if (start <= time && time < end)
      return undefined
    if (start > time && (!next || cue.startSeconds < next.startSeconds))
      next = cue
    if (end <= time && (!previous || cue.endSeconds > previous.endSeconds))
      previous = cue
  }
  return previous && next ? { previous, next, time } : undefined
})
const gapBeforeCue = computed(() => gap.value?.next)
const gapProgress = computed(() => gap.value
  ? (gap.value.time - toSubtitleMilliseconds(gap.value.previous.endSeconds)) / (toSubtitleMilliseconds(gap.value.next.startSeconds) - toSubtitleMilliseconds(gap.value.previous.endSeconds)) * 100
  : 0)
const preferredMode = shallowRef<'cues' | 'raw'>(props.initialView?.mode ?? 'cues')
let initialView = props.initialView
const mode = computed<'cues' | 'raw'>({
  get: () => preferredMode.value === 'cues' && cues.value.length ? 'cues' : 'raw',
  set: (value: 'cues' | 'raw') => preferredMode.value = value,
})
const canLocateCurrent = computed(() => mode.value === 'cues' && !loading.value && !error.value
  && (!!gapBeforeCue.value || cues.value.some(isCurrentCue)))
const header = useTemplateRef('header')
const content = useTemplateRef('content')
const searchButton = useTemplateRef('searchButton')
const searchInput = useTemplateRef<InputHandle>('searchInput')
const focusedCue = shallowRef<number>()
const locatingCue = shallowRef<number>()
let movingFocus = false
const virtualizer = useVirtualizer<HTMLElement, HTMLElement>(computed(() => {
  const focused = focusedCue.value
  const locating = locatingCue.value
  return {
    count: mode.value === 'cues' ? cues.value.length : 0,
    getScrollElement: () => content.value ?? null,
    estimateSize: () => 72,
    useAnimationFrameWithResizeObserver: true,
    overscan: 5,
    rangeExtractor: (range: Range) => {
      const indexes = defaultRangeExtractor(range)
      for (const index of [focused, locating]) {
        if (index !== undefined && index >= 0 && index < range.count && !indexes.includes(index))
          indexes.push(index)
      }
      return indexes.sort((a, b) => a - b)
    },
  }
}))
const virtualRows = computed(() => virtualizer.value.getVirtualItems())
let pendingInitialPosition = false
let positionRevision = 0
let locateRevision = 0

watch(() => props.previewId, () => {
  initialView = undefined
  focusedCue.value = undefined
  searchOpen.value = false
  query.value = ''
  locateRevision++
  locatingCue.value = undefined
})
watch(text, () => {
  virtualizer.value.measure()
  if (content.value)
    content.value.scrollTop = 0
})
/** 进入时间轴或载入使用中的字幕后定位一次，不随播放进度反复抢回滚动位置。 */
watch([mode, text, () => props.currentId], () => {
  positionRevision++
  pendingInitialPosition = true
  void restoreInitialPosition()
}, { flush: 'post' })
watch(() => virtualizer.value.scrollRect?.height, () => {
  if (pendingInitialPosition)
    void restoreInitialPosition()
}, { flush: 'post' })
watch(mode, (value) => {
  if (value !== 'cues') {
    searchOpen.value = false
    query.value = ''
    locateRevision++
    locatingCue.value = undefined
  }
})
watch(query, () => {
  matchIndex.value = 0
  locateRevision++
  locatingCue.value = undefined
  if (searchOpen.value && query.value) {
    positionRevision++
    pendingInitialPosition = false
    void locateMatch()
  }
}, { flush: 'post' })
onMounted(async () => {
  await nextTick()
  header.value?.focusClose()
})

function captureView() {
  return { mode: preferredMode.value, scrollTop: content.value?.scrollTop ?? 0 }
}

async function showCurrentTimeline() {
  initialView = undefined
  preferredMode.value = 'cues'
  await nextTick()
  header.value?.focusClose()
  void locateCurrent()
}

defineExpose({ captureView, showCurrentTimeline })

function isCurrentCue(cue: SubtitlePreviewCue) {
  const time = currentMilliseconds.value
  return props.currentId === props.previewId && time !== undefined && time >= toSubtitleMilliseconds(cue.startSeconds) && time < toSubtitleMilliseconds(cue.endSeconds)
}

function seekLabel(time: string) {
  return props.canSeek ? `${seekAction.value}到 ${time}` : undefined
}

async function openSearch() {
  searchOpen.value = true
  await nextTick()
  searchInput.value?.focus({ preventScroll: true })
}

function closeSearch() {
  searchOpen.value = false
  query.value = ''
  locateRevision++
  locatingCue.value = undefined
  void nextTick(() => searchButton.value?.$el.focus({ preventScroll: true }))
}

function clearSearch() {
  query.value = ''
  searchInput.value?.focus({ preventScroll: true })
}

function moveMatch(direction: 1 | -1) {
  if (!matches.value.length)
    return
  matchIndex.value = (matchIndex.value + direction + matches.value.length) % matches.value.length
  void locateMatch()
}

function onSearchEnter(event: KeyboardEvent) {
  if (event.isComposing)
    return
  event.preventDefault()
  moveMatch(event.shiftKey ? -1 : 1)
}

function onPanelKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.stopPropagation()
    event.preventDefault()
    if (searchOpen.value)
      closeSearch()
    else
      emit('close')
  }
  else if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f' && mode.value === 'cues' && cues.value.length) {
    event.preventDefault()
    event.stopPropagation()
    void openSearch()
  }
}

async function locateMatch() {
  const container = content.value
  const index = matchIndex.value
  const match = matches.value[index]
  if (!container || !match || mode.value !== 'cues')
    return
  const revision = ++locateRevision
  locatingCue.value = match.cueIndex
  try {
    await nextTick()
    if (revision !== locateRevision || content.value !== container)
      return
    const offset = virtualizer.value.getOffsetForIndex(match.cueIndex, 'center')?.[0]
    if (offset === undefined)
      return
    container.scrollTo({ top: offset, behavior: 'instant' })
    await nextTick()
    for (let frame = 0; frame < 4; frame++)
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    if (revision !== locateRevision || content.value !== container || mode.value !== 'cues' || matches.value[index] !== match)
      return
    const target = container.querySelector<HTMLElement>(`mark[data-match-index="${index}"]`)
    const bounds = container.getBoundingClientRect()
    const scale = bounds.height / container.offsetHeight
    if (!target || !scale)
      return
    container.scrollTop += (target.getBoundingClientRect().top - bounds.top) / scale
      - container.clientTop - (container.clientHeight - target.offsetHeight) / 2
  }
  finally {
    if (revision === locateRevision)
      locatingCue.value = undefined
  }
}

function cancelPendingLocation() {
  locateRevision++
  locatingCue.value = undefined
}

async function restoreInitialPosition() {
  if (!pendingInitialPosition || loading.value || !content.value)
    return
  if (mode.value === 'cues' && !virtualizer.value.scrollRect?.height)
    return
  const revision = positionRevision
  pendingInitialPosition = false
  await nextTick()
  if (!content.value || revision !== positionRevision)
    return
  if (initialView) {
    content.value.scrollTop = initialView.scrollTop
    initialView = undefined
  }
  else {
    void locateCurrent()
  }
}

function measureCue(element: HTMLElement | null) {
  virtualizer.value.measureElement(element)
}

function onCueFocus(event: FocusEvent) {
  const row = (event.target as HTMLElement | null)?.closest<HTMLElement>('li[data-index]')
  focusedCue.value = row ? Number(row.dataset.index) : undefined
}

function onCueBlur(event: FocusEvent) {
  if (!movingFocus && !(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null))
    focusedCue.value = undefined
}

async function onCueKeydown(event: KeyboardEvent) {
  if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey || !props.canSeek)
    return
  const row = (event.target as HTMLElement | null)?.closest<HTMLElement>('li[data-index]')
  if (!row)
    return
  const index = Number(row.dataset.index) + (event.shiftKey ? -1 : 1)
  if (index < 0 || index >= cues.value.length)
    return
  event.preventDefault()
  movingFocus = true
  focusedCue.value = index
  virtualizer.value.scrollToIndex(index, { align: 'auto', behavior: 'auto' })
  await nextTick()
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  content.value?.querySelector<HTMLButtonElement>(`li[data-index="${index}"] button`)?.focus({ preventScroll: true })
  movingFocus = false
}

async function locateCurrent() {
  const container = content.value
  const gap = gapBeforeCue.value
  const index = gap ? cues.value.indexOf(gap) : cues.value.findIndex(isCurrentCue)
  if (!canLocateCurrent.value || !container || index < 0)
    return
  const revision = ++locateRevision
  locatingCue.value = index
  try {
    await nextTick()
    if (revision !== locateRevision || content.value !== container || mode.value !== 'cues')
      return
    const offset = virtualizer.value.getOffsetForIndex(index, 'center')?.[0]
    if (offset === undefined)
      return
    container.scrollTo({ top: offset, behavior: 'instant' })
    await nextTick()
    for (let frame = 0; frame < 4; frame++)
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    if (revision !== locateRevision || content.value !== container || mode.value !== 'cues')
      return
    const row = container.querySelector<HTMLElement>(`li[data-index="${index}"]`)
    const target = gap ? row?.querySelector<HTMLElement>('p[aria-current="time"]') : row
    if (!target || (gap ? gapBeforeCue.value !== gap : !isCurrentCue(cues.value[index]!)))
      return
    const bounds = container.getBoundingClientRect()
    const scale = bounds.height / container.offsetHeight
    if (!scale)
      return
    // 只滚动台词容器，并消除播放器缩放对居中位置的影响。
    container.scrollTop += (target.getBoundingClientRect().top - bounds.top) / scale
      - container.clientTop - (container.clientHeight - target.offsetHeight) / 2
  }
  finally {
    if (revision === locateRevision)
      locatingCue.value = undefined
  }
}

function apply() {
  if (props.applyPending || props.currentId === props.previewId || !blob.value || loading.value || error.value || !text.value.trim())
    return
  emit('apply', props.previewId)
}

function download() {
  if (!blob.value || !item.value)
    return
  const href = URL.createObjectURL(blob.value)
  const link = document.createElement('a')
  link.href = href
  const extension = `.${item.value.format.toLowerCase()}`
  link.download = item.value.label.toLowerCase().endsWith(extension) ? item.value.label : `${item.value.label}${extension}`
  link.click()
  /** 下载任务读取 Blob URL 后再释放。 */
  setTimeout(() => URL.revokeObjectURL(href), 1000)
}
</script>
