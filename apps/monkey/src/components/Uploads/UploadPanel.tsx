import type { ActionMenuGroup } from '@115master/ui'
import type { PropType } from 'vue'
import type { TaskStatusTone } from '@/components/TaskStatusBadge'
import type { UploadFeedback, UploadTabId } from '@/uploads/presentation'
import type { ClearableTaskStatus, TaskStatus, UploadTask } from '@/uploads/queue'
import { ActionMenu, Button, DrawerCloseButton, DrawerHeader, DrawerHeaderEnd, DrawerTitle, Empty, FileName, Pagination, PanelFooter, PanelScrollArea, Popup, Tooltip, useModal, useToast } from '@115master/ui'
import { format } from '@115master/utils'
import { computed, defineComponent, h, nextTick, ref, useId, watch } from 'vue'
import FilePathSummary from '@/components/FilePath/FilePathSummary'
import { TASK_ITEM_ACTION_BUTTON_CLASS, TaskItem, TaskItemDestination, TaskItemProgress } from '@/components/TaskItem'
import TaskStatusBadge from '@/components/TaskStatusBadge'
import { useTaskPanelScroll } from '@/components/useTaskPanelScroll'
import { ALL_FILES_LABEL, PAGINATION_DEFAULT_PAGE_SIZE, PAGINATION_LABELS } from '@/constants'
import { I, Icon } from '@/icons'
import { active, batchTitle, compareCreatedAtDesc, compareTimeDesc, countUploadTab, defaultUploadTab, describeBatchStatus, finished, formatBatchItemsSummary, matchUploadTab, selectBatchTab, summarize } from '@/uploads/presentation'

const labels: Record<TaskStatus, string> = {
  'queued': '排队中',
  'preparing': '正在准备目录',
  'hashing': '校验中',
  'uploading': '上传中',
  'registering': '正在保存到网盘',
  'paused': '已暂停',
  'needs-file': '本地来源不可用',
  'needs-permission': '等待授权',
  'failed': '已失败',
  'completed': '已完成',
  'cancelled': '已取消',
}

const tabs: readonly { id: UploadTabId, label: string }[] = [
  { id: 'active', label: '进行中' },
  { id: 'completed', label: '已完成' },
  { id: 'failed', label: '已失败' },
  { id: 'cancelled', label: '已取消' },
]
const UploadPanel = defineComponent({
  name: 'UploadPanel',

  props: {
    tasks: { type: Array as PropType<readonly UploadTask[]>, required: true },
    busy: { type: Boolean, default: false },
    checkable: { type: Boolean, default: false },
    feedback: { type: Object as PropType<UploadFeedback | null>, default: null },
  },
  emits: {
    upload: () => true,
    close: () => true,
    pause: (_id?: string, _batch?: string, _ids?: string[]) => true,
    resume: (_id?: string, _batch?: string, _ids?: string[]) => true,
    retry: (_id?: string, _batch?: string, _ids?: string[]) => true,
    cancel: (_id?: string, _batch?: string, _ids?: string[]) => true,
    authorize: (_batch: string, _id: string) => true,
    restart: (_id: string, _acknowledged?: boolean) => true,
    forget: (_id: string) => true,
    open: (_cid: string) => true,
    clear: (_status: ClearableTaskStatus) => true,
    check: () => true,
  },
  setup(props, { emit }) {
    const modal = useModal()
    const toast = useToast()
    watch(() => props.feedback, (feedback) => {
      if (feedback)
        toast[feedback.type](feedback.message)
    }, { immediate: true })
    const { body, controls, list, actions, independent, scrollContainer } = useTaskPanelScroll()
    const size = (bytes: number) => bytes === 0 ? '0 KB' : format.fileSize(bytes)
    const tab = ref<UploadTabId>('active')
    const page = ref(1)
    const overlay = ref<{ kind: 'failure' | 'menu', taskId: string, anchor: HTMLElement }>()
    const expanded = ref<Record<string, boolean>>({})
    const followRetry = ref(false)
    const id = useId()
    const cancelling = ref<{ batch: string, ids: string[], other: number } | null>(null)
    const limit = ref(50)
    const decision = ref<{ id: string, mode: 'restart' | 'forget' } | null>(null)

    function selectTab(nextTab: UploadTabId, preserveRetryFollow = false) {
      tab.value = nextTab
      page.value = 1
      limit.value = 50
      if (!preserveRetryFollow)
        followRetry.value = false
    }

    function triggerRetry(...args: [id?: string, batch?: string, ids?: string[]]) {
      followRetry.value = true
      emit('retry', ...args)
    }

    watch(tab, () => {
      expanded.value = {}
    })
    watch([tab, page], () => {
      overlay.value = undefined
      cancelling.value = null
      decision.value = null
      const target = scrollContainer.value
      if (target)
        target.scrollTop = 0
    }, { flush: 'post' })
    const category = computed(() => tabs.find(option => option.id === tab.value)!)
    const tabCounts = computed(() => ({
      active: countUploadTab(props.tasks, 'active'),
      completed: countUploadTab(props.tasks, 'completed'),
      failed: countUploadTab(props.tasks, 'failed'),
      cancelled: countUploadTab(props.tasks, 'cancelled'),
    }))
    const seenTasks = new Set<string>()
    watch(() => props.tasks.map(task => task.id), () => {
      const added = props.tasks.filter(task => !seenTasks.has(task.id))
      seenTasks.clear()
      for (const task of props.tasks)
        seenTasks.add(task.id)
      if (!added.length)
        return
      selectTab(defaultUploadTab(added))
    }, { immediate: true })
    watch(tabCounts, (counts) => {
      if (!followRetry.value)
        return
      if (tab.value === 'failed' && counts.failed === 0 && counts.active > 0) {
        selectTab('active', true)
      }
      else if (tab.value === 'active' && counts.active === 0) {
        followRetry.value = false
        if (counts.failed > 0)
          selectTab('failed')
        else if (counts.completed > 0)
          selectTab('completed')
      }
    })
    const batches = computed(() => {
      const grouped = new Map<string, { items: UploadTask[], createdAt?: number, order: number }>()
      for (const [index, task] of props.tasks.entries()) {
        const current = grouped.get(task.batch)
        const time = typeof task.createdAt === 'number' && Number.isFinite(task.createdAt) ? task.createdAt : undefined
        if (current) {
          current.items.push(task)
          current.order = index
          if (time !== undefined && (current.createdAt === undefined || time > current.createdAt))
            current.createdAt = time
        }
        else {
          grouped.set(task.batch, { items: [task], createdAt: time, order: index })
        }
      }
      return [...grouped.entries()].map(([batchId, { items, createdAt, order }]) => {
        const batchSummary = summarize(items)
        return {
          id: batchId,
          allItems: items,
          createdAt,
          order,
          single: items.length === 1 && !items[0].directory,
          batchState: describeBatchStatus(items, batchSummary),
          batchSummary,
        }
      }).sort(compareCreatedAtDesc)
    })
    const scoped = computed(() => props.tasks.filter(task => matchUploadTab(tab.value, task)))
    const groups = computed(() => batches.value.map((group) => {
      const { items: selected } = selectBatchTab(group.allItems, tab.value)
      const items = [...selected]
        .sort((a, b) => compareTimeDesc(a.createdAt, b.createdAt) || Number(active(b)) - Number(active(a)))
      return {
        ...group,
        items,
        shared: items.every(item => item.target === items[0].target) ? items[0] : undefined,
        visible: items,
        name: batchTitle(items),
      }
    }).filter(group => group.items.length))
    const directories = computed(() => new Map(props.tasks.flatMap(task =>
      task.directory && task.remoteId ? [[task.remoteId, task] as const] : [],
    )))
    function destinationLink(item: UploadTask, cid = item.target) {
      const base = item.target === '0'
        ? ALL_FILES_LABEL
        : item.destination?.replace(/^根目录(?= \/ )/, ALL_FILES_LABEL) || '原上传目录（点击查看）'
      const folders = cid === item.target ? [] : item.path.split('/').slice(0, -1)
      let parent = folders.length ? directories.value.get(cid) : undefined
      for (let i = folders.length - 1; i >= 0 && parent; i--) {
        folders[i] = parent.name
        parent = parent.cid ? directories.value.get(parent.cid) : undefined
      }
      const segments = [...base.split(' / '), ...folders]
      return (
        <TaskItemDestination title={segments.join(' / ')} onClick={() => emit('open', cid)}>
          <FilePathSummary segments={segments} title={false} />
        </TaskItemDestination>
      )
    }
    function isGroupExpanded(group: (typeof groups.value)[number]) {
      if (expanded.value[group.id] !== undefined)
        return expanded.value[group.id]
      if (!group.shared)
        return true
      return tab.value === 'failed'
        && !group.single
        && (
          group.items.length > 1
          || group.items[0].name !== group.name
          || group.items.some(item => item.remedy === 'restart' || item.remedy === 'reselect' || item.uncertain)
        )
    }
    const pageCount = computed(() => Math.max(1, Math.ceil(groups.value.length / PAGINATION_DEFAULT_PAGE_SIZE)))
    const pageGroups = computed(() => groups.value.slice((page.value - 1) * PAGINATION_DEFAULT_PAGE_SIZE, page.value * PAGINATION_DEFAULT_PAGE_SIZE))
    watch(pageCount, (count) => {
      if (page.value > count)
        page.value = count
    })
    const clearable = computed(() => groups.value.length && ['completed', 'failed', 'cancelled'].includes(tab.value) ? tab.value as ClearableTaskStatus : undefined)
    const bulk = computed(() => [
      { label: '暂停', name: '全部暂停', ids: scoped.value.filter(active).map(task => task.id), action: 'pause', run: (ids: string[]) => emit('pause', undefined, undefined, ids) },
      { label: '继续', name: '继续已暂停', ids: scoped.value.filter(task => task.status === 'paused').map(task => task.id), action: 'resume', run: (ids: string[]) => emit('resume', undefined, undefined, ids) },
      { label: '重试', name: '重试失败任务', ids: scoped.value.filter(task => task.status === 'failed' && task.remedy !== 'restart' && task.remedy !== 'reselect' && !task.uncertain).map(task => task.id), action: 'retry', run: (ids: string[]) => triggerRetry(undefined, undefined, ids) },
    ] as const)
    const overlayTask = computed(() => {
      const taskId = overlay.value?.taskId
      return taskId ? pageGroups.value.flatMap(group => group.items).find(task => task.id === taskId) : undefined
    })
    const menuGroups = computed<ActionMenuGroup[]>(() => {
      const task = overlayTask.value
      if (!task || finished(task))
        return []
      if (task.uncertain) {
        return [[
          { id: 'restart', label: '重新上传', visible: !!task.restartable && task.remedy !== 'restart', disabled: props.busy, onSelect: () => decide(task.id, 'restart') },
          { id: 'forget', label: '不再核对', disabled: props.busy, onSelect: () => decide(task.id, 'forget') },
        ]]
      }
      return [[{ id: 'cancel', label: '取消', tone: 'destructive', disabled: props.busy, onSelect: () => task.directory ? ask(task.batch, task.id) : emit('cancel', task.id) }]]
    })
    watch(overlayTask, (task) => {
      if (!task || (overlay.value?.kind === 'failure' ? task.status !== 'failed' : finished(task)))
        overlay.value = undefined
    })

    async function clear() {
      const status = clearable.value
      if (!status || props.busy)
        return
      const confirmed = await modal.confirm({
        title: '清空上传任务记录',
        keepPreviousVisible: true,
        content: () => [
          h('p', `确定清空所有${labels[status]}的上传任务记录吗？`),
          h('p', { class: 'ui-text-muted mt-2 text-sm' }, '此操作不会删除网盘中的文件。'),
        ],
        confirmText: '确认清空',
        cancelText: '取消',
        confirmColor: 'error',
        confirmOnEnter: false,
      })
      if (confirmed && !props.busy)
        emit('clear', status)
    }

    function navigate(event: KeyboardEvent, index: number) {
      const target = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : undefined
      if (target === undefined)
        return
      event.preventDefault()
      selectTab(tabs[target].id)
      ;(event.currentTarget as HTMLElement).parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[target]?.focus()
    }

    async function ask(batch: string, selectedId?: string) {
      const selected = props.tasks.filter(task => task.batch === batch && (selectedId ? task.id === selectedId : scoped.value.includes(task)))
      const items = props.tasks.filter(task => !finished(task) && !task.uncertain && selected.some(entry => entry.id === task.id || (entry.directory && entry.batch === task.batch && entry.root === task.root && task.path.startsWith(`${entry.path}/`))))
      cancelling.value = { batch, ids: items.map(task => task.id), other: items.filter(task => !scoped.value.includes(task)).length }
      await nextTick()
      document.getElementById(`${id}-cancel`)?.focus()
    }

    function confirmCancel(batch: string) {
      const pending = cancelling.value
      if (!pending || pending.batch !== batch || props.busy)
        return
      emit('cancel', undefined, undefined, pending.ids)
      cancelling.value = null
    }

    function permissions(items: UploadTask[]) {
      const sources = [...new Map(items.filter(task => task.status === 'needs-permission').map(task => [task.origin?.id ?? task.id, task])).values()]
      return sources.map((task, index) => {
        const name = task.origin?.name ?? task.name
        return { id: task.id, name: sources.filter(entry => (entry.origin?.name ?? entry.name) === name).length > 1 ? `${name}（来源 ${index + 1}）` : name }
      })
    }

    function label(task: UploadTask) {
      if (task.uncertain)
        return task.status === 'cancelled' ? '已停止核对' : '上传结果待确认'
      return labels[task.status]
    }

    async function decide(task: string, mode: 'restart' | 'forget') {
      decision.value = { id: task, mode }
      await nextTick()
      document.getElementById(`${id}-decision`)?.focus()
    }

    function decided(task: string) {
      if (decision.value?.mode === 'restart')
        emit('restart', task, true)
      else
        emit('forget', task)
      decision.value = null
    }

    function remedy(task: UploadTask) {
      if (task.remedy === 'reselect')
        return '目标目录不可写，请选择其他目录继续上传。'
      if (task.uncertain)
        return '暂时无法确认文件是否已保存到网盘，请核对结果。'
      if (task.remedy === 'restart')
        return '当前上传会话无法继续。'
      if (task.remedy === 'relogin')
        return '登录已失效，请重新登录后重试。'
      if (task.remedy === 'verify')
        return '需要完成网盘验证后重试。'
      return task.directory ? '目录尚未准备好，重试后可继续上传。' : '上传未完成，已保留可恢复的进度，请重试。'
    }

    function toggleOverlay(kind: 'failure' | 'menu', task: UploadTask, event: MouseEvent) {
      if (!(event.currentTarget instanceof HTMLElement))
        return
      overlay.value = overlay.value?.kind === kind && overlay.value.taskId === task.id
        ? undefined
        : { kind, taskId: task.id, anchor: event.currentTarget }
    }

    function quickAction(task: UploadTask) {
      if (active(task))
        return { title: '暂停', icon: I.PAUSE, run: () => emit('pause', task.id) }
      if (task.status === 'paused')
        return { title: '继续', icon: I.PLAY, run: () => emit('resume', task.id) }
      if (task.status !== 'failed')
        return undefined
      if (task.remedy === 'reselect')
        return { title: '选择目录', run: () => triggerRetry(task.id) }
      if (task.remedy === 'restart')
        return task.restartable ? { title: '重新上传', run: () => task.uncertain ? decide(task.id, 'restart') : emit('restart', task.id) } : undefined
      if (task.uncertain)
        return { title: '核对结果', run: () => triggerRetry(task.id) }
      if (task.remedy === 'relogin' || task.remedy === 'verify')
        return { title: task.remedy === 'relogin' ? '重新登录' : '去验证', run: () => triggerRetry(task.id) }
      return { title: '重试', icon: I.RESTART, run: () => triggerRetry(task.id) }
    }

    function statusTone(task: UploadTask): TaskStatusTone {
      if (task.status === 'failed')
        return 'error'
      if (active(task))
        return 'primary'
      if (task.status === 'completed')
        return 'success'
      if (task.status === 'needs-file' || task.status === 'needs-permission')
        return 'warning'
      return 'neutral'
    }

    function taskBadge(task: UploadTask) {
      const failed = task.status === 'failed'
      return (
        <TaskStatusBadge
          tone={statusTone(task)}
          aria-haspopup={failed ? 'dialog' : undefined}
          aria-expanded={failed ? overlay.value?.kind === 'failure' && overlay.value.taskId === task.id : undefined}
          onClick={failed ? event => toggleOverlay('failure', task, event) : undefined}
        >
          {failed && !task.uncertain ? '失败' : label(task)}
        </TaskStatusBadge>
      )
    }

    function taskHeaderActions(task: UploadTask, action: ReturnType<typeof quickAction>) {
      const canManage = !finished(task) && (!task.uncertain || !active(task))
      if (!action?.icon && !canManage)
        return null
      return (
        <>
          {action?.icon && (
            <Tooltip content={action.title}>
              <Button
                variant="ghost"
                shape="circle"
                size="xs"
                class={TASK_ITEM_ACTION_BUTTON_CLASS}
                disabled={props.busy}
                aria-label={`${action.title} ${task.name}`}
                onClick={action.run}
              >
                <Icon name={action.icon} size="xs" aria-hidden="true" />
              </Button>
            </Tooltip>
          )}
          {canManage && (
            <Button
              variant="ghost"
              shape="circle"
              size="xs"
              class={TASK_ITEM_ACTION_BUTTON_CLASS}
              aria-label={`更多操作：${task.name}`}
              aria-haspopup="menu"
              aria-expanded={overlay.value?.kind === 'menu' && overlay.value.taskId === task.id}
              onClick={event => toggleOverlay('menu', task, event)}
            >
              <Icon name={I.MORE} size="sm" aria-hidden="true" />
            </Button>
          )}
        </>
      )
    }

    function taskTransfer(task: UploadTask) {
      if (task.directory || !['hashing', 'uploading', 'paused'].includes(task.status))
        return null
      const bytes = task.status === 'hashing' ? task.preparedBytes ?? 0 : task.completed
      const percent = task.size > 0 ? Math.min(100, Math.floor(bytes / task.size * 100)) : 0
      return {
        bytes,
        max: Math.max(1, task.size),
        tone: (task.status === 'paused' ? 'neutral' : 'primary') as 'primary' | 'neutral',
        percentText: task.size > 0 ? `${percent}%` : undefined,
        volumeText: `${size(bytes)} / ${size(task.size)}`,
        speed: task.status === 'uploading' && task.speed > 0 ? `${size(task.speed)}/s` : undefined,
      }
    }

    function renderDecisionConfirm(taskId: string) {
      if (decision.value?.id !== taskId)
        return null
      return (
        <div id={`${id}-decision`} tabindex={-1} role="group" aria-label="上传结果确认" class="bg-base-200 mt-2.5 rounded-lg p-3 text-sm">
          <p>网盘中可能已有文件。重新上传可能产生重复文件；不再核对不会删除网盘文件。</p>
          <div class="mt-2 flex gap-2">
            <Button class="sm:rounded-lg" variant="solid" color={decision.value.mode === 'restart' ? 'primary' : 'error'} size="sm" disabled={props.busy} onClick={() => decided(taskId)}>{decision.value.mode === 'restart' ? '确认重新上传' : '确认不再核对'}</Button>
            <Button class="sm:rounded-lg" variant="soft" size="sm" onClick={() => decision.value = null}>返回</Button>
          </div>
        </div>
      )
    }

    return () => (
      <div class={['relative flex h-full min-h-0 flex-1 flex-col', pageCount.value <= 1 && !clearable.value && 'pb-[env(safe-area-inset-bottom)]']}>
        <DrawerHeader>
          <DrawerTitle>上传任务</DrawerTitle>
          <DrawerHeaderEnd>
            <Tooltip content="上传" placement="bottom">
              <Button color="primary" variant="soft" shape="circle" size="sm" class="pointer-coarse:size-11" aria-label="上传" onClick={() => emit('upload')}>
                <Icon name={I.ADD_TASK} size="custom" class="size-4.5" aria-hidden="true" />
              </Button>
            </Tooltip>
            <DrawerCloseButton label="收起上传任务" onClick={() => emit('close')} />
          </DrawerHeaderEnd>
        </DrawerHeader>
        <PanelScrollArea
          ref={body}
          scrollable={!independent.value}
          inset="none"
          data-app-upload-scroll-container=""
          class={['flex flex-1 flex-col [--task-panel-gutter:var(--ui-panel-gutter-standard)]', independent.value && 'overflow-hidden']}
        >
          <section aria-label="上传任务" data-app-upload-panel="" data-app-upload-scroll={independent.value ? 'list' : 'panel'} class={['flex min-h-0 flex-col', independent.value ? 'flex-1' : 'shrink-0']}>
            <div ref={controls} class="ui-panel-gutter flex shrink-0 flex-col gap-3 pt-(--ui-panel-inset-compact)">
              {props.checkable && (
                <Button variant="soft" size="sm" class="self-start sm:rounded-lg" onClick={() => emit('check')}>重新检查</Button>
              )}
              <div class="flex min-w-0 flex-col gap-2">
                <div class="tabs tabs-box bg-base-content/[0.03] min-w-0 flex-nowrap overflow-x-auto rounded-xl" role="tablist" aria-label="任务状态">
                  {tabs.map((option, index) => (
                    <button
                      id={`${id}-${option.id}`}
                      key={option.id}
                      type="button"
                      role="tab"
                      aria-selected={tab.value === option.id}
                      aria-controls={`${id}-panel`}
                      tabindex={tab.value === option.id ? 0 : -1}
                      class={[
                        'tab flex-1 flex-nowrap gap-1 rounded-lg px-2 text-xs whitespace-nowrap sm:gap-2 sm:text-sm pointer-coarse:min-h-11',
                        tab.value === option.id
                          ? 'tab-active bg-primary/10 font-medium text-[color-mix(in_oklab,var(--color-primary)_70%,var(--color-base-content))]'
                          : 'ui-text-muted hover:text-base-content',
                      ]}
                      onKeydown={event => navigate(event, index)}
                      onClick={() => selectTab(option.id)}
                    >
                      {option.label}
                      {' '}
                      <span class="shrink-0 text-xs font-normal tabular-nums">{tabCounts.value[option.id]}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div class={['relative flex min-h-0 flex-col', independent.value && 'flex-1']}>
              <PanelScrollArea ref={list} scrollable={independent.value} id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${tab.value}`} class={['flex flex-col', independent.value && 'flex-1']} tabindex={0}>
                {bulk.value.some(({ ids }) => ids.length > 1) && (
                  <div class="border-base-content/10 mb-2 flex flex-wrap items-center gap-2 border-b pb-3" role="group" aria-label="批量上传操作">
                    {bulk.value.filter(({ ids }) => ids.length > 1).map(({ action, name, ids, label, run }) => (
                      <Button key={action} class="sm:rounded-lg" variant="soft" color={action === 'retry' ? 'primary' : undefined} size="sm" disabled={props.busy} aria-label={name} onClick={() => run(ids)}>{label}</Button>
                    ))}
                  </div>
                )}
                {!groups.value.length && (
                  <Empty
                    title={`暂无${category.value.label}`}
                    v-slots={tab.value === 'active'
                      ? {
                          actions: () => (
                            <Button
                              color="primary"
                              variant="soft"
                              size="sm"
                              class="gap-1.5 sm:rounded-lg pointer-coarse:min-h-11"
                              onClick={() => emit('upload')}
                            >
                              <Icon name={I.FILE_UPLOAD} size="sm" aria-hidden="true" />
                              上传文件
                            </Button>
                          ),
                        }
                      : undefined}
                  />
                )}
                {pageGroups.value.map((group, index) => {
                  const task = group.single ? group.items[0] : undefined
                  const action = task && quickAction(task)
                  const transfer = task ? taskTransfer(task) : null
                  const hasActive = !task && group.items.some(active)
                  const groupExpanded = !task && isGroupExpanded(group)
                  const titleIsFile = group.items.length === 1 && !group.items[0].directory && group.items[0].name === group.name
                  const singleFailedItem = !task && group.items.length === 1 && group.items[0].status === 'failed' ? group.items[0] : undefined
                  const retryableFailedIds = group.items
                    .filter(item => item.status === 'failed' && item.remedy !== 'restart' && item.remedy !== 'reselect')
                    .map(item => item.id)
                  const inActiveTab = tab.value === 'active'
                  const batchDetail = group.batchState.detail ?? formatBatchItemsSummary(group.items)
                  const batchSizeText = inActiveTab
                    ? (group.batchSummary.count > 0 ? size(group.batchSummary.total) : undefined)
                    : (group.items.some(item => !item.directory)
                        ? size(group.items.reduce((sum, item) => sum + (item.directory ? 0 : item.size), 0))
                        : undefined)
                  return (
                    <TaskItem
                      key={group.id}
                      stripe={index % 2 === 1 ? 'even' : 'odd'}
                      ariaLabel={`上传批次 ${group.name}`}
                      progressText={task
                        ? transfer?.percentText
                        : (hasActive ? `${group.batchSummary.percent}%` : undefined)}
                      speedText={task
                        ? transfer?.speed
                        : (inActiveTab && group.batchSummary.speed > 0 ? `${size(group.batchSummary.speed)}/s` : undefined)}
                      detailText={task ? undefined : batchDetail}
                      sizeText={task
                        ? (transfer ? transfer.volumeText : size(task.size))
                        : batchSizeText}
                    >
                      {{
                        title: () => task
                          ? (
                              <h3 class="text-base-content min-w-0 flex-1 text-sm leading-5 font-medium">
                                <FileName name={task.name} directory={task.directory} lines={2} />
                              </h3>
                            )
                          : (
                              <button
                                type="button"
                                class="hover:text-primary focus-visible:outline-primary text-base-content flex min-w-0 flex-1 cursor-pointer items-start gap-1.5 rounded text-left text-sm leading-5 font-medium transition-colors"
                                title={group.name}
                                aria-expanded={groupExpanded}
                                aria-controls={`${id}-files-${group.id}`}
                                aria-label={`${groupExpanded ? '收起' : '展开'} ${group.name}`}
                                onClick={() => {
                                  overlay.value = undefined
                                  expanded.value[group.id] = !groupExpanded
                                }}
                              >
                                <FileName name={group.name} directory={!titleIsFile} lines={2} title={false} />
                                <Icon name={I.RIGHT} size="xs" class={['ui-text-muted mt-1 shrink-0 transition-transform motion-reduce:transition-none', groupExpanded && 'rotate-90']} aria-hidden="true" />
                              </button>
                            ),
                        actions: () => task ? taskHeaderActions(task, action) : null,
                        progress: () => task
                          ? transfer && (
                            <TaskItemProgress
                              value={transfer.bytes}
                              max={transfer.max}
                              ariaLabel={`${labels[task.status]} ${task.name}`}
                              tone={transfer.tone}
                            />
                          )
                          : hasActive && (
                            <TaskItemProgress
                              value={group.batchSummary.percent}
                              max={100}
                              ariaLabel={`${group.name} 上传进度`}
                              tone="primary"
                            />
                          ),
                        status: () => task
                          ? taskBadge(task)
                          : (
                              <TaskStatusBadge
                                tone={group.batchState.tone}
                                aria-haspopup={singleFailedItem ? 'dialog' : undefined}
                                aria-expanded={singleFailedItem ? overlay.value?.kind === 'failure' && overlay.value.taskId === singleFailedItem.id : undefined}
                                onClick={singleFailedItem ? event => toggleOverlay('failure', singleFailedItem, event) : undefined}
                              >
                                {group.batchState.label}
                              </TaskStatusBadge>
                            ),
                        destination: () => group.shared
                          ? destinationLink(group.shared, group.items.length === 1 ? group.shared.cid : group.shared.target)
                          : <span class="ui-text-muted">多个保存位置</span>,
                        time: () => group.createdAt !== undefined
                          ? (
                              <time
                                class="ui-font-time shrink-0 whitespace-nowrap"
                                datetime={new Date(group.createdAt).toISOString()}
                                title={`创建时间：${format.dateTime(group.createdAt)}`}
                              >
                                {format.recentDateTime(group.createdAt)}
                              </time>
                            )
                          : null,
                        default: () => (
                          <>
                            {action && !action.icon && (
                              <div class="mt-2">
                                <Button class="sm:rounded-lg" variant="soft" color="primary" size="xs" disabled={props.busy} onClick={action.run}>{action.title}</Button>
                              </div>
                            )}
                            {group.items.some(item => item.status === 'needs-permission') && (
                              <div role="group" aria-label="恢复上传授权" class="border-primary/20 bg-primary/5 mt-2.5 rounded-xl border p-3 sm:rounded-lg">
                                <p class="text-sm font-medium">
                                  {`需要授权读取 ${permissions(group.items).length} 个本地来源`}
                                </p>
                                <p class="ui-text-muted mt-1 text-xs">点击来源旁的“继续”，授权后恢复对应任务。</p>
                                <div class="mt-3 flex flex-col gap-2">
                                  {permissions(group.items).map(source => (
                                    <div key={source.id} class="flex items-center justify-between gap-3">
                                      <span dir="auto" class="app-file-name-wrap min-w-0 text-sm">
                                        来源：
                                        <bdi dir="auto">{source.name}</bdi>
                                      </span>
                                      <Button color="primary" variant="solid" size="sm" class="shrink-0 sm:rounded-lg" disabled={props.busy} aria-label={`继续上传 ${source.name}`} onClick={() => emit('authorize', group.id, source.id)}>继续</Button>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                            {!group.single && (
                              <div class="mt-2 flex flex-wrap items-center gap-1.5 empty:hidden" role="group" aria-label="本分类操作">
                                {group.items.some(active) && <Button class="sm:rounded-lg" variant="soft" size="xs" disabled={props.busy} aria-label="暂停本分类任务" onClick={() => emit('pause', undefined, group.id, group.items.map(item => item.id))}>暂停</Button>}
                                {group.items.some(item => item.status === 'paused') && <Button class="sm:rounded-lg" variant="soft" size="xs" disabled={props.busy} aria-label="继续本分类已暂停" onClick={() => emit('resume', undefined, group.id, group.items.map(item => item.id))}>继续</Button>}
                                {retryableFailedIds.length > 0 && <Button class="sm:rounded-lg" variant="soft" color="primary" size="xs" disabled={props.busy} aria-label="重试本分类失败项" onClick={() => triggerRetry(undefined, group.id, retryableFailedIds)}>重试</Button>}
                                {group.items.some(item => !finished(item) && !item.uncertain) && <Button class="sm:rounded-lg" variant="ghost" color="error" size="xs" disabled={props.busy} aria-label={`取消 ${group.name} 当前分类的任务`} onClick={() => ask(group.id)}>取消</Button>}
                              </div>
                            )}
                            {cancelling.value?.batch === group.id && (
                              <div id={`${id}-cancel`} tabindex={-1} role="group" aria-label="取消确认" class="bg-base-200 mt-2.5 rounded-lg p-3 text-sm">
                                <p>{`停止选中的 ${cancelling.value.ids.length} 项任务？`}</p>
                                {cancelling.value.other > 0 && (
                                  <p class="text-warning">
                                    {`包含其他分类中的 ${cancelling.value.other} 项子任务。`}
                                  </p>
                                )}
                                <p class="ui-text-muted">已完成文件将保留在网盘。</p>
                                <div class="mt-2 flex gap-2">
                                  <Button class="sm:rounded-lg" variant="solid" color="error" size="sm" disabled={props.busy} onClick={() => confirmCancel(group.id)}>确认取消</Button>
                                  <Button class="sm:rounded-lg" variant="soft" size="sm" onClick={() => cancelling.value = null}>保留任务</Button>
                                </div>
                              </div>
                            )}
                            {!group.single && group.items.some(item => item.status === 'needs-file') && (
                              <p class="text-warning mt-2 text-sm">
                                {`本批有 ${group.items.filter(item => item.status === 'needs-file').length} 项本地来源不可用，无法继续。可展开查看原因或取消任务。`}
                              </p>
                            )}
                            {task && (
                              <>
                                {task.path !== task.name && (
                                  <p dir="auto" class="ui-text-muted app-file-name-wrap mt-1.5 text-xs">
                                    原路径：
                                    <bdi dir="auto">{task.path}</bdi>
                                  </p>
                                )}
                                {task.status === 'needs-file' && <p class="text-warning mt-1.5 text-xs">{task.error || '未保存可恢复的本地来源，无法继续此任务。'}</p>}
                                {task.status === 'queued' && task.error && <p class="ui-text-muted mt-1.5 text-xs">{task.error}</p>}
                                {renderDecisionConfirm(task.id)}
                              </>
                            )}
                            {!task && groupExpanded && (
                              <ul id={`${id}-files-${group.id}`} class="border-base-content/10 divide-base-content/[0.06] mt-2.5 divide-y border-l-2 pl-3" aria-label="上传文件列表">
                                {group.visible.slice(0, limit.value).map((item) => {
                                  const itemAction = quickAction(item)
                                  const itemHeaderActions = taskHeaderActions(item, itemAction)
                                  const itemTransfer = taskTransfer(item)
                                  return (
                                    <li key={item.id} class="py-2 first:pt-0.5 last:pb-0.5">
                                      <div class="flex items-start justify-between gap-2">
                                        <span dir="auto" class="app-file-name-wrap min-w-0 flex-1 text-sm leading-5">{item.name}</span>
                                        {itemHeaderActions && (
                                          <div class="-mt-0.5 -mr-1.5 flex shrink-0 items-center gap-0.5">
                                            {itemHeaderActions}
                                          </div>
                                        )}
                                      </div>
                                      {(!group.shared || (group.items.length > 1 && item.cid && item.cid !== item.target)) && (
                                        <div class="mt-1 flex min-w-0 text-xs">{destinationLink(item, item.cid)}</div>
                                      )}
                                      {item.path !== item.name && (
                                        <p dir="auto" class="text-base-content/55 app-file-name-wrap mt-0.5 text-xs">
                                          原路径：
                                          <bdi dir="auto">{item.path}</bdi>
                                        </p>
                                      )}
                                      {itemTransfer && (
                                        <TaskItemProgress
                                          value={itemTransfer.bytes}
                                          max={itemTransfer.max}
                                          ariaLabel={`${labels[item.status]} ${item.name}`}
                                          tone={itemTransfer.tone}
                                          compact
                                        />
                                      )}
                                      <div class={['flex min-h-5 items-center gap-x-2 text-xs tabular-nums', itemTransfer ? 'mt-1.5' : 'mt-2']}>
                                        {taskBadge(item)}
                                        {itemTransfer?.percentText && (
                                          <span class="app-font-file-size text-base-content/80 shrink-0 font-medium whitespace-nowrap">{itemTransfer.percentText}</span>
                                        )}
                                        {itemTransfer?.speed && (
                                          <span class="app-font-file-size shrink-0 font-medium whitespace-nowrap text-[color-mix(in_oklab,var(--color-primary)_72%,var(--color-base-content))]">{itemTransfer.speed}</span>
                                        )}
                                        {(itemTransfer || !item.directory)
                                          ? (
                                              <span class="app-font-file-size ui-text-muted ml-auto shrink-0 whitespace-nowrap">{itemTransfer ? itemTransfer.volumeText : size(item.size)}</span>
                                            )
                                          : (
                                              <span class="ui-text-muted ml-auto shrink-0 whitespace-nowrap">文件夹</span>
                                            )}
                                      </div>
                                      {item.status === 'needs-file' && <p class="text-warning mt-1.5 text-xs">{item.error || '未保存可恢复的本地来源，无法继续此任务。'}</p>}
                                      {item.status === 'queued' && item.error && <p class="ui-text-muted mt-1.5 text-xs">{item.error}</p>}
                                      {itemAction && !itemAction.icon && (
                                        <div class="mt-2">
                                          <Button class="sm:rounded-lg" variant="soft" color="primary" size="xs" disabled={props.busy} onClick={itemAction.run}>{itemAction.title}</Button>
                                        </div>
                                      )}
                                      {renderDecisionConfirm(item.id)}
                                    </li>
                                  )
                                })}
                                {group.visible.length > limit.value && <li class="py-2"><Button class="sm:rounded-lg" variant="ghost" size="sm" onClick={() => limit.value += 50}>显示更多文件</Button></li>}
                              </ul>
                            )}
                          </>
                        ),
                      }}
                    </TaskItem>
                  )
                })}
              </PanelScrollArea>
              {clearable.value && (
                <div ref={actions} class={['ui-z-raised pointer-events-none shrink-0', !independent.value && 'sticky bottom-0']}>
                  <PanelFooter density="compact" class={['[--ui-panel-gutter:var(--ui-panel-gutter-standard)]', pageCount.value > 1 && 'pb-(--ui-panel-inset-compact)']}>
                    <Button
                      variant="ghost"
                      size="sm"
                      class="ui-surface-floating pointer-events-auto rounded-full px-3.5"
                      disabled={props.busy}
                      onClick={clear}
                    >
                      清空记录
                    </Button>
                  </PanelFooter>
                </div>
              )}
            </div>
          </section>
        </PanelScrollArea>
        {pageCount.value > 1 && (
          <PanelFooter align="center">
            <nav class="flex w-full flex-col items-center justify-center gap-1" aria-label="上传任务分页">
              <Pagination
                compact
                size="sm"
                currentPage={page.value}
                pageCount={pageCount.value}
                labels={PAGINATION_LABELS}
                disabled={props.busy}
                onCurrentPageChange={(next: number) => {
                  if (!props.busy)
                    page.value = next
                }}
              />
            </nav>
          </PanelFooter>
        )}
        <Popup open={overlay.value?.kind === 'failure' && overlayTask.value?.status === 'failed'} anchor={overlay.value?.anchor} placement="top-end" aria-label="错误详情" onUpdate:open={open => !open && overlay.value?.kind === 'failure' && (overlay.value = undefined)}>
          {overlayTask.value?.status === 'failed' && (
            <div class="max-h-[50vh] max-w-[min(18rem,80vw)] space-y-1 overflow-auto px-3 py-2 text-sm wrap-anywhere">
              <p>{remedy(overlayTask.value)}</p>
              {!overlayTask.value.directory && overlayTask.value.completed > 0 && <p class="ui-text-muted tabular-nums">{`${size(overlayTask.value.completed)} / ${size(overlayTask.value.size)}`}</p>}
              {overlayTask.value.error && <p>{overlayTask.value.error}</p>}
            </div>
          )}
        </Popup>
        <ActionMenu open={overlay.value?.kind === 'menu' && menuGroups.value.length > 0} anchor={overlay.value?.anchor} placement="bottom-end" aria-label="上传任务操作" groups={menuGroups.value} onUpdate:open={open => !open && overlay.value?.kind === 'menu' && (overlay.value = undefined)} />
      </div>
    )
  },
})

export default UploadPanel
