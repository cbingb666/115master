import type { PanelScrollAreaHandle } from '@115master/ui'
import type { PropType } from 'vue'
import type { NfoPreviewState } from './useNfoPreview'
import { Button, DrawerCloseButton, DrawerHeader, DrawerHeaderEnd, DrawerHeaderStart, DrawerTitle, FileName, PanelScrollArea, SegmentedControl, StatusFeedback } from '@115master/ui'
import { string as stringUtils } from '@115master/utils'
import { useVirtualizer } from '@tanstack/vue-virtual'
import { computed, defineComponent, shallowRef, watch } from 'vue'
import { getDriveNfoDetails } from '@/adapters/movieSource'
import { NfoDetails } from '@/components/NfoDetails'

const modes = [{ value: 'detail', label: '详情' }, { value: 'raw', label: '原文' }] as const

export const NfoPreview = defineComponent({
  name: 'NfoPreview',
  props: {
    state: { type: Object as PropType<NfoPreviewState>, required: true },
  },
  emits: ['close', 'retry'],
  setup(props, { emit }) {
    const mode = shallowRef<'detail' | 'raw'>('detail')
    const enlarged = shallowRef(false)
    const viewport = shallowRef<PanelScrollAreaHandle>()
    const content = computed(() => viewport.value?.element ?? null)
    const artColumns = computed(() => {
      const state = props.state
      if (state.status !== 'ready' || state.document.movie || !/[\u2500-\u259F]/u.test(state.document.raw))
        return 0
      let rows = 0
      let columns = 0
      for (const [line] of state.document.raw.matchAll(/[^\r\n]+/g)) {
        if (/[\u2500-\u259F]{3}/u.test(line))
          rows++
        columns = Math.max(columns, line.length)
      }
      return rows >= 2 ? columns : 0
    })
    const details = computed(() => {
      const state = props.state
      if (state.status === 'ready' && state.document.movie)
        return getDriveNfoDetails(state.document.movie, state.artwork)
    })
    const showDetails = computed(() => mode.value === 'detail' && Boolean(details.value))
    const rawText = computed(() => {
      const state = props.state
      return state.status === 'ready' && !showDetails.value ? state.document.raw : ''
    })
    const rawChunks = computed(() => stringUtils.splitTextChunks(rawText.value))
    const isVirtualized = computed(() => rawChunks.value.length > 1)
    const virtualizer = useVirtualizer<HTMLElement, HTMLElement>(computed(() => {
      const scrollElement = content.value
      const chunks = rawChunks.value
      const isArt = artColumns.value > 0
      return {
        count: chunks.length > 1 ? chunks.length : 0,
        getScrollElement: () => scrollElement,
        estimateSize: (index: number) => {
          const chunk = chunks[index]
          if (!chunk)
            return 240
          if (isArt)
            return Math.max(1, chunk.lines) * 14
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
    const virtualRows = computed(() => virtualizer.value.getVirtualItems())

    function measureChunk(element: unknown) {
      virtualizer.value.measureElement(element instanceof HTMLElement ? element : null)
    }

    watch(rawText, () => {
      virtualizer.value.measure()
      if (content.value)
        content.value.scrollTop = 0
    })
    watch(() => virtualizer.value.scrollRect?.width, (width, previous) => {
      if (isVirtualized.value && width && previous && width !== previous)
        virtualizer.value.measure()
    }, { flush: 'post' })
    watch(enlarged, () => {
      if (isVirtualized.value && artColumns.value > 0)
        virtualizer.value.measure()
    }, { flush: 'post' })

    return () => {
      const state = props.state
      const activeDetails = showDetails.value ? details.value : undefined
      return (
        <aside class="relative flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden" aria-label="NFO 预览" data-app-nfo-preview="">
          <DrawerHeader>
            <DrawerHeaderStart><DrawerTitle>NFO 预览</DrawerTitle></DrawerHeaderStart>
            <DrawerHeaderEnd><DrawerCloseButton label="关闭预览" onClick={() => emit('close')} /></DrawerHeaderEnd>
          </DrawerHeader>
          <div class="ui-panel-gutter ui-panel--compact border-base-content/10 flex shrink-0 items-center justify-between gap-3 border-b py-2">
            <div class="min-w-0 text-sm font-medium"><FileName name={state.item.n} lines={2} /></div>
            {artColumns.value > 0 && (
              <Button variant="ghost" size="sm" class="shrink-0" onClick={() => enlarged.value = !enlarged.value}>
                {enlarged.value ? '适应宽度' : '放大'}
              </Button>
            )}
            {details.value && (
              <SegmentedControl
                size="sm"
                class="shrink-0"
                aria-label="预览内容"
                options={modes}
                modelValue={mode.value}
                onUpdate:modelValue={value => mode.value = value}
              />
            )}
          </div>
          <PanelScrollArea ref={viewport} key={mode.value} density="compact" inset="inline" edgeFade="standard" class="flex-1 overflow-x-hidden [overflow-anchor:none]" aria-label="NFO 内容" role="region" aria-busy={state.status === 'loading'} tabindex={0}>
            {state.status === 'loading' && <p role="status" class="ui-text-muted py-6 text-sm">正在读取 NFO…</p>}
            {state.status === 'error' && <StatusFeedback status="error" layout="panel" message="无法读取 NFO" description={state.message} retryLabel="重试" onRetry={() => emit('retry')} />}
            {state.status === 'ready' && activeDetails && <NfoDetails key={state.item.fid} data={activeDetails} />}
            {state.status === 'ready' && !activeDetails && (artColumns.value
              ? (
                  <div class="bg-base-content/5 [container-type:inline-size] my-3 rounded-lg p-2">
                    {isVirtualized.value
                      ? (
                          <div class="overflow-x-auto">
                            <div
                              class="relative font-mono text-base leading-none tracking-normal"
                              style={{
                                height: `${virtualizer.value.getTotalSize()}px`,
                                minWidth: `${artColumns.value}ch`,
                                fontSize: enlarged.value ? undefined : `clamp(7px, ${160 / artColumns.value}cqi, 14px)`,
                              }}
                            >
                              {virtualRows.value.map(row => (
                                <pre
                                  key={String(row.key)}
                                  ref={measureChunk}
                                  data-index={row.index}
                                  class="absolute top-0 left-0 m-0 min-w-full font-mono leading-none tracking-normal whitespace-pre select-text"
                                  style={{ transform: `translateY(${row.start}px)` }}
                                >
                                  {rawChunks.value[row.index]?.text}
                                </pre>
                              ))}
                            </div>
                          </div>
                        )
                      : (
                          <pre
                            class="overflow-x-auto font-mono text-base leading-none tracking-normal whitespace-pre"
                            style={{ fontSize: enlarged.value ? undefined : `clamp(7px, ${160 / artColumns.value}cqi, 14px)` }}
                          >
                            {state.document.raw}
                          </pre>
                        )}
                  </div>
                )
              : isVirtualized.value
                ? (
                    <div class="bg-base-content/5 my-3 min-w-0 rounded-lg p-3">
                      <div class="relative [overflow-anchor:none]" style={{ height: `${virtualizer.value.getTotalSize()}px` }}>
                        {virtualRows.value.map(row => (
                          <pre
                            key={String(row.key)}
                            ref={measureChunk}
                            data-index={row.index}
                            class="absolute top-0 left-0 m-0 w-full min-w-0 text-xs leading-6 [overflow-wrap:anywhere] whitespace-pre-wrap select-text"
                            style={{ transform: `translateY(${row.start}px)` }}
                          >
                            {rawChunks.value[row.index]?.text}
                          </pre>
                        ))}
                      </div>
                    </div>
                  )
                : <pre class="bg-base-content/5 my-3 min-w-0 rounded-lg p-3 text-xs leading-6 [overflow-wrap:anywhere] whitespace-pre-wrap">{state.document.raw || '文件为空'}</pre>)}
          </PanelScrollArea>
        </aside>
      )
    }
  },
})
