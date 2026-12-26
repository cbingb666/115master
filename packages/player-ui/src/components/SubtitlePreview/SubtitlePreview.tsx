import type { SubtitlePreviewCue, SubtitlePreviewItem, SubtitlePreviewLoader } from '@115master/player-features'
import type { ActionKeyBindings } from '@115master/shared/shortcuts'
import type { DrawerHeaderButtonHandle, InputHandle, PanelScrollAreaHandle } from '@115master/ui'
import type { Range } from '@tanstack/vue-virtual'
import type { PropType, SlotsType } from 'vue'
import { buildCueTextTiming, cueElapsedProgress, decodeSubtitleText, parseSubtitleTimeline, useSubtitlePreviewContent } from '@115master/player-features'
import { isEditableElement, isUnresolvedShortcut, matchAction, SUBTITLE_PREVIEW_KEYS } from '@115master/shared/shortcuts'
import { Button, DrawerBackButton, DrawerCloseButton, DrawerHeader, DrawerHeaderEnd, DrawerHeaderStart, DrawerTitle, Empty, FileName, Input, PanelFooter, PanelScrollArea, Skeleton, StatusFeedback, useReducedMotion, useToast } from '@115master/ui'
import { string as stringUtils, time as timeUtils } from '@115master/utils'
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/vue-virtual'
import { computed, defineComponent, h, nextTick, onMounted, ref, shallowRef, watch } from 'vue'
import { I, Icon } from '../../icons'
import './SubtitlePreview.css'

const SKELETON_CUE_ROWS: readonly (readonly string[])[] = [
  ['w-5/6', 'w-2/3'],
  ['w-3/4'],
  ['w-11/12', 'w-1/2'],
  ['w-4/5', 'w-3/5'],
  ['w-2/3'],
  ['w-5/6', 'w-7/12'],
  ['w-3/4', 'w-2/5'],
]

export interface SubtitlePreviewHandle {
  captureView: () => { mode: 'cues' | 'raw', scrollTop: number }
  showCurrentTimeline: () => Promise<void>
}

const SubtitlePreview = defineComponent({
  name: 'SubtitlePreview',

  props: {
    items: { type: Array as PropType<readonly SubtitlePreviewItem[]>, required: true },
    previewId: { type: String, required: true },
    currentId: { type: String as PropType<string | null>, default: null },
    currentTime: Number,
    playing: { type: Boolean, default: false },
    playbackRate: { type: Number, default: 1 },
    canApply: { type: Boolean, default: false },
    canSeek: { type: Boolean, default: false },
    backLabel: { type: String, default: '返回' },
    canReturn: { type: Boolean, default: false },
    seekDisabled: { type: Boolean, default: false },
    applyPending: { type: Boolean, default: false },
    applyError: { type: String as PropType<string | null>, default: null },
    decodeSubtitleText: Function as PropType<(blob: Blob) => Promise<string>>,
    shortcutBindings: Object as PropType<ActionKeyBindings>,
    subtitleSourceLabel: Function as PropType<(source?: string) => string | undefined>,
    load: { type: Function as PropType<SubtitlePreviewLoader>, required: true },
    initialView: Object as PropType<{ mode: 'cues' | 'raw', scrollTop: number }>,
  },
  emits: {
    close: () => true,
    back: () => true,
    apply: (_id: string) => true,
    seek: (_seconds: number) => true,
  },
  slots: Object as SlotsType<{
    actions?: () => unknown
  }>,
  setup(props, { emit, expose, slots }) {
    const keyBindings = computed(() => props.shortcutBindings ?? SUBTITLE_PREVIEW_KEYS)
    const item = computed(() => props.items.find(entry => entry.id === props.previewId))
    const toast = useToast()
    const seekEnablesSubtitle = computed(() => props.canApply && props.currentId !== props.previewId)
    const { text, blob, loading, error, reload } = useSubtitlePreviewContent(item, () => props.load, blob => (props.decodeSubtitleText ?? decodeSubtitleText)(blob))
    const timeline = computed(() => parseSubtitleTimeline(text.value, item.value?.format || ''))
    const cues = computed(() => timeline.value.cues)
    const hasTimeline = computed(() => cues.value.length > 0 || timeline.value.hasDanmaku)
    const danmakuOnly = computed(() => timeline.value.hasDanmaku && !cues.value.length)
    const currentMilliseconds = computed(() => props.currentTime === undefined ? undefined : timeUtils.secondsToMilliseconds(props.currentTime))
    const searchOpen = shallowRef(false)
    const query = shallowRef('')
    let composing = false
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
    function renderActiveCueText(index: number) {
      return buildCueTextTiming(cues.value[index]!.text, matchesByCue.value.get(index)).map((run, runIndex) => {
        if (run.kind === 'newline')
          return '\n'
        const chars = run.chars.map((char, charIndex) => (
          <span
            key={charIndex}
            class="subtitle-preview-cue-char"
            style={{
              '--subtitle-char-start': String(char.start),
              '--subtitle-char-scale': String(char.scale),
            }}
          >
            {char.text}
          </span>
        ))
        return run.match !== undefined
          ? <mark key={runIndex} data-match-index={run.match} class={['[background-color:Mark] [color:MarkText]', run.match === matchIndex.value && 'outline-1 outline-current']}>{chars}</mark>
          : <span key={runIndex}>{chars}</span>
      })
    }
    const gap = computed(() => {
      const time = currentMilliseconds.value
      if (props.currentId !== props.previewId || time === undefined || !Number.isFinite(time))
        return undefined
      let previous: SubtitlePreviewCue | undefined
      let next: SubtitlePreviewCue | undefined
      for (const cue of cues.value) {
        const start = timeUtils.secondsToMilliseconds(cue.startSeconds)
        const end = timeUtils.secondsToMilliseconds(cue.endSeconds)
        if (start <= time && time < end)
          return undefined
        if (start > time && (!next || cue.startSeconds < next.startSeconds))
          next = cue
        if (end <= time && (!previous || cue.endSeconds > previous.endSeconds))
          previous = cue
      }
      return previous && next ? { previous, next } : undefined
    })
    const gapCue = computed(() => gap.value?.previous)
    const gapRemaining = computed(() => gap.value && props.currentTime !== undefined
      ? 1 - cueElapsedProgress(props.currentTime, gap.value.previous.endSeconds, gap.value.next.startSeconds)
      : 0)
    const preferredMode = shallowRef<'cues' | 'raw'>(props.initialView?.mode ?? 'cues')
    let initialView = props.initialView
    const mode = computed<'cues' | 'raw'>({
      get: () => preferredMode.value === 'cues' && hasTimeline.value ? 'cues' : 'raw',
      set: (value: 'cues' | 'raw') => preferredMode.value = value,
    })
    const reducedMotion = useReducedMotion()
    const hasTimedCue = computed(() => mode.value === 'cues' && props.currentId === props.previewId && currentMilliseconds.value !== undefined && (!!gap.value || cues.value.some(isCurrentCue)))
    const canLocateCurrent = computed(() => mode.value === 'cues' && !loading.value && !error.value && (!!gapCue.value || cues.value.some(isCurrentCue)))
    const closeButton = ref<DrawerHeaderButtonHandle>()
    const viewport = shallowRef<PanelScrollAreaHandle>()
    const content = computed(() => viewport.value?.element)
    const searchButton = ref<InstanceType<typeof Button>>()
    const searchInput = ref<InputHandle>()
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
    const rawChunks = computed(() => mode.value === 'raw' ? stringUtils.splitTextChunks(text.value) : [])
    const isVirtualizedRaw = computed(() => rawChunks.value.length > 1)
    const rawVirtualizer = useVirtualizer<HTMLElement, HTMLElement>(computed(() => {
      const chunks = rawChunks.value
      const scrollElement = content.value ?? null
      return {
        count: chunks.length > 1 ? chunks.length : 0,
        getScrollElement: () => scrollElement,
        estimateSize: (index: number) => {
          const chunk = chunks[index]
          if (!chunk)
            return 240
          return Math.max(chunk.lines, Math.ceil(chunk.text.length / 40)) * 24
        },
        measureElement: (element, entry, instance) => {
          const height = Math.round(entry?.borderBoxSize?.[0]?.blockSize ?? element.getBoundingClientRect().height)
          return height > 0 ? height : instance.options.estimateSize(instance.indexFromElement(element))
        },
        useAnimationFrameWithResizeObserver: true,
        overscan: 3,
      }
    }))
    const rawVirtualRows = computed(() => rawVirtualizer.value.getVirtualItems())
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
      rawVirtualizer.value.measure()
      if (content.value)
        content.value.scrollTop = 0
    })
    /** 进入时间轴或载入使用中的字幕后定位一次，不随播放进度反复抢回滚动位置。 */
    watch([mode, text, () => props.currentId], () => {
      positionRevision++
      pendingInitialPosition = true
      void restoreInitialPosition()
    }, { flush: 'post' })
    watch([() => virtualizer.value.scrollRect?.height, () => rawVirtualizer.value.scrollRect?.height], () => {
      if (pendingInitialPosition)
        void restoreInitialPosition()
    }, { flush: 'post' })
    watch(() => rawVirtualizer.value.scrollRect?.width, (width, previous) => {
      if (isVirtualizedRaw.value && width && previous && width !== previous)
        rawVirtualizer.value.measure()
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
    watch(
      [() => props.playing, () => props.currentTime, () => props.playbackRate, hasTimedCue, reducedMotion],
      ([playing, currentTime, playbackRate, active, reduced], _old, onCleanup) => {
        if (!playing || reduced || !active || currentTime === undefined || !Number.isFinite(currentTime))
          return
        const anchorTime = currentTime
        const anchorAt = performance.now()
        const rate = Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1
        const maxDrift = Math.max(0.4, 0.4 * rate)
        let cancelled = false
        let frameId = 0
        const tick = (now: number) => {
          if (cancelled)
            return
          const elapsed = Math.max(0, (now - anchorAt) / 1000)
          const interpolated = anchorTime + Math.min(elapsed * rate, maxDrift)
          const container = content.value
          if (container) {
            for (const row of container.querySelectorAll<HTMLElement>('li[aria-current="time"][data-index]')) {
              const cue = cues.value[Number(row.dataset.index)]
              if (cue)
                row.style.setProperty('--subtitle-cue-progress', String(cueElapsedProgress(interpolated, cue.startSeconds, cue.endSeconds)))
            }
            const activeGap = gap.value
            if (activeGap) {
              const gapRow = container.querySelector<HTMLElement>('li.subtitle-preview-cue-gap')
              if (gapRow)
                gapRow.style.setProperty('--subtitle-gap-remaining', String(1 - cueElapsedProgress(interpolated, activeGap.previous.endSeconds, activeGap.next.startSeconds)))
            }
          }
          frameId = requestAnimationFrame(tick)
        }
        frameId = requestAnimationFrame(tick)
        onCleanup(() => {
          cancelled = true
          cancelAnimationFrame(frameId)
        })
      },
      { immediate: true },
    )
    onMounted(async () => {
      await nextTick()
      closeButton.value?.focus({ preventScroll: true })
    })

    function captureView() {
      return { mode: preferredMode.value, scrollTop: content.value?.scrollTop ?? 0 }
    }

    async function showCurrentTimeline() {
      initialView = undefined
      preferredMode.value = 'cues'
      await nextTick()
      closeButton.value?.focus({ preventScroll: true })
      void locateCurrent()
    }

    expose({ captureView, showCurrentTimeline })

    function isCurrentCue(cue: SubtitlePreviewCue) {
      const time = currentMilliseconds.value
      return props.currentId === props.previewId && time !== undefined && time >= timeUtils.secondsToMilliseconds(cue.startSeconds) && time < timeUtils.secondsToMilliseconds(cue.endSeconds)
    }

    function seekLabel(time: string) {
      return seekEnablesSubtitle.value ? `从 ${time} 开始，使用此字幕` : `从 ${time} 播放`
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

    function onPanelKeydown(event: KeyboardEvent) {
      if (event.key === 'Escape')
        event.stopPropagation()
      if (event.defaultPrevented || composing || isUnresolvedShortcut(event))
        return

      const target = event.composedPath()[0]
      const editable = isEditableElement(target)
      const findKey = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f'
      const match = matchAction(event, keyBindings.value, {
        findSubtitle: (!editable || findKey) && mode.value === 'cues' && cues.value.length ? openSearch : undefined,
        nextMatch: searchOpen.value && target === searchInput.value?.element ? () => moveMatch(1) : undefined,
        previousMatch: searchOpen.value && target === searchInput.value?.element ? () => moveMatch(-1) : undefined,
        closeSubtitle: !editable || event.key === 'Escape'
          ? () => searchOpen.value ? closeSearch() : emit('close')
          : undefined,
      })
      if (!match?.action)
        return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat || match.actionKey === 'nextMatch' || match.actionKey === 'previousMatch')
        void match.action()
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
      if (isVirtualizedRaw.value && !rawVirtualizer.value.scrollRect?.height)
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
      else if (mode.value === 'raw') {
        content.value.scrollTop = 0
      }
      else {
        void locateCurrent()
      }
    }

    function measureCue(element: HTMLElement | null) {
      virtualizer.value.measureElement(element)
    }

    function measureRawChunk(element: unknown) {
      rawVirtualizer.value.measureElement(element instanceof HTMLElement ? element : null)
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
      if (event.defaultPrevented || composing || isUnresolvedShortcut(event) || !props.canSeek)
        return
      const match = matchAction(event, keyBindings.value, { nextCue: 1, previousCue: -1 })
      if (!match)
        return
      const row = (event.target as HTMLElement | null)?.closest<HTMLElement>('li[data-index]')
      if (!row)
        return
      const index = Number(row.dataset.index) + match.action
      if (index < 0 || index >= cues.value.length)
        return
      event.preventDefault()
      event.stopPropagation()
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
      const gapEntry = gapCue.value
      const index = gapEntry ? cues.value.indexOf(gapEntry) : cues.value.findIndex(isCurrentCue)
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
        const target = container.querySelector<HTMLElement>(`li[data-index="${index}"]`)
        if (!target || (gapEntry ? gapCue.value !== gapEntry : !isCurrentCue(cues.value[index]!)))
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

    async function copyDownloadUrl(downloadUrl: string) {
      try {
        await navigator.clipboard.writeText(downloadUrl)
        toast.success('已复制下载链接')
      }
      catch {
        toast.error('复制失败，请重试')
      }
    }

    function renderHeader() {
      const title = props.canApply ? '字幕内容' : '字幕预览'
      const closeLabel = props.canReturn ? '关闭字幕内容面板' : '关闭字幕预览'
      const downloadUrl = item.value?.downloadUrl

      return (
        <DrawerHeader>
          <DrawerHeaderStart>
            {props.canReturn && <DrawerBackButton label={props.backLabel} onClick={() => emit('back')} />}
            <DrawerTitle title={title}>{title}</DrawerTitle>
          </DrawerHeaderStart>
          <DrawerHeaderEnd>
            {downloadUrl && (
              <Button
                size="sm"
                shape="square"
                variant="ghost"
                class="ui-text-muted shrink-0"
                aria-label="复制下载链接"
                title="复制下载链接"
                onClick={() => copyDownloadUrl(downloadUrl)}
              >
                <Icon name={I.COPY} size="sm" aria-hidden="true" />
              </Button>
            )}
            {slots.actions?.()}
            <DrawerCloseButton ref={closeButton} label={closeLabel} onClick={() => emit('close')} />
          </DrawerHeaderEnd>
        </DrawerHeader>
      )
    }

    return () => (
      <aside
        class="relative flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden"
        aria-label="字幕预览"
        data-subtitle-preview=""
        onCompositionstartCapture={() => { composing = true }}
        onCompositionendCapture={() => { composing = false }}
        onKeydown={onPanelKeydown}
        onKeyup={event => event.key === 'Escape' && event.stopPropagation()}
      >
        {renderHeader()}
        {item.value && (
          <div class="ui-panel-gutter ui-panel--compact shrink-0 space-y-2 py-(--ui-panel-inset-standard)">
            <h3 class="min-w-0 text-base leading-6 font-medium" aria-label={item.value.label} title={item.value.label}><FileName name={item.value.label} lines={2} title={false} /></h3>
            <div class="flex items-center justify-between gap-2">
              <div class="flex min-w-0 flex-wrap gap-2">
                {item.value.format && <span class="badge badge-sm bg-base-content/20 text-base-content max-w-16 shrink-0 truncate border-0" title={item.value.format.toUpperCase()}>{item.value.format.toUpperCase()}</span>}
                {item.value.source && <span class="badge badge-sm bg-base-content/20 text-base-content max-w-24 min-w-0 truncate border-0" title={props.subtitleSourceLabel?.(item.value.source) ?? item.value.source}>{props.subtitleSourceLabel?.(item.value.source) ?? item.value.source}</span>}
              </div>
              {hasTimeline.value && !loading.value && !error.value && (
                <div class="flex shrink-0 items-center gap-2">
                  {mode.value === 'cues' && cues.value.length > 0 && <Button ref={searchButton} size="sm" shape="square" color="neutral" variant="solid" class="rounded-lg" aria-label="搜索台词" title="搜索台词" aria-expanded={searchOpen.value} onClick={() => searchOpen.value ? closeSearch() : void openSearch()}><Icon name={I.SEARCH} size="sm" aria-hidden="true" /></Button>}
                  <Button size="sm" color="neutral" variant="solid" class="rounded-lg" onClick={() => mode.value = mode.value === 'cues' ? 'raw' : 'cues'}>{mode.value === 'cues' ? '显示原文' : '显示时间轴'}</Button>
                </div>
              )}
            </div>
          </div>
        )}
        {searchOpen.value && mode.value === 'cues' && (
          <div class="ui-panel-gutter ui-panel--compact flex shrink-0 items-center gap-1 pb-(--ui-panel-inset-compact)">
            <Input
              ref={searchInput}
              modelValue={query.value}
              onUpdate:modelValue={value => query.value = String(value)}
              size="sm"
              class="ui-field-soft min-w-0 flex-1"
              aria-label="搜索台词"
              placeholder="搜索台词"
              autocomplete="off"
              v-slots={{
                prefix: () => <Icon name={I.SEARCH} size="sm" aria-hidden="true" />,
                ...(query.value ? { suffix: () => <Button size="xs" shape="square" variant="ghost" class="ui-text-muted border-0" aria-label="清空搜索" onClick={clearSearch}><Icon name={I.CLOSE} size="xs" aria-hidden="true" /></Button> } : {}),
              }}
            />
            {query.value && (
              <span role="status" aria-label="搜索匹配数" class="ui-text-muted shrink-0 px-1 text-xs tabular-nums">
                {matches.value.length ? matchIndex.value + 1 : 0}
                {' '}
                /
                {' '}
                {matches.value.length}
              </span>
            )}
            <Button size="sm" shape="square" variant="ghost" aria-label="上一处匹配" title="上一处匹配" disabled={!matches.value.length} onClick={() => moveMatch(-1)}><Icon name={I.KEY_UP} size="sm" aria-hidden="true" /></Button>
            <Button size="sm" shape="square" variant="ghost" aria-label="下一处匹配" title="下一处匹配" disabled={!matches.value.length} onClick={() => moveMatch(1)}><Icon name={I.KEY_DOWN} size="sm" aria-hidden="true" /></Button>
            <Button size="sm" shape="square" variant="ghost" aria-label="关闭搜索" title="关闭搜索" onClick={closeSearch}><Icon name={I.CLOSE} size="sm" aria-hidden="true" /></Button>
          </div>
        )}
        <PanelScrollArea ref={viewport} density="compact" inset="inline" edgeFade="standard" class={['flex-1 overflow-x-auto [overflow-anchor:none]', mode.value !== 'cues' && 'py-1']} aria-busy={loading.value} role="region" aria-label="字幕正文" tabindex={0} {...({ onWheelPassive: cancelPendingLocation, onTouchstartPassive: cancelPendingLocation, onPointerdown: cancelPendingLocation } as Record<string, (event: Event) => void>)}>
          {loading.value
            ? (
                <div role="status">
                  <span class="sr-only">正在加载字幕…</span>
                  <div class="-mx-4" aria-hidden="true">
                    {SKELETON_CUE_ROWS.map((lines, index) => (
                      <div
                        key={index}
                        class={['space-y-2 px-4 py-3', index % 2 === 1 && 'bg-base-content/[0.03]']}
                      >
                        <Skeleton shape="line" class="h-3 w-36" />
                        <div class="space-y-1.5">
                          {lines.map((width, lineIndex) => (
                            <Skeleton key={lineIndex} shape="line" class={['h-4', width]} />
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )
            : error.value
              ? <StatusFeedback status="error" layout="panel" message={error.value} class="h-full min-h-24 [overflow-wrap:anywhere]" retryLabel="重试" onRetry={reload} />
              : !text.value.trim() || (mode.value === 'cues' && danmakuOnly.value)
                  ? h(Empty, {
                      title: danmakuOnly.value ? '此字幕只有弹幕' : '字幕是空的',
                      description: danmakuOnly.value ? '启用后，弹幕会在视频画面上播放。' : undefined,
                      class: 'h-full min-h-24',
                      ...({ role: 'status' } as Record<string, string>),
                    }, { icon: () => h(Icon, { 'name': I.SUBTITLES, 'size': 'custom', 'aria-hidden': 'true' }) })
                  : mode.value === 'cues'
                    ? (
                        <ol class="relative -mx-4" style={{ height: `${virtualizer.value.getTotalSize()}px` }} onFocusin={onCueFocus} onFocusout={onCueBlur} onKeydown={onCueKeydown}>
                          {virtualRows.value.map((row) => {
                            const cue = cues.value[row.index]!
                            const current = isCurrentCue(cue)
                            const inGap = gapCue.value === cue
                            return (
                              <li key={String(row.key)} ref={element => measureCue(element as HTMLElement | null)} data-index={row.index} aria-posinset={row.index + 1} aria-setsize={cues.value.length} class={['group/cue absolute top-0 left-0 flex w-full items-center gap-3 px-4 py-3 transition-colors duration-200 ease-[var(--ui-ease-standard)] motion-reduce:transition-none', current ? 'subtitle-preview-cue-current bg-primary/10 hover:bg-primary/15' : [inGap && 'subtitle-preview-cue-gap', row.index % 2 === 1 && 'bg-base-content/[0.03]', props.canSeek && 'hover:x-player-bg-subtitle-row-hover']]} style={current ? { 'transform': `translateY(${row.start}px)`, '--subtitle-cue-progress': String(cueElapsedProgress(props.currentTime!, cue.startSeconds, cue.endSeconds)) } : inGap ? { 'transform': `translateY(${row.start}px)`, '--subtitle-gap-remaining': String(gapRemaining.value) } : { transform: `translateY(${row.start}px)` }} aria-current={current ? 'time' : undefined}>
                                <div class="min-w-0 flex-1 space-y-1.5">
                                  <span class="ui-font-time ui-text-muted block text-xs [overflow-wrap:anywhere]">
                                    {cue.start}
                                    {' '}
                                    →
                                    {' '}
                                    {cue.end}
                                  </span>
                                  <span class="block text-sm leading-6 break-words whitespace-pre-wrap select-text">
                                    {current
                                      ? renderActiveCueText(row.index)
                                      : cueParts(row.index).map((part, partIndex) => part.match !== undefined
                                          ? <mark key={partIndex} data-match-index={part.match} class={['[background-color:Mark] [color:MarkText]', part.match === matchIndex.value && 'outline-1 outline-current']}>{part.text}</mark>
                                          : <span key={partIndex}>{part.text}</span>)}
                                  </span>
                                </div>
                                {props.canSeek && (
                                  <Button
                                    size="sm"
                                    shape="circle"
                                    color="primary"
                                    variant="solid"
                                    class="pointer-events-none shrink-0 opacity-0 transition-opacity duration-150 ease-[var(--ui-ease-standard)] group-hover/cue:pointer-events-auto group-hover/cue:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 motion-reduce:transition-none pointer-coarse:pointer-events-auto pointer-coarse:opacity-100"
                                    tabindex={row.index === (focusedCue.value ?? virtualRows.value[0]?.index) ? 0 : -1}
                                    aria-label={seekLabel(cue.start)}
                                    aria-disabled={props.seekDisabled}
                                    title={seekLabel(cue.start)}
                                    onClick={() => !props.seekDisabled && emit('seek', cue.startSeconds)}
                                  >
                                    <Icon name={I.PLAY} size="sm" aria-hidden="true" />
                                  </Button>
                                )}
                                {inGap && <span role="img" aria-label="播放位置，等待下一句" aria-current="time" class="subtitle-preview-cue-gap-track"><span class="subtitle-preview-cue-gap-fill" aria-hidden="true" /></span>}
                              </li>
                            )
                          })}
                        </ol>
                      )
                    : isVirtualizedRaw.value
                      ? (
                          <div class="py-3">
                            <div class="relative [overflow-anchor:none]" style={{ height: `${rawVirtualizer.value.getTotalSize()}px` }}>
                              {rawVirtualRows.value.map(row => (
                                <pre
                                  key={String(row.key)}
                                  ref={measureRawChunk}
                                  data-index={row.index}
                                  class="absolute top-0 left-0 m-0 w-full font-mono text-xs leading-6 break-all whitespace-pre-wrap select-text"
                                  style={{ transform: `translateY(${row.start}px)` }}
                                >
                                  {rawChunks.value[row.index]?.text}
                                </pre>
                              ))}
                            </div>
                          </div>
                        )
                      : <pre class="py-3 font-mono text-xs leading-6 break-all whitespace-pre-wrap select-text">{text.value}</pre>}
        </PanelScrollArea>
        {props.canApply && props.applyError && <p role="alert" class="ui-panel-gutter ui-panel--compact text-error shrink-0 py-(--ui-panel-inset-compact) text-xs [overflow-wrap:anywhere]">{props.applyError}</p>}
        <PanelFooter density="compact">
          {canLocateCurrent.value && (
            <Button size="sm" variant="ghost" class="mr-auto rounded-lg" onClick={locateCurrent}>
              <Icon name={I.LOCATION_ON} size="sm" aria-hidden="true" />
              定位当前
            </Button>
          )}
          <Button size="sm" variant={props.canApply ? 'ghost' : 'solid'} class="rounded-lg" disabled={!blob.value || loading.value} onClick={download}>
            <Icon name={I.DOWNLOAD} size="sm" aria-hidden="true" />
            下载
          </Button>
          {props.canApply && <Button size="sm" color="primary" variant="solid" class="rounded-lg" disabled={!blob.value || loading.value || !!error.value || !text.value.trim()} aria-disabled={props.applyPending || props.currentId === props.previewId} aria-busy={props.applyPending} onClick={apply}>{props.applyPending ? '正在启用…' : props.currentId === props.previewId ? '使用中' : props.applyError ? '重试启用' : '使用此字幕'}</Button>}
        </PanelFooter>
      </aside>
    )
  },
})

export { SubtitlePreview }
export default SubtitlePreview
