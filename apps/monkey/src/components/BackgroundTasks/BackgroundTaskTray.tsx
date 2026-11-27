import type { PropType } from 'vue'
import type { BackgroundTaskItem, BackgroundTaskKind, BackgroundTaskStore } from '@/backgroundTasks'
import { Button, Drawer, DrawerHeader, DrawerTitle, Pill, scrollbar } from '@115master/ui'
import { useEventListener, useMediaQuery } from '@vueuse/core'
import { computed, defineComponent, hasInjectionContext, inject, onBeforeUnmount, ref, shallowRef, Transition, watch } from 'vue'
import { routeLocationKey } from 'vue-router'
import { backgroundTasks } from '@/backgroundTasks'
import { offlineTasksOpen } from '@/components/OfflineTasks/runtime'
import { I, Icon } from '@/icons'
import { uploads } from '@/uploads/runtime'
import BackgroundTaskRow from './BackgroundTaskRow'

const RUNNING_KIND_LABELS: Record<BackgroundTaskKind, string> = {
  move: '正在移动文件',
  improve: '正在提到上级',
  delete: '正在删除文件',
  tag: '正在添加标签',
  extract: '正在解压文件',
  custom: '正在处理任务',
}

function formatCollapsedLabel(list: readonly BackgroundTaskItem[]): string {
  const running = list.filter(task => task.state.status === 'running')
  if (running.length === 1) {
    const first = running[0]!
    if (first.kind === 'custom' && first.title.trim())
      return first.title.startsWith('正在') ? first.title : `正在${first.title}`
    return RUNNING_KIND_LABELS[first.kind]
  }
  if (running.length > 1) {
    const firstKind = running[0]!.kind
    if (running.every(task => task.kind === firstKind))
      return RUNNING_KIND_LABELS[firstKind]
    return `正在处理 ${running.length} 项任务`
  }
  if (list.some(task => task.state.status === 'failed'))
    return '后台任务失败'
  if (list.some(task => task.state.status === 'partial'))
    return '部分任务未完成'
  if (list.some(task => task.state.status === 'succeeded'))
    return '后台任务已完成'
  return '后台任务已取消'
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
    const hovered = ref(false)
    const now = ref(Date.now())
    const trayRootRef = shallowRef<HTMLElement>()
    const contentRef = shallowRef<HTMLElement>()
    const surfaceSize = shallowRef<{ width: number, height: number }>()
    let observer: ResizeObserver | undefined
    let ticker: ReturnType<typeof setInterval> | undefined

    const store = computed(() => props.store)
    const visibleTasks = computed(() => store.value.visibleTasks.value)
    const hasRunning = computed(() => store.value.hasRunning.value)
    const hiddenByDrawer = computed(() => uploads.open.value || offlineTasksOpen.value)
    const isVideo = computed(() => route?.name === 'video')

    const statusTone = computed((): 'running' | 'failed' | 'partial' | 'succeeded' | 'neutral' => {
      const list = visibleTasks.value
      if (list.some(task => task.state.status === 'running'))
        return 'running'
      if (list.some(task => task.state.status === 'failed'))
        return 'failed'
      if (list.some(task => task.state.status === 'partial'))
        return 'partial'
      if (list.some(task => task.state.status === 'succeeded'))
        return 'succeeded'
      return 'neutral'
    })

    const hasFinished = computed(() =>
      visibleTasks.value.some(task => task.state.status !== 'running'),
    )

    const collapsedLabel = computed(() => formatCollapsedLabel(visibleTasks.value))

    const surfaceStyle = computed(() => {
      if (!surfaceSize.value || surfaceSize.value.width <= 0 || surfaceSize.value.height <= 0)
        return undefined
      return {
        width: `${surfaceSize.value.width}px`,
        height: `${surfaceSize.value.height}px`,
      }
    })

    watch(contentRef, (element) => {
      observer?.disconnect()
      observer = undefined

      if (!element || typeof ResizeObserver === 'undefined') {
        surfaceSize.value = undefined
        return
      }

      const measure = () => {
        const width = element.offsetWidth
        const height = element.offsetHeight
        if (width > 0 && height > 0)
          surfaceSize.value = { width, height }
      }
      measure()
      observer = new ResizeObserver(measure)
      observer.observe(element)
    }, { flush: 'post' })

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
        if (len === 0) {
          drawerOpen.value = false
          surfaceSize.value = undefined
        }
      },
    )

    watch(compact, (isCompact) => {
      if (!isCompact)
        drawerOpen.value = false
    })

    watch(
      () => store.value.expanded.value || hovered.value || drawerOpen.value,
      (paused) => {
        store.value.setAutoDismissPaused(paused)
      },
      { immediate: true },
    )

    useEventListener(document, 'keydown', (event: KeyboardEvent) => {
      if (event.key === 'Escape' && store.value.expanded.value && !compact.value)
        store.value.expanded.value = false
    })

    useEventListener(document, 'pointerdown', (event: PointerEvent) => {
      if (!store.value.expanded.value || compact.value)
        return
      const target = event.target
      if (target instanceof Node && trayRootRef.value && !trayRootRef.value.contains(target))
        store.value.expanded.value = false
    })

    useEventListener(window, 'beforeunload', (event) => {
      if (!hasRunning.value)
        return
      event.preventDefault()
      event.returnValue = ''
    })

    onBeforeUnmount(() => {
      stopTicker()
      observer?.disconnect()
      store.value.setAutoDismissPaused(false)
    })

    function renderBreathDot() {
      const toneClass = statusTone.value === 'running'
        ? 'bg-primary app-bg-task-dot-pulse'
        : statusTone.value === 'failed'
          ? 'bg-error'
          : statusTone.value === 'partial'
            ? 'bg-warning'
            : statusTone.value === 'succeeded'
              ? 'bg-success'
              : 'bg-base-content/40'

      return (
        <span
          class={['size-2 shrink-0 rounded-full', toneClass]}
          aria-hidden="true"
          data-tray-dot={statusTone.value}
        />
      )
    }

    function renderUnifiedProgressBar() {
      return (
        <div class="bg-base-content/8 relative h-0.5 w-full overflow-hidden">
          {hasRunning.value && (
            <div
              class="bg-primary app-bg-task-indeterminate h-full w-2/5 rounded-full"
              data-tray-progress=""
            />
          )}
        </div>
      )
    }

    return () => {
      const list = visibleTasks.value

      if (compact.value) {
        if (list.length === 0)
          return null

        const compactPositionClass = isVideo.value
          ? 'ui-z-fab fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[calc(4.5rem+env(safe-area-inset-bottom))]'
          : 'ui-z-fab fixed left-[max(1rem,env(safe-area-inset-left))] bottom-[calc(5.25rem+env(safe-area-inset-bottom))]'

        return (
          <div
            v-show={!hiddenByDrawer.value}
            class={compactPositionClass}
            role="region"
            aria-label="后台任务"
            data-background-task-tray=""
            data-tray-mode="compact"
          >
            <Pill as="div" variant="floating" size="md" class="inline-flex max-w-[calc(100vw-6rem)] p-0">
              <Button
                variant="ghost"
                size="sm"
                class="h-10 max-w-full gap-2 rounded-full px-3.5"
                aria-haspopup="dialog"
                aria-expanded={drawerOpen.value}
                aria-label="查看后台任务"
                onClick={() => drawerOpen.value = true}
              >
                {renderBreathDot()}
                <span class="truncate text-xs font-medium" aria-live="polite" data-tray-pill-label="">
                  {collapsedLabel.value}
                </span>
              </Button>
            </Pill>

            <Drawer
              open={drawerOpen.value}
              label="后台任务"
              placement="bottom"
              size="sm"
              class="app-bg-task-drawer"
              onUpdate:open={value => drawerOpen.value = value}
            >
              <section class="flex max-h-[70dvh] flex-col pb-[max(1rem,env(safe-area-inset-bottom))]">
                <DrawerHeader>
                  <div class="flex w-full items-center justify-between gap-2">
                    <DrawerTitle>后台任务</DrawerTitle>
                    {hasFinished.value && (
                      <Button
                        variant="ghost"
                        size="xs"
                        class="sm:rounded-lg"
                        onClick={() => store.value.clearFinished()}
                      >
                        清理
                      </Button>
                    )}
                  </div>
                </DrawerHeader>
                {renderUnifiedProgressBar()}
                <div class={['flex flex-col overflow-y-auto px-4 [--task-panel-gutter:1rem]', scrollbar('xs')]}>
                  {list.map((task, index) => (
                    <BackgroundTaskRow
                      key={task.id}
                      task={task}
                      stripe={index % 2 === 0 ? 'odd' : 'even'}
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
      const desktopPositionClass = isVideo.value
        ? 'ui-z-fab app-bg-task-host fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[calc(4.5rem+env(safe-area-inset-bottom))]'
        : isExpanded
          ? 'ui-z-fab app-bg-task-host fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[calc(5.25rem+env(safe-area-inset-bottom))]'
          : 'ui-z-fab app-bg-task-host fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[max(1rem,env(safe-area-inset-bottom))]'

      return (
        <div
          v-show={!hiddenByDrawer.value}
          class={['pointer-events-none', desktopPositionClass]}
          data-background-task-host=""
        >
          <Transition name="app-bg-task-tray">
            {list.length > 0 && (
              <div
                ref={trayRootRef}
                role="region"
                aria-label="后台任务"
                class="pointer-events-auto"
                data-background-task-tray=""
                data-tray-mode={isExpanded ? 'expanded' : 'collapsed'}
                onPointerenter={() => hovered.value = true}
                onPointerleave={() => hovered.value = false}
              >
                <div
                  class={[
                    'ui-surface-floating app-bg-task-surface box-content grid min-h-0 grid-cols-1 place-items-end overflow-hidden',
                    isExpanded ? 'rounded-2xl' : 'rounded-[1.25rem]',
                  ]}
                  style={surfaceStyle.value}
                  data-tray-surface=""
                >
                  <Transition name="app-bg-task-content">
                    {isExpanded
                      ? (
                          <section
                            key="expanded"
                            ref={contentRef}
                            class="col-start-1 row-start-1 w-80 max-w-[calc(100vw-2rem)]"
                          >
                            <header class="flex h-11 items-center justify-between gap-2 px-3.5">
                              <div class="flex min-w-0 items-center gap-2">
                                {renderBreathDot()}
                                <span class="text-base-content truncate text-sm font-semibold" data-tray-title="">
                                  后台任务
                                </span>
                              </div>
                              <div class="flex shrink-0 items-center gap-1">
                                {hasFinished.value && (
                                  <Button
                                    variant="ghost"
                                    size="xs"
                                    class="sm:rounded-lg"
                                    onClick={() => store.value.clearFinished()}
                                  >
                                    清理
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
                            {renderUnifiedProgressBar()}
                            <div class={['flex max-h-72 flex-col overflow-y-auto px-3.5 [--task-panel-gutter:0.875rem]', scrollbar('xs')]}>
                              {list.map((task, index) => (
                                <BackgroundTaskRow
                                  key={task.id}
                                  task={task}
                                  stripe={index % 2 === 0 ? 'odd' : 'even'}
                                  now={now.value}
                                  onDismiss={id => store.value.dismiss(id)}
                                />
                              ))}
                            </div>
                          </section>
                        )
                      : (
                          <div
                            key="collapsed"
                            ref={contentRef}
                            class="col-start-1 row-start-1 w-max max-w-64"
                          >
                            <button
                              type="button"
                              class="text-base-content focus-visible:outline-primary flex h-10 max-w-full cursor-pointer items-center gap-2.5 rounded-full px-3.5 text-left whitespace-nowrap transition-colors hover:bg-(--ui-state-hover) focus-visible:outline-2 focus-visible:outline-offset-[-2px] active:bg-(--ui-state-pressed)"
                              aria-expanded="false"
                              aria-label="展开后台任务"
                              onClick={() => store.value.expanded.value = true}
                            >
                              {renderBreathDot()}
                              <span class="truncate text-xs font-medium" aria-live="polite" data-tray-pill-label="">
                                {collapsedLabel.value}
                              </span>
                            </button>
                          </div>
                        )}
                  </Transition>
                </div>
              </div>
            )}
          </Transition>
        </div>
      )
    }
  },
})
