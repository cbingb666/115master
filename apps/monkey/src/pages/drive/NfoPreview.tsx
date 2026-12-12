import type { PropType } from 'vue'
import type { NfoPreviewState } from './useNfoPreview'
import { Button, DrawerCloseButton, DrawerHeader, DrawerHeaderEnd, DrawerHeaderStart, DrawerTitle, FileName, PanelScrollArea, SegmentedControl, StatusFeedback } from '@115master/ui'
import { computed, defineComponent, shallowRef } from 'vue'
import { NfoDetails } from '@/components/NfoDetails'
import { getNfoDetails } from '@/utils/nfoDetails'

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
        return getNfoDetails(state.document.movie, state.artwork)
    })

    return () => {
      const state = props.state
      const showDetails = mode.value === 'detail' && details.value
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
          <PanelScrollArea key={mode.value} density="compact" inset="inline" edgeFade="standard" class="flex-1 overflow-x-hidden" aria-label="NFO 内容" role="region" aria-busy={state.status === 'loading'} tabindex={0}>
            {state.status === 'loading' && <p role="status" class="ui-text-muted py-6 text-sm">正在读取 NFO…</p>}
            {state.status === 'error' && <StatusFeedback status="error" layout="panel" message="无法读取 NFO" description={state.message} retryLabel="重试" onRetry={() => emit('retry')} />}
            {state.status === 'ready' && showDetails && <NfoDetails key={state.item.fid} data={showDetails} />}
            {state.status === 'ready' && !showDetails && (artColumns.value
              ? (
                  <div class="bg-base-content/5 [container-type:inline-size] my-3 rounded-lg p-2">
                    <pre
                      class="overflow-x-auto font-mono text-base leading-none tracking-normal whitespace-pre"
                      style={{ fontSize: enlarged.value ? undefined : `clamp(7px, ${160 / artColumns.value}cqi, 14px)` }}
                    >
                      {state.document.raw}
                    </pre>
                  </div>
                )
              : <pre class="bg-base-content/5 my-3 min-w-0 rounded-lg p-3 text-xs leading-6 [overflow-wrap:anywhere] whitespace-pre-wrap">{state.document.raw || '文件为空'}</pre>)}
          </PanelScrollArea>
        </aside>
      )
    }
  },
})
