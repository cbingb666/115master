import type { ActionMenuGroup } from '@115master/ui'
import type { PropType } from 'vue'
import type { OfflineCategory, OfflineMutation, OfflinePage, OfflineRead, OfflineTask } from './useOfflineTasks'
import type { TaskStatusTone } from '@/components/TaskStatusBadge'
import { ActionMenu, Button, DrawerCloseButton, DrawerHeader, DrawerHeaderEnd, DrawerHeaderStart, DrawerTitle, Empty, Pagination, scrollbar, Skeleton, Tooltip, useModal } from '@115master/ui'
import { format } from '@115master/utils'
import { useResizeObserver } from '@vueuse/core'
import { computed, defineComponent, h, ref, useId, watch } from 'vue'
import FileName from '@/components/FileName'
import { TASK_ITEM_ACTION_BUTTON_CLASS, TaskItem, TaskItemDestination, TaskItemProgress } from '@/components/TaskItem'
import TaskStatusBadge from '@/components/TaskStatusBadge'
import { useToast } from '@/components/Toast'
import { PAGINATION_LABELS } from '@/constants'
import { useDriveFolderNames } from '@/hooks/useDriveFolderNames'
import { I, Icon } from '@/icons'
import { offlineTaskCategory as category } from './useOfflineTasks'

const categories = [
  { id: 'all', label: '全部' },
  { id: 'active', label: '进行中' },
  { id: 'completed', label: '已完成' },
  { id: 'failed', label: '已失败' },
] as const satisfies readonly { id: OfflineCategory, label: string }[]

const emptyTitles = {
  all: '暂无离线任务',
  active: '暂无进行中的任务',
  completed: '暂无已完成的任务',
  failed: '暂无失败任务',
} satisfies Record<OfflineCategory, string>

const statusLabels = {
  active: '进行中',
  completed: '已完成',
  failed: '失败',
} as const

type DisplayState = keyof typeof statusLabels

const statusTones: Record<DisplayState, TaskStatusTone> = {
  active: 'primary',
  completed: 'success',
  failed: 'error',
}

function displayState(task: OfflineTask, state: ReturnType<typeof category>, listCategory: OfflineCategory): DisplayState {
  if (state === 'failed')
    return 'failed'
  if (state === 'completed' || (state === 'pending-save' && task.move === 2))
    return 'completed'
  if (state === 'active' || state === 'pending-save')
    return 'active'
  if (listCategory !== 'all')
    return listCategory
  if (task.status === 2 && (task.move === 1 || task.move === 2) && task.displayStatus !== 'downloading')
    return 'completed'
  return 'active'
}

function failureReason(task: OfflineTask) {
  if (task.status === 2 && task.move === -1)
    return '网盘空间不足'
  return task.statusText?.trim().replace(/^(?:下载失败|已失败|失败)(?:[：:]\s*|$)/u, '')
}

function addedTime(value: number | null) {
  if (value === null || !Number.isFinite(value) || value <= 0)
    return null
  const ms = value < 100000000000 ? value * 1000 : value
  if (!Number.isFinite(ms) || ms > 8640000000000000)
    return null
  const text = format.recentDateTime(ms)
  const full = format.dateTime(ms)
  if (!text || !full)
    return null
  return { text, full, iso: new Date(ms).toISOString() }
}

export interface OfflineScrollPosition {
  category: OfflineCategory
  page: number
  top: number
}

const OfflineTaskPanel = defineComponent({
  name: 'OfflineTaskPanel',
  props: {
    category: { type: String as PropType<OfflineCategory>, required: true },
    read: { type: Object as PropType<OfflineRead>, required: true },
    mutation: { type: Object as PropType<OfflineMutation>, required: true },
    open: { type: Boolean, default: true },
    scrollPosition: { type: Object as PropType<OfflineScrollPosition>, default: undefined },
    busy: { type: Boolean, default: false },
    creating: { type: Boolean, default: false },
    onRefresh: { type: Function as PropType<() => Promise<void>>, required: true },
    onPage: { type: Function as PropType<(page: number) => Promise<void>>, required: true },
    onCategory: { type: Function as PropType<(category: OfflineCategory) => Promise<void>>, required: true },
    onRemove: { type: Function as PropType<(snapshot: OfflinePage, hashes: readonly string[]) => Promise<boolean>>, required: true },
    onRetry: { type: Function as PropType<(snapshot: OfflinePage, hash: string) => Promise<boolean>>, required: true },
  },
  emits: {
    create: (_notifySuccess: (message: string) => void) => true,
    openDirectory: (_cid: string) => true,
    close: () => true,
    login: () => true,
    savePosition: (_position: OfflineScrollPosition) => true,
  },
  setup(props, { emit }) {
    const modal = useModal()
    const toast = useToast()
    watch(() => props.read, (read) => {
      if (props.open && read.kind === 'error')
        toast.error(read.message)
    }, { immediate: true })
    watch(() => props.mutation, (mutation) => {
      if (props.open && mutation.kind === 'error')
        toast.error(mutation.message)
    })
    const tab = computed(() => props.category)
    const menu = ref<{ hash: string, x: number, y: number }>()
    const menuTarget = ref<HTMLElement>()
    const bodyScroll = ref<HTMLElement>()
    const panel = ref<HTMLElement>()
    const controls = ref<HTMLElement>()
    const list = ref<HTMLElement>()
    const independent = ref(false)
    useResizeObserver([bodyScroll, controls], () => {
      const body = bodyScroll.value
      const fixed = controls.value
      if (!body || !fixed || !panel.value) {
        independent.value = false
        return
      }
      const style = getComputedStyle(body)
      const gap = Number.parseFloat(getComputedStyle(panel.value).rowGap)
      const available = body.clientHeight - Number.parseFloat(style.paddingTop) - Number.parseFloat(style.paddingBottom) - fixed.offsetHeight - gap
      /** Keep two touch-sized rows available; otherwise the whole panel scrolls. */
      const minimum = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) * 6
      independent.value = available >= minimum
    })
    const scrollContainer = computed(() => independent.value ? list.value : bodyScroll.value)
    const id = useId()
    let confirming = false
    let restorePosition = true
    const snapshot = computed(() => props.read.kind === 'ready' ? props.read.page : props.read.kind === 'loading' || props.read.kind === 'error' ? props.read.previous : null)
    const items = computed(() => snapshot.value?.tasks ?? [])
    const locations = useDriveFolderNames(() => props.read.kind !== 'idle')
    watch(items, (tasks) => {
      tasks.forEach(task => task.directoryId && locations.resolve(task.directoryId))
      menu.value = undefined
    }, { immediate: true })
    const stale = computed(() => props.read.kind === 'error' && props.read.stale)
    const blocked = computed(() => props.busy || stale.value || (props.mutation.kind === 'error' && props.mutation.uncertain))
    const updating = computed(() => props.read.kind === 'loading' || props.mutation.kind === 'pending')
    const paginated = computed(() => {
      const page = snapshot.value
      return page && (page.page > 1 || page.pageCount === null || page.pageCount > 1) ? page : null
    })
    const size = (value: number | null) => value === null ? '大小未知' : value === 0 ? '0 KB' : format.fileSize(value)
    const rate = (value: number | null) => value === null ? '速度暂不可用' : `${value === 0 ? '0 KB' : format.fileSize(value)}/s`
    const actions = computed<ActionMenuGroup[]>(() => {
      const task = items.value.find(task => task.hash === menu.value?.hash)
      if (!task)
        return []
      return [[{
        id: 'directory',
        label: '打开目录',
        visible: !!task.directoryId,
        onSelect: () => {
          if (task.directoryId)
            emit('openDirectory', task.directoryId)
        },
      }, {
        id: 'retry',
        label: '重试',
        visible: category(task) === 'failed',
        disabled: blocked.value,
        onSelect: () => retry(task),
      }], [{
        id: 'remove',
        label: '移除任务',
        tone: 'destructive',
        disabled: blocked.value,
        onSelect: () => remove(task),
      }]]
    })

    function openMenu(task: OfflineTask, event: MouseEvent) {
      if (!(event.currentTarget instanceof HTMLElement))
        return
      const rect = event.currentTarget.getBoundingClientRect()
      menuTarget.value = event.currentTarget.closest<HTMLElement>('[data-ui-modal-root]') ?? undefined
      menu.value = { hash: task.hash, x: rect.right, y: rect.bottom }
    }

    async function retry(task: OfflineTask) {
      const page = snapshot.value
      if (!page || blocked.value)
        return
      if (await props.onRetry(page, task.hash))
        toast.success('已提交重试')
    }

    function restoreSavedPosition() {
      const target = scrollContainer.value
      const page = snapshot.value
      if (!restorePosition || !target?.clientHeight || !page)
        return
      const saved = props.scrollPosition
      restorePosition = false
      target.scrollTop = saved?.category === page.category && saved.page === page.page ? saved.top : 0
    }

    // The drawer can mount its content before the scroll container is visible.
    useResizeObserver(scrollContainer, restoreSavedPosition)
    watch([scrollContainer, () => snapshot.value?.category, () => snapshot.value?.page], ([target]) => {
      if (restorePosition)
        restoreSavedPosition()
      else if (target)
        target.scrollTop = 0
    }, { flush: 'post' })

    watch(() => props.open, (open) => {
      const target = scrollContainer.value
      const page = snapshot.value
      if (!open && page && target)
        emit('savePosition', { category: page.category, page: page.page, top: target.scrollTop })
    }, { flush: 'sync' })

    async function remove(task: OfflineTask) {
      const page = snapshot.value
      if (!page || blocked.value || confirming)
        return
      confirming = true
      try {
        const confirmed = await modal.confirm({
          title: '移除离线任务',
          keepPreviousVisible: true,
          content: () => [
            <div class="max-h-32 overflow-y-auto">
              <p>
                确定移除“
                <bdi class="app-file-name-wrap">{task.name}</bdi>
                ”吗？
              </p>
            </div>,
            h('p', { class: 'ui-text-muted mt-2 text-sm' }, '只移除这条任务记录，已保存到网盘的文件会保留。'),
            task.move !== 1 && h('p', { class: 'text-warning mt-2 text-sm' }, '尚未转存的文件可能无法保存到网盘。'),
          ],
          confirmText: '确认移除',
          cancelText: '取消',
          confirmColor: 'error',
          confirmOnEnter: false,
        })
        if (confirmed && !blocked.value && await props.onRemove(page, [task.hash]))
          toast.success('任务已移除')
      }
      finally {
        confirming = false
      }
    }

    function navigate(event: KeyboardEvent, index: number) {
      const target = event.key === 'ArrowRight' ? (index + 1) % categories.length : event.key === 'ArrowLeft' ? (index + categories.length - 1) % categories.length : event.key === 'Home' ? 0 : event.key === 'End' ? categories.length - 1 : undefined
      if (target === undefined)
        return
      event.preventDefault()
      if (props.mutation.kind === 'pending')
        return
      void props.onCategory(categories[target].id)
      if (event.currentTarget instanceof HTMLElement)
        event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[target]?.focus()
    }

    function feedback() {
      return (
        <>
          {props.read.kind === 'error' && (
            <Button variant="soft" size="sm" class="self-start sm:rounded-lg" disabled={props.busy} onClick={() => props.read.kind === 'error' && props.onPage(props.read.requestedPage)}>重新加载</Button>
          )}
          {props.mutation.kind === 'error' && props.mutation.uncertain && props.read.kind !== 'error' && (
            <Button variant="soft" size="sm" class="self-start sm:rounded-lg" disabled={props.busy} onClick={props.onRefresh}>刷新任务列表</Button>
          )}
        </>
      )
    }

    function row(task: OfflineTask, index: number) {
      const directory = task.directoryId
      const folder = directory ? locations.folders.get(directory) : undefined
      const added = addedTime(task.addedAt)
      const state = category(task)
      const display = displayState(task, state, snapshot.value?.category ?? tab.value)
      const progress = task.displayPercent ?? task.percent
      const downloading = state === 'active' && task.status === 1
      const sizeLabel = size(task.size)
      return (
        <TaskItem
          key={task.hash}
          stripe={index % 2 === 1 ? 'even' : 'odd'}
          ariaLabel={task.name}
          progressText={downloading ? (progress === null ? '进度暂不可用' : `${progress}%`) : undefined}
          speedText={downloading ? rate(task.rate) : undefined}
          speedTone={downloading && task.rate !== null && task.rate > 0 ? 'primary' : 'neutral'}
          sizeText={sizeLabel}
        >
          {{
            title: () => (
              <h3 class="text-base-content min-w-0 flex-1 text-sm leading-5 font-medium">
                <FileName name={task.name} lines={2} />
              </h3>
            ),
            actions: () => (
              <Button
                variant="ghost"
                shape="circle"
                size="xs"
                class={TASK_ITEM_ACTION_BUTTON_CLASS}
                aria-label={`更多操作：${task.name}`}
                aria-haspopup="menu"
                aria-expanded={menu.value?.hash === task.hash}
                onClick={event => openMenu(task, event)}
              >
                <Icon name={I.MORE} size="sm" aria-hidden="true" />
              </Button>
            ),
            progress: () => downloading && (
              <TaskItemProgress
                value={progress}
                max={100}
                ariaLabel={`${task.name} 下载进度`}
              />
            ),
            status: () => (
              <TaskStatusBadge
                tone={statusTones[display]}
                onClick={display === 'failed' ? () => toast.error(failureReason(task) || '未提供失败原因') : undefined}
              >
                {statusLabels[display]}
              </TaskStatusBadge>
            ),
            destination: () => directory && (
              <TaskItemDestination
                title={folder?.path}
                ariaLabel={folder?.path}
                onClick={() => emit('openDirectory', directory)}
              >
                {folder
                  ? <FileName name={folder.name} directory title={false} />
                  : <span dir="auto" class="truncate">查看保存目录</span>}
              </TaskItemDestination>
            ),
            time: () => added && (
              <time
                class="app-font-time shrink-0 whitespace-nowrap"
                datetime={added.iso}
                title={`添加时间：${added.full}`}
                aria-label={`添加时间：${added.full}`}
              >
                {added.text}
              </time>
            ),
            default: () => task.move === 2 && (state === 'failed' || state === 'pending-save') && (
              <p class="ui-text-muted mt-1.5 text-xs">
                {task.moveCount ? `部分转存（${task.moveCount} 个文件）` : '部分转存'}
              </p>
            ),
          }}
        </TaskItem>
      )
    }

    return () => (
      <div class="app-offline-tasks relative flex h-full min-h-0 flex-1 flex-col">
        <p role="status" class="sr-only">{props.mutation.kind === 'pending' ? '正在处理任务…' : props.read.kind === 'loading' ? `正在加载第 ${props.read.requestedPage} 页…` : ''}</p>
        <DrawerHeader separator="fade">
          <DrawerHeaderStart>
            <DrawerTitle>离线任务</DrawerTitle>
            {props.read.kind !== 'idle' && (
              <Tooltip content="刷新" placement="bottom">
                <Button
                  variant="ghost"
                  shape="circle"
                  size="sm"
                  class="ui-text-muted aria-disabled:opacity-50 pointer-coarse:size-11"
                  aria-label="刷新"
                  aria-disabled={props.busy || undefined}
                  onClick={() => !props.busy && props.onRefresh()}
                >
                  <Icon name={I.RESTART} size="custom" class="size-4.5" aria-hidden="true" />
                </Button>
              </Tooltip>
            )}
          </DrawerHeaderStart>
          <DrawerHeaderEnd>
            {props.read.kind !== 'idle' && (
              <Tooltip content="新建下载" placement="bottom">
                <Button
                  color="primary"
                  variant="soft"
                  shape="circle"
                  size="sm"
                  class="aria-disabled:opacity-50 pointer-coarse:size-11"
                  aria-label="新建下载"
                  aria-disabled={props.creating || props.mutation.kind === 'pending' || undefined}
                  onClick={() => {
                    if (!props.creating && props.mutation.kind !== 'pending')
                      emit('create', toast.success)
                  }}
                >
                  <Icon name={I.ADD_TASK} size="custom" class="size-4.5" aria-hidden="true" />
                </Button>
              </Tooltip>
            )}
            <DrawerCloseButton label="收起离线任务" onClick={() => emit('close')} />
          </DrawerHeaderEnd>
        </DrawerHeader>
        <div
          ref={bodyScroll}
          style="--offline-panel-gutter: 1.25rem; --task-panel-gutter: 1.25rem"
          class={[
            'relative flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overscroll-x-contain overscroll-y-none pt-4',
            'pr-[max(var(--offline-panel-gutter),env(safe-area-inset-right))] pb-[max(1.25rem,env(safe-area-inset-bottom))] pl-[max(var(--offline-panel-gutter),env(safe-area-inset-left))]',
            ...scrollbar(),
            independent.value ? 'overflow-y-hidden' : 'overflow-y-auto',
          ]}
        >
          <section
            ref={panel}
            data-app-offline-panel=""
            data-app-offline-scroll={independent.value ? 'list' : 'panel'}
            class={['flex min-h-0 flex-col gap-4', independent.value ? 'flex-1' : 'shrink-0']}
            aria-label="离线任务列表"
            aria-busy={updating.value}
          >
            {props.read.kind !== 'idle' && (
              <div ref={controls} class="flex shrink-0 flex-col gap-3">
                {feedback()}
                <div class="tabs tabs-box bg-base-content/[0.03] grid min-w-0 grid-cols-4 rounded-xl" role="tablist" aria-label="任务状态">
                  {categories.map((option, index) => (
                    <button
                      key={option.id}
                      id={`${id}-${option.id}`}
                      type="button"
                      role="tab"
                      aria-selected={tab.value === option.id}
                      aria-controls={`${id}-panel`}
                      tabindex={tab.value === option.id ? 0 : -1}
                      aria-disabled={props.mutation.kind === 'pending' || undefined}
                      class={['tab min-w-0 rounded-lg px-2 text-xs whitespace-nowrap transition-colors sm:text-sm pointer-coarse:min-h-11', tab.value === option.id ? 'tab-active bg-primary/10 font-medium text-[color-mix(in_oklab,var(--color-primary)_70%,var(--color-base-content))]' : 'ui-text-muted hover:text-base-content']}
                      onKeydown={event => navigate(event, index)}
                      onClick={() => props.mutation.kind !== 'pending' && props.onCategory(option.id)}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {props.read.kind === 'idle'
              ? (
                  <Empty title="登录后可查看离线任务">
                    {{ actions: () => <Button color="primary" variant="soft" size="sm" class="sm:rounded-lg" onClick={() => emit('login')}>登录</Button> }}
                  </Empty>
                )
              : (
                  <div
                    ref={list}
                    id={`${id}-panel`}
                    role="tabpanel"
                    tabindex={items.value.length ? undefined : 0}
                    aria-labelledby={`${id}-${tab.value}`}
                    class={['flex min-w-0 flex-col', ...scrollbar(), independent.value && 'mx-[calc(var(--offline-panel-gutter,0px)*-1)] min-h-0 flex-1 overflow-y-auto overscroll-y-none px-[var(--offline-panel-gutter,0px)]']}
                  >
                    {props.read.kind === 'loading' && !snapshot.value && (
                      <div class="flex flex-col" aria-hidden="true">
                        {(['w-3/4', 'w-3/5', 'w-4/5', 'w-1/2'] as const).map((titleWidth, index) => (
                          <div
                            key={index}
                            class={[
                              'mx-[calc(var(--offline-panel-gutter,0px)*-1)] px-[var(--offline-panel-gutter,0px)] py-3',
                              index % 2 === 1 && 'bg-base-content/[0.03]',
                            ]}
                          >
                            <div class="flex items-start justify-between gap-2">
                              <Skeleton shape="line" class={['mt-1 h-4', titleWidth]} />
                              <Skeleton shape="line" class="h-5 w-14 shrink-0" />
                            </div>
                            <div class="mt-2.5 flex items-center gap-3">
                              <Skeleton shape="line" class="h-3 w-24" />
                              <Skeleton shape="line" class="h-3 w-16" />
                              <Skeleton shape="line" class="ml-auto h-3 w-12" />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    {snapshot.value && (
                      items.value.length
                        ? <div class="flex flex-col">{items.value.map(row)}</div>
                        : <Empty title={snapshot.value.count === 0 ? emptyTitles[tab.value] : '本页暂无任务'} />
                    )}
                  </div>
                )}
          </section>
        </div>
        {paginated.value && (
          <footer class="flex shrink-0 flex-wrap items-center justify-center border-t border-[var(--ui-surface-border)] pt-4 pr-[max(1.25rem,env(safe-area-inset-right))] pb-[max(1.25rem,env(safe-area-inset-bottom))] pl-[max(1.25rem,env(safe-area-inset-left))]">
            <nav class="flex w-full flex-col items-center justify-center gap-1" aria-label="离线任务分页">
              <Pagination
                compact
                size="sm"
                currentPage={paginated.value.page}
                pageCount={paginated.value.pageCount}
                labels={PAGINATION_LABELS}
                disabled={props.busy || updating.value}
                onCurrentPageChange={props.onPage}
              />
              {paginated.value.pageCount === null && <p class="ui-text-muted text-center text-xs">总页数暂不可用，暂不能跳转下一页。</p>}
            </nav>
          </footer>
        )}
        <ActionMenu
          to={menuTarget.value}
          aria-label="离线任务操作"
          open={!!menu.value}
          position={menu.value ?? { x: 0, y: 0 }}
          groups={actions.value}
          onUpdate:open={(open) => {
            if (!open)
              menu.value = undefined
          }}
        />
      </div>
    )
  },
})

export default OfflineTaskPanel
