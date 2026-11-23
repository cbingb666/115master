import type { ActionMenuGroup } from '@115master/ui'
import type { PropType } from 'vue'
import type { OfflineCategory, OfflineMutation, OfflinePage, OfflineRead, OfflineTask } from './useOfflineTasks'
import { ActionMenu, Button, Empty, NavigationStack, Popup, Progress, scrollbar, Tooltip, useModal } from '@115master/ui'
import { format } from '@115master/utils'
import { useResizeObserver } from '@vueuse/core'
import { computed, defineComponent, h, ref, useId, watch } from 'vue'
import { listRowBackground } from '@/components/FileItem/appearance'
import { useDriveFolderNames } from '@/hooks/useDriveFolderNames'
import { I, Icon } from '@/icons'
import { offlineTaskCategory as category } from './useOfflineTasks'
import './OfflineTaskPanel.css'

const categories = [
  { id: 'all', label: '全部' },
  { id: 'active', label: '进行中' },
  { id: 'completed', label: '已完成' },
  { id: 'failed', label: '已失败' },
] as const satisfies readonly { id: OfflineCategory, label: string }[]

const emptyDescriptions = {
  all: '暂无离线任务',
  active: '暂无进行中的任务',
  completed: '暂无已完成的任务',
  failed: '暂无失败任务',
} satisfies Record<OfflineCategory, string>

function label(task: OfflineTask, state: ReturnType<typeof category>) {
  if (state === 'failed')
    return '失败'
  if (state === 'unknown')
    return '待确认'
  if (state === 'pending-save')
    return task.move === 2 ? '部分转存' : '转存待确认'
  if (state === 'completed')
    return '完成'
  return task.status === 4 ? '寻找资源' : '下载中'
}

function failureReason(task: OfflineTask) {
  if (task.status === 2 && task.move === -1)
    return '网盘空间不足'
  return task.statusText?.trim().replace(/^(?:下载失败|已失败|失败)(?:[：:]\s*|$)/u, '')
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
    notice: { type: String, default: '' },
    onRefresh: { type: Function as PropType<() => Promise<void>>, required: true },
    onPage: { type: Function as PropType<(page: number) => Promise<void>>, required: true },
    onCategory: { type: Function as PropType<(category: OfflineCategory) => Promise<void>>, required: true },
    onRemove: { type: Function as PropType<(snapshot: OfflinePage, hashes: readonly string[]) => Promise<boolean>>, required: true },
    onRetry: { type: Function as PropType<(snapshot: OfflinePage, hash: string) => Promise<boolean>>, required: true },
  },
  emits: {
    create: () => true,
    openDirectory: (_cid: string) => true,
    close: () => true,
    login: () => true,
    savePosition: (_position: OfflineScrollPosition) => true,
  },
  setup(props, { emit }) {
    const modal = useModal()
    const tab = computed(() => props.category)
    const menu = ref<{ hash: string, x: number, y: number }>()
    const failurePopup = ref<{ task: OfflineTask, anchor: HTMLElement }>()
    const reason = computed(() => failurePopup.value && failureReason(failurePopup.value.task))
    const rejection = computed(() => props.mutation.kind === 'retry-rejected' && props.mutation.hash === failurePopup.value?.task.hash ? props.mutation.message : undefined)
    const menuTarget = ref<HTMLElement>()
    const panel = ref<HTMLElement>()
    const controls = ref<HTMLElement>()
    const list = ref<HTMLElement>()
    const independent = ref(false)
    const container = computed(() => panel.value?.parentElement)
    useResizeObserver([container, controls], () => {
      const parent = container.value
      const fixed = controls.value
      if (!parent || !fixed || !panel.value?.closest('.app-offline-window')) {
        independent.value = false
        return
      }
      const style = getComputedStyle(parent)
      const gap = Number.parseFloat(getComputedStyle(panel.value).rowGap)
      const available = parent.clientHeight - Number.parseFloat(style.paddingTop) - Number.parseFloat(style.paddingBottom) - fixed.offsetHeight - gap
      /** Keep two touch-sized rows available; otherwise the whole panel scrolls. */
      const minimum = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) * 6
      independent.value = available >= minimum
    })
    const scrollContainer = computed(() => independent.value ? list.value : panel.value?.closest<HTMLElement>('.ui-navigation-stack__content'))
    const id = useId()
    let confirming = false
    let restorePosition = true
    const snapshot = computed(() => props.read.kind === 'ready' ? props.read.page : props.read.kind === 'loading' || props.read.kind === 'error' ? props.read.previous : null)
    const items = computed(() => snapshot.value?.tasks ?? [])
    const locations = useDriveFolderNames(() => props.read.kind !== 'idle')
    watch(items, (tasks) => {
      failurePopup.value = undefined
      tasks.forEach(task => task.directoryId && locations.resolve(task.directoryId))
      menu.value = undefined
    }, { immediate: true })
    const stale = computed(() => props.read.kind === 'error' && props.read.stale)
    const blocked = computed(() => props.busy || stale.value || (props.mutation.kind === 'error' && props.mutation.uncertain))
    const batch = computed(() => items.value.filter(task => tab.value === 'completed' ? category(task) === 'completed' : tab.value === 'failed' && category(task) === 'failed'))
    const updating = computed(() => props.read.kind === 'loading' || props.mutation.kind === 'pending')
    const paginated = computed(() => {
      const page = snapshot.value
      return page && (page.page > 1 || page.pageCount === null || page.pageCount > 1) ? page : null
    })
    const size = (value: number | null) => value === null ? '大小未知' : value === 0 ? '0 B' : format.fileSize(value)
    const rate = (value: number | null) => value === null ? '速度暂不可用' : `${value === 0 ? '0 B' : format.fileSize(value)}/s`
    const actions = computed<ActionMenuGroup[]>(() => {
      const task = items.value.find(task => task.hash === menu.value?.hash)
      if (!task)
        return []
      return [[{
        id: 'details',
        label: '查看名称和路径',
        onSelect: () => {
          const directory = task.directoryId
          void modal.alert({
            title: '任务名称和路径',
            content: () => [
              h('p', { class: 'app-file-name-wrap select-text', dir: 'auto' }, task.name),
              directory && h('p', { class: 'ui-text-muted app-file-name-wrap mt-2 text-sm select-text', dir: 'auto' }, locations.folders.get(directory)?.path ?? '保存路径暂不可用'),
            ],
            confirmText: '关闭',
          })
        },
      }, {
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
        onSelect: () => remove([task]),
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
      await props.onRetry(page, task.hash)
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

    async function remove(tasks: readonly OfflineTask[], batchRemoval = false) {
      const page = snapshot.value
      if (!page || !tasks.length || blocked.value || confirming)
        return
      const hashes = tasks.map(task => task.hash)
      const incomplete = tasks.some(task => task.move !== 1)
      confirming = true
      try {
        const confirmed = await modal.confirm({
          title: batchRemoval ? '移除本页任务' : '移除离线任务',
          content: () => [
            batchRemoval
              ? h('p', `仅移除第 ${page.page} 页选定的 ${hashes.length} 条${page.category === 'completed' ? '下载成功' : '已失败'}的任务记录。`)
              : (
                  <p>
                    确定移除“
                    <bdi class="app-file-name-wrap">{tasks[0].name}</bdi>
                    ”吗？
                  </p>
                ),
            incomplete && h('p', { class: 'text-warning mt-2 text-sm' }, '部分任务尚未完整转存，移除后将不再显示在任务列表。'),
            h('p', { class: 'ui-text-muted mt-2 text-sm' }, '已保存到网盘的文件会保留。'),
          ],
          confirmText: '确认移除',
          cancelText: '取消',
          confirmColor: 'error',
          confirmOnEnter: false,
        })
        if (confirmed && !blocked.value)
          await props.onRemove(page, hashes)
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
            <div role="alert" class="border-error/20 bg-error/5 rounded-xl border px-3 py-2.5 text-sm sm:rounded-lg">
              <p class="ui-text-error">{props.read.message}</p>
              {snapshot.value && <p class="ui-text-muted mt-1 text-xs">{props.read.stale ? '列表尚未更新，请刷新后核对。' : `仍显示第 ${snapshot.value.page} 页上次加载的结果。`}</p>}
              <Button variant="soft" size="sm" class="mt-2 sm:rounded-lg" disabled={props.busy} onClick={() => props.read.kind === 'error' && props.onPage(props.read.requestedPage)}>重新加载</Button>
            </div>
          )}
          {props.mutation.kind === 'error' && (
            <div role="alert" class="border-error/20 bg-error/5 rounded-xl border px-3 py-2.5 text-sm sm:rounded-lg">
              <p class="ui-text-error">{props.mutation.message}</p>
              {props.mutation.uncertain && props.read.kind !== 'error' && <Button variant="soft" size="sm" class="mt-2 sm:rounded-lg" disabled={props.busy} onClick={props.onRefresh}>刷新任务列表</Button>}
            </div>
          )}
          {props.notice && <p role="status" class={['text-xs sm:text-sm', stale.value ? 'text-warning' : 'text-success']}>{props.notice}</p>}
        </>
      )
    }

    function row(task: OfflineTask, index: number) {
      const directory = task.directoryId
      const folder = directory ? locations.folders.get(directory) : undefined
      const state = category(task)
      const progress = task.displayPercent ?? task.percent
      return (
        <article key={task.hash} class={[listRowBackground, 'mx-[calc(var(--offline-panel-gutter,0px)*-1)] px-[var(--offline-panel-gutter,0px)] py-3 transition-colors']} data-view-type="list" data-stripe={index % 2 === 1 ? 'even' : 'odd'} aria-label={task.name}>
          <div class="flex items-start justify-between gap-2">
            <h3 dir="auto" class="app-file-name-wrap line-clamp-2 min-w-0 flex-1 pt-0.5 text-sm leading-5 font-medium" title={task.name}>{task.name}</h3>
            <div class="-mr-2 flex shrink-0 items-center gap-1 text-xs">
              {state === 'failed' && (
                <Tooltip content="重试">
                  <Button variant="ghost" shape="circle" size="xs" class="ui-text-muted aria-disabled:opacity-50" aria-label="重试" aria-disabled={blocked.value || undefined} onClick={() => retry(task)}>
                    <Icon name={I.RESTART} size="xs" aria-hidden="true" />
                  </Button>
                </Tooltip>
              )}
              {state === 'failed'
                ? (
                    <button
                      type="button"
                      class="ui-text-error bg-error/10 hover:bg-error/15 focus-visible:outline-primary inline-flex min-h-6 cursor-pointer items-center rounded-md px-1.5 font-medium whitespace-nowrap transition-colors"
                      aria-haspopup="dialog"
                      aria-expanded={failurePopup.value?.task.hash === task.hash}
                      onClick={(event) => {
                        if (event.currentTarget instanceof HTMLElement)
                          failurePopup.value = failurePopup.value?.task.hash === task.hash ? undefined : { task, anchor: event.currentTarget }
                      }}
                    >
                      失败
                    </button>
                  )
                : <span class={['whitespace-nowrap', state === 'active' ? 'text-primary font-medium' : 'ui-text-muted']}>{label(task, state)}</span>}
              <Button variant="ghost" shape="circle" size="sm" class="ui-text-muted" aria-label={`更多操作：${task.name}`} aria-haspopup="menu" aria-expanded={menu.value?.hash === task.hash} onClick={event => openMenu(task, event)}>
                <Icon name={I.MORE} size="sm" aria-hidden="true" />
              </Button>
            </div>
          </div>
          <div class="mt-1.5 flex flex-col gap-1.5 text-xs">
            {state === 'active' && task.status === 1 && (
              <div class="flex flex-col gap-1">
                {progress !== null && <progress class="progress progress-primary h-1.5 w-full" aria-label={`${task.name} 下载进度`} value={progress} max={100} />}
                <div class="ui-text-muted flex flex-wrap justify-between gap-x-2 tabular-nums">
                  <span>{progress === null ? '进度暂不可用' : `${progress}%`}</span>
                  <span>{rate(task.rate)}</span>
                </div>
              </div>
            )}
            {state === 'failed' && task.move === 2 && <p class="ui-text-muted">{task.moveCount ? `部分转存（${task.moveCount} 个文件）` : '部分转存'}</p>}
            {state === 'pending-save' && task.move === 2 && !!task.moveCount && <p class="ui-text-muted">{`已转存 ${task.moveCount} 个文件`}</p>}
            <div class="flex min-h-5 items-center gap-x-2">
              {directory && (
                <button type="button" class="ui-text-muted hover:text-primary focus-visible:outline-primary inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded text-left transition-colors" title={folder?.path} aria-label={folder?.path} onClick={() => emit('openDirectory', directory)}>
                  <Icon name={I.OPEN_FOLDER} size="xs" class="shrink-0" aria-hidden="true" />
                  <span dir="auto" class="truncate">{folder?.name ?? '查看保存目录'}</span>
                </button>
              )}
              <span class="ui-text-muted ml-auto shrink-0 whitespace-nowrap tabular-nums">{size(task.size)}</span>
            </div>
          </div>
        </article>
      )
    }

    function pagination() {
      const page = paginated.value
      if (!page)
        return null
      const alongsideBatch = batch.value.length > 0 && page.pageCount !== null
      const buttonClass = ['gap-1 sm:rounded-lg', alongsideBatch && 'max-sm:w-8 max-sm:p-0']
      return (
        <nav class={['flex flex-col gap-2', alongsideBatch ? 'mr-auto' : 'w-full']} aria-label="离线任务分页">
          <div class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-1 sm:gap-2">
            <Button variant="ghost" size="sm" class={buttonClass} aria-label="上一页" disabled={props.busy || page.page <= 1} onClick={() => props.onPage(page.page - 1)}>
              <Icon name={I.LEFT} size="xs" aria-hidden="true" />
              <span class={alongsideBatch && 'max-sm:hidden'}>上一页</span>
            </Button>
            <span class="ui-text-muted text-center text-xs whitespace-nowrap tabular-nums">{page.pageCount === null ? page.page : `${page.page} / ${page.pageCount}`}</span>
            <Button variant="ghost" size="sm" class={buttonClass} aria-label="下一页" disabled={props.busy || page.pageCount === null || page.page >= page.pageCount} onClick={() => props.onPage(page.page + 1)}>
              <span class={alongsideBatch && 'max-sm:hidden'}>下一页</span>
              <Icon name={I.RIGHT} size="xs" aria-hidden="true" />
            </Button>
          </div>
          {page.pageCount === null && <p class="ui-text-muted text-xs">总页数暂不可用，暂不能跳转下一页。</p>}
        </nav>
      )
    }

    return () => (
      <div class="app-offline-tasks relative flex h-full min-h-0 flex-1 flex-col">
        <Progress placement="container" active={updating.value} />
        <p role="status" class="sr-only">{props.mutation.kind === 'pending' ? '正在处理任务…' : props.read.kind === 'loading' ? `正在加载第 ${props.read.requestedPage} 页…` : ''}</p>
        <NavigationStack
          title="离线任务"
          pageKey="offline-tasks"
          closeLabel="收起离线任务"
          fill
          immersive
          class="app-offline-window h-full"
          style="--offline-panel-gutter: 1.25rem"
          onDismiss={() => emit('close')}
        >
          {{
            headerActions: () => props.read.kind !== 'idle' && (
              <>
                <Tooltip content="刷新" placement="bottom">
                  <Button
                    variant="ghost"
                    shape="circle"
                    size="md"
                    class="ui-text-muted aria-disabled:opacity-50"
                    aria-label="刷新"
                    aria-disabled={props.busy || undefined}
                    onClick={() => !props.busy && props.onRefresh()}
                  >
                    <Icon name={I.RESTART} size="sm" class="size-4.5!" aria-hidden="true" />
                  </Button>
                </Tooltip>
                <Tooltip content="新建下载" placement="bottom">
                  <Button
                    color="primary"
                    variant="soft"
                    shape="circle"
                    size="md"
                    class="aria-disabled:opacity-50"
                    aria-label="新建下载"
                    aria-disabled={props.creating || props.mutation.kind === 'pending' || undefined}
                    onClick={() => {
                      if (!props.creating && props.mutation.kind !== 'pending')
                        emit('create')
                    }}
                  >
                    <Icon name={I.ADD_TASK} size="custom" aria-hidden="true" />
                  </Button>
                </Tooltip>
              </>
            ),
            default: () => (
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
                          class={['tab min-w-0 rounded-lg px-2 text-xs whitespace-nowrap transition-colors sm:text-sm', tab.value === option.id ? 'tab-active bg-primary/10 font-medium text-[color-mix(in_oklab,var(--color-primary)_70%,var(--color-base-content))]' : 'ui-text-muted hover:text-base-content']}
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
                      <Empty description="登录后可查看离线任务" size="lg" class="py-8">
                        <Button color="primary" variant="soft" size="sm" class="sm:rounded-lg" onClick={() => emit('login')}>登录</Button>
                      </Empty>
                    )
                  : (
                      <div
                        ref={list}
                        id={`${id}-panel`}
                        role="tabpanel"
                        tabindex={items.value.length ? undefined : 0}
                        aria-labelledby={`${id}-${tab.value}`}
                        class={['flex min-w-0 flex-col', ...scrollbar(), independent.value && 'mx-[calc(var(--offline-panel-gutter,0px)*-1)] min-h-0 flex-1 overflow-y-auto overscroll-contain px-[var(--offline-panel-gutter,0px)]']}
                      >
                        {props.read.kind === 'loading' && !snapshot.value && (
                          <div class="flex flex-col items-center justify-center gap-2 py-12" aria-hidden="true">
                            <span class="loading loading-spinner loading-sm text-primary" />
                            <p class="ui-text-muted text-sm">正在加载离线任务…</p>
                          </div>
                        )}
                        {snapshot.value && (
                          items.value.length
                            ? <div class="flex flex-col">{items.value.map(row)}</div>
                            : <Empty description={snapshot.value.count === 0 ? emptyDescriptions[tab.value] : '本页暂无任务'} size="lg" class="py-8" />
                        )}
                      </div>
                    )}
              </section>
            ),
            actions: paginated.value || batch.value.length
              ? () => (
                  <>
                    {pagination()}
                    {!paginated.value && !!batch.value.length && snapshot.value?.count !== null && (
                      <span class="ui-text-muted mr-auto text-xs tabular-nums">{`共 ${snapshot.value?.count ?? items.value.length} 条记录`}</span>
                    )}
                    {!!batch.value.length && (
                      <Button variant="ghost" color="error" size="sm" class="ui-text-error shrink-0 px-2 sm:rounded-lg" disabled={blocked.value} onClick={() => remove(batch.value, true)}>
                        {tab.value === 'completed' ? '移除本页成功任务' : '移除本页已失败任务'}
                      </Button>
                    )}
                  </>
                )
              : undefined,
          }}
        </NavigationStack>
        <Popup
          open={!!failurePopup.value}
          anchor={failurePopup.value?.anchor}
          placement="top-end"
          aria-label="错误详情"
          onUpdate:open={open => !open && (failurePopup.value = undefined)}
        >
          {failurePopup.value && (
            <div class="max-h-[50vh] max-w-[min(18rem,80vw)] space-y-1 overflow-auto px-3 py-2 text-sm wrap-anywhere">
              {reason.value && <p>{reason.value}</p>}
              {!reason.value && !rejection.value && <p>未提供失败原因</p>}
              {rejection.value && <p>{rejection.value}</p>}
            </div>
          )}
        </Popup>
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
