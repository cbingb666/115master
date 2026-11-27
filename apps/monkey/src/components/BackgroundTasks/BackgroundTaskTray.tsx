import type { PropType } from 'vue'
import type { BackgroundTaskItem, BackgroundTaskStore } from '@/backgroundTasks'
import { Button, Drawer, DrawerHeader, DrawerTitle, Pill, scrollbar } from '@115master/ui'
import { useEventListener, useMediaQuery } from '@vueuse/core'
import { computed, defineComponent, hasInjectionContext, inject, onBeforeUnmount, ref, watch } from 'vue'
import { routeLocationKey } from 'vue-router'
import { backgroundTasks } from '@/backgroundTasks'
import { offlineTasksOpen } from '@/components/OfflineTasks/runtime'
import { I, Icon } from '@/icons'
import { uploads } from '@/uploads/runtime'
import BackgroundTaskRow from './BackgroundTaskRow'

function singleTaskIndicator(task: BackgroundTaskItem): string {
  const { state } = task
  if (state.status === 'running') {
    if (state.progress.type === 'percent')
      return `${Math.round(state.progress.percent)}%`
    if (state.progress.type === 'count')
      return `${state.progress.completed}/${state.progress.total}`
    if (state.progress.type === 'steps')
      return `${Math.min(state.progress.steps.length, state.progress.current + 1)}/${Math.max(1, state.progress.steps.length)}`
    return '进行中'
  }
  if (state.status === 'succeeded')
    return '已完成'
  if (state.status === 'partial')
    return '部分完成'
  if (state.status === 'failed')
    return '失败'
  return '已取消'
}

export default defineComponent({
  name: 'BackgroundTaskTray',

  props: {
    store: {
      type: Object as PropType<BackgroundTaskStore>,
      default: () => backgroundTasks,
    },
  },

  setup(props) {
    const route = hasInjectionContext() ? inject(routeLocationKey, undefined) : undefined
    const compact = useMediaQuery('(width < 40rem), ((pointer: coarse) and (height <= 30rem))')
    const drawerOpen = ref(false)
    const now = ref(Date.now())
    let ticker: ReturnType<typeof setInterval> | undefined

    const store = computed(() => props.store)
    const visibleTasks = computed(() => store.value.visibleTasks.value)
    const hasRunning = computed(() => store.value.hasRunning.value)
    const hiddenByDrawer = computed(() => uploads.open.value || offlineTasksOpen.value)
    const isVideo = computed(() => route?.name === 'video')

    const counts = computed(() => {
      let running = 0
      let attention = 0
      let finished = 0
      for (const task of visibleTasks.value) {
        if (task.state.status === 'running') {
          running += 1
        }
        else {
          finished += 1
          if (task.state.status === 'failed' || task.state.status === 'partial')
            attention += 1
        }
      }
      return { running, attention, finished }
    })

    const headerSummary = computed(() => {
      const list = visibleTasks.value
      if (list.length === 0)
        return ''
      if (list.length === 1)
        return list[0]!.title
      const parts: string[] = []
      if (counts.value.running > 0)
        parts.push(`${counts.value.running} 项进行中`)
      if (counts.value.attention > 0)
        parts.push(`${counts.value.attention} 项需处理`)
      if (parts.length === 0)
        parts.push(`${list.length} 项已完成`)
      return parts.join(' · ')
    })

    const singleIndicator = computed(() => {
      if (visibleTasks.value.length !== 1)
        return ''
      return singleTaskIndicator(visibleTasks.value[0]!)
    })

    const compactLabel = computed(() => {
      const list = visibleTasks.value
      if (list.length === 0)
        return ''
      if (list.length === 1) {
        const indicator = singleIndicator.value
        return indicator ? `${list[0]!.title} · ${indicator}` : list[0]!.title
      }
      return headerSummary.value
    })

    function stopTicker() {
      if (ticker !== undefined) {
        clearInterval(ticker)
        ticker = undefined
      }
    }

    watch(hasRunning, (running) => {
      stopTicker()
      if (running) {
        now.value = Date.now()
        ticker = setInterval(() => {
          now.value = Date.now()
        }, 1000)
      }
    }, { immediate: true })

    watch(
      () => visibleTasks.value.length,
      (len) => {
        if (len === 0)
          drawerOpen.value = false
      },
    )

    watch(compact, (isCompact) => {
      if (!isCompact)
        drawerOpen.value = false
    })

    useEventListener(window, 'beforeunload', (event) => {
      if (!hasRunning.value)
        return
      event.preventDefault()
      event.returnValue = ''
    })

    onBeforeUnmount(() => {
      stopTicker()
    })

    function renderLeadingStatus() {
      if (counts.value.running > 0) {
        return (
          <span
            class="loading loading-spinner loading-xs text-primary shrink-0"
            aria-hidden="true"
            data-tray-spinner=""
          />
        )
      }
      if (counts.value.attention > 0) {
        return (
          <Icon
            name={I.STATUS_ERROR}
            size="sm"
            class="text-error shrink-0"
            aria-hidden="true"
          />
        )
      }
      return (
        <Icon
          name={I.CHECK}
          size="sm"
          class="text-success shrink-0"
          aria-hidden="true"
        />
      )
    }

    return () => {
      const list = visibleTasks.value
      if (list.length === 0)
        return null

      const positionClass = compact.value
        ? (isVideo.value
            ? 'ui-z-fab fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[calc(5.5rem+env(safe-area-inset-bottom))]'
            : 'ui-z-fab fixed right-[calc(max(1rem,env(safe-area-inset-right))+4.25rem)] bottom-[calc(9rem+env(safe-area-inset-bottom))]')
        : (isVideo.value
            ? 'ui-z-fab fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[calc(5.5rem+env(safe-area-inset-bottom))]'
            : 'ui-z-fab fixed right-[calc(max(1rem,env(safe-area-inset-right))+4.25rem)] bottom-[calc(6rem+env(safe-area-inset-bottom))]')

      if (compact.value) {
        return (
          <div
            v-show={!hiddenByDrawer.value}
            class={positionClass}
            role="region"
            aria-label="后台任务进度"
            data-background-task-tray=""
            data-tray-mode="compact"
          >
            <Pill as="div" variant="floating" size="md" class="inline-flex max-w-[calc(100vw-6.5rem)] p-0">
              <Button
                variant="ghost"
                size="sm"
                class="h-10 max-w-full gap-2 rounded-full px-3.5"
                aria-haspopup="dialog"
                aria-expanded={drawerOpen.value}
                aria-label="查看后台任务"
                onClick={() => drawerOpen.value = true}
              >
                {renderLeadingStatus()}
                <span class="truncate text-xs font-medium" aria-live="polite">
                  {compactLabel.value}
                </span>
              </Button>
            </Pill>

            <Drawer
              open={drawerOpen.value}
              label="后台任务"
              placement="bottom"
              size="sm"
              onUpdate:open={value => drawerOpen.value = value}
            >
              <section class="flex max-h-[70dvh] flex-col pb-[max(1rem,env(safe-area-inset-bottom))]">
                <DrawerHeader>
                  <div class="flex w-full items-center justify-between gap-2">
                    <DrawerTitle>后台任务</DrawerTitle>
                    {counts.value.finished > 0 && (
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => store.value.clearFinished()}
                      >
                        清理已完成
                      </Button>
                    )}
                  </div>
                </DrawerHeader>
                <div class={['flex flex-col gap-2 overflow-y-auto px-4 pt-1', scrollbar('xs')]}>
                  {list.map(task => (
                    <BackgroundTaskRow
                      key={task.id}
                      task={task}
                      now={now.value}
                      onDismiss={id => store.value.dismiss(id)}
                    />
                  ))}
                </div>
              </section>
            </Drawer>
          </div>
        )
      }

      const isExpanded = store.value.expanded.value

      return (
        <div
          v-show={!hiddenByDrawer.value}
          class={positionClass}
          role="region"
          aria-label="后台任务进度"
          data-background-task-tray=""
          data-tray-mode={isExpanded ? 'expanded' : 'collapsed'}
        >
          {isExpanded
            ? (
                <section class="ui-surface-floating rounded-box w-84 max-w-[calc(100vw-6rem)] overflow-hidden">
                  <header class="border-base-content/8 flex items-center justify-between gap-2 border-b px-3.5 py-2.5">
                    <div class="flex min-w-0 items-center gap-2">
                      {renderLeadingStatus()}
                      <span class="text-base-content truncate text-xs font-semibold" aria-live="polite" data-tray-summary="">
                        {headerSummary.value}
                      </span>
                      {singleIndicator.value && (
                        <span class="ui-text-muted shrink-0 text-xs tabular-nums">
                          {singleIndicator.value}
                        </span>
                      )}
                    </div>
                    <div class="flex shrink-0 items-center gap-1">
                      {counts.value.finished > 0 && (
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => store.value.clearFinished()}
                        >
                          清理已完成
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="xs"
                        shape="circle"
                        aria-expanded="true"
                        aria-label="收起后台任务"
                        onClick={() => store.value.expanded.value = false}
                      >
                        <Icon name={I.EXPAND} size="xs" aria-hidden="true" />
                      </Button>
                    </div>
                  </header>
                  <div class={['flex max-h-80 flex-col gap-2 overflow-y-auto p-2.5', scrollbar('xs')]}>
                    {list.map(task => (
                      <BackgroundTaskRow
                        key={task.id}
                        task={task}
                        now={now.value}
                        onDismiss={id => store.value.dismiss(id)}
                      />
                    ))}
                  </div>
                </section>
              )
            : (
                <Pill as="div" variant="floating" size="md" class="inline-flex max-w-80 p-0">
                  <Button
                    variant="ghost"
                    size="sm"
                    class="h-10 max-w-full gap-2 rounded-full px-3.5"
                    aria-expanded="false"
                    aria-label="展开后台任务"
                    onClick={() => store.value.expanded.value = true}
                  >
                    {renderLeadingStatus()}
                    <span class="truncate text-xs font-medium" aria-live="polite" data-tray-summary="">
                      {headerSummary.value}
                    </span>
                    {singleIndicator.value && (
                      <span class="ui-text-muted shrink-0 text-xs tabular-nums">
                        {singleIndicator.value}
                      </span>
                    )}
                    <Icon name={I.EXPAND} size="xs" class="shrink-0 rotate-180" aria-hidden="true" />
                  </Button>
                </Pill>
              )}
        </div>
      )
    }
  },
})
