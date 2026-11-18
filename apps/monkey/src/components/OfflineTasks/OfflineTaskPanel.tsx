import type { ActionMenuGroup } from '@115master/ui'
import type { PropType } from 'vue'
import type { OfflineCategory, OfflineMutation, OfflinePage, OfflineRead, OfflineTask } from './useOfflineTasks'
import { ActionMenu, Button, Empty, NavigationStack, Progress, Tooltip, useModal } from '@115master/ui'
import { format } from '@115master/utils'
import { computed, defineComponent, h, nextTick, ref, useId, watch } from 'vue'
import FileName from '@/components/FileName'
import { useDriveFolderNames } from '@/hooks/useDriveFolderNames'
import { I, Icon } from '@/icons'
import { offlineTaskCategory as category } from './useOfflineTasks'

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

function label(task: OfflineTask) {
  const state = category(task)
  if (state === 'failed')
    return '已失败'
  if (state === 'unknown')
    return '状态待确认'
  if (task.status === 1)
    return '下载中'
  if (task.status === 4)
    return '寻找资源'
  if (task.status === 2)
    return '下载已完成'
  return '状态待确认'
}

function transfer(task: OfflineTask) {
  return task.move === 1 ? '已转存' : task.move === 2 ? '部分转存' : task.move === 0 ? '尚未转存' : '转存状态待确认'
}

const OfflineTaskPanel = defineComponent({
  name: 'OfflineTaskPanel',
  props: {
    category: { type: String as PropType<OfflineCategory>, required: true },
    read: { type: Object as PropType<OfflineRead>, required: true },
    mutation: { type: Object as PropType<OfflineMutation>, required: true },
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
  },
  setup(props, { emit }) {
    const modal = useModal()
    const tab = computed(() => props.category)
    const selected = ref<OfflineTask | null>(null)
    const menu = ref<{ hash: string, x: number, y: number }>()
    const menuTarget = ref<HTMLElement>()
    const scroll = ref<HTMLElement>()
    const heading = ref<HTMLHeadingElement>()
    const listView = ref<HTMLElement>()
    const detailView = ref<HTMLElement>()
    const id = useId()
    let returnTo: { hash: string, scrollTop: number, trigger: 'detail' | 'menu' } | undefined
    let confirming = false
    const snapshot = computed(() => props.read.kind === 'ready' ? props.read.page : props.read.kind === 'loading' || props.read.kind === 'error' ? props.read.previous : null)
    const items = computed(() => snapshot.value?.tasks ?? [])
    const locations = useDriveFolderNames(() => props.read.kind !== 'idle')
    watch(items, (tasks) => {
      tasks.forEach(task => task.directoryId && locations.resolve(task.directoryId))
      menu.value = undefined
    }, { immediate: true })
    const stale = computed(() => props.read.kind === 'error' && props.read.stale)
    const blocked = computed(() => props.busy || stale.value || (props.mutation.kind === 'error' && props.mutation.uncertain))
    const batch = computed(() => items.value.filter(task => tab.value === 'completed' ? category(task) === 'completed' && task.status === 2 && task.move === 1 : tab.value === 'failed' && category(task) === 'failed'))
    const updating = computed(() => props.read.kind === 'loading' || props.mutation.kind === 'pending')
    const paginated = computed(() => {
      const page = snapshot.value
      return page && (page.page > 1 || page.pageCount === null || page.pageCount > 1) ? page : null
    })
    const size = (value: number | null) => value === null ? '大小未知' : value === 0 ? '0 B' : format.fileSize(value)
    const rate = (value: number | null) => value === null ? '速度暂不可用' : `${value === 0 ? '0 B' : format.fileSize(value)}/s`
    const directoryName = (cid: string) => locations.folders.get(cid)?.path ?? '查看保存目录'
    const actions = computed<ActionMenuGroup[]>(() => {
      const task = items.value.find(task => task.hash === menu.value?.hash)
      if (!task)
        return []
      return [[{
        id: 'details',
        label: '查看详情',
        onSelect: () => details(task, 'menu'),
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

    watch([() => snapshot.value?.category, () => snapshot.value?.page], () => {
      if (returnTo)
        returnTo.scrollTop = 0
      const target = scroll.value?.closest<HTMLElement>('.ui-navigation-stack__content')
      if (target)
        target.scrollTop = 0
    })

    function restore() {
      if (!returnTo || selected.value || !scroll.value)
        return
      const { hash, scrollTop, trigger } = returnTo
      returnTo = undefined
      const container = scroll.value.closest<HTMLElement>('.ui-navigation-stack__content')
      if (container)
        container.scrollTop = scrollTop
      const target = scroll.value.querySelector<HTMLElement>(`[data-app-offline-${trigger}="${CSS.escape(hash)}"]`)
        ?? listView.value?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
        ?? heading.value
      target?.focus({ preventScroll: true })
    }
    watch(scroll, restore, { flush: 'post' })
    watch(snapshot, (page) => {
      if (!selected.value || !page || props.read.kind !== 'ready')
        return
      const task = page.tasks.find(task => task.hash === selected.value?.hash)
      if (task)
        selected.value = task
      else
        void back()
    })

    async function details(task: OfflineTask, trigger: 'detail' | 'menu' = 'detail') {
      const target = scroll.value?.closest<HTMLElement>('.ui-navigation-stack__content')
      returnTo = { hash: task.hash, scrollTop: target?.scrollTop ?? 0, trigger }
      if (listView.value)
        listView.value.inert = true
      selected.value = task
      await nextTick()
      if (target)
        target.scrollTop = 0
      heading.value?.focus({ preventScroll: true })
    }

    async function back() {
      if (detailView.value)
        detailView.value.inert = true
      selected.value = null
      await nextTick()
      restore()
    }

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
            h('p', batchRemoval ? `仅移除${page.category === 'completed' ? '已完成' : '已失败'}分类第 ${page.page} 页中已选定的 ${hashes.length} 条${page.category === 'completed' ? '已转存' : '已失败'}任务，其他任务不受影响。` : `确定移除“${tasks[0].name}”吗？`),
            incomplete && h('p', { class: 'text-warning mt-2 text-sm' }, '部分任务尚未完整转存，移除后将不再显示在任务列表。'),
            h('p', { class: 'ui-text-muted mt-2 text-sm' }, '已保存到网盘的文件会保留。'),
          ],
          confirmText: '确认移除',
          cancelText: '取消',
          confirmColor: 'error',
          confirmOnEnter: false,
        })
        if (confirmed && !blocked.value) {
          const removed = await props.onRemove(page, hashes)
          if (removed && selected.value && hashes.includes(selected.value.hash))
            await back()
        }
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
            <div role="alert" class="ui-text-error text-sm">
              <p>{props.read.message}</p>
              {snapshot.value && <p class="ui-text-muted mt-1 text-xs">{props.read.stale ? '列表尚未更新，请刷新后核对。' : `仍显示第 ${snapshot.value.page} 页上次加载的结果。`}</p>}
              <Button variant="soft" size="sm" class="mt-2 sm:rounded-lg" disabled={props.busy} onClick={() => props.read.kind === 'error' && props.onPage(props.read.requestedPage)}>重新加载</Button>
            </div>
          )}
          {props.mutation.kind === 'error' && (
            <div role="alert" class="ui-text-error text-sm">
              <p>{props.mutation.message}</p>
              {props.read.kind !== 'error' && <Button variant="soft" size="sm" class="mt-2 sm:rounded-lg" disabled={props.busy} onClick={props.onRefresh}>刷新并核对</Button>}
            </div>
          )}
          {props.notice && <p role="status" class="ui-text-muted text-xs">{props.notice}</p>}
        </>
      )
    }

    function detail(task: OfflineTask) {
      const directory = task.directoryId
      const fields = [
        ['任务状态', label(task)],
        ['状态说明', task.statusText ?? '未提供'],
        ['转存状态', transfer(task)],
        ['完成进度', (task.displayPercent ?? task.percent) === null ? '暂不可用' : `${task.displayPercent ?? task.percent}%`],
        ['下载速度', rate(task.rate)],
        ['大小', size(task.size)],
        ['保存位置', directory ? directoryName(directory) : '未提供'],
      ]
      const raw: [string, string | number | null][] = [
        ['目录 ID', task.directoryId],
        ['status', task.status],
        ['move', task.move],
        ['display_status', task.displayStatus],
        ['percentDone', task.percent],
        ['display_percent', task.displayPercent],
        ['size', task.size],
        ['add_time', task.addTime],
        ['last_update', task.updateTime],
        ['peers', task.peers],
        ['left_time', task.leftTime],
      ]
      return (
        <section ref={detailView} class="flex flex-col gap-4" aria-label="任务详情">
          <h3 class="text-base font-medium break-all">{task.name}</h3>
          {feedback()}
          <dl class="divide-base-content/10 divide-y text-sm">
            {fields.map(([name, value]) => (
              <div key={name} class="grid grid-cols-[5rem_minmax(0,1fr)] gap-4 py-3">
                <dt class="ui-text-muted">{name}</dt>
                <dd class="min-w-0 break-all">{value}</dd>
              </div>
            ))}
          </dl>
          {directory && <Button variant="soft" size="sm" class="self-start sm:rounded-lg" onClick={() => emit('openDirectory', directory)}>查看保存目录</Button>}
          <details class="ui-text-muted text-xs">
            <summary class="cursor-pointer">技术信息</summary>
            <dl class="mt-3 space-y-3">
              <div>
                <dt>任务哈希</dt>
                <dd class="mt-1 font-mono break-all">{task.hash}</dd>
              </div>
              <div>
                <dt>来源链接</dt>
                <dd class="mt-1 font-mono break-all">{task.sourceUrl ?? '未提供'}</dd>
              </div>
              {raw.map(([name, value]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd class="mt-1 break-all">{value ?? '未提供'}</dd>
                </div>
              ))}
            </dl>
            <p class="mt-3">时间、peers 和 left_time 的单位或含义尚未确认，以上保留原始值。</p>
          </details>
          {category(task) === 'failed' && <Button color="primary" variant="soft" size="sm" class="self-start aria-disabled:opacity-50 sm:rounded-lg" aria-disabled={blocked.value || undefined} onClick={() => retry(task)}>重试</Button>}
          <Button color="error" variant="ghost" size="sm" class="ui-text-error self-start sm:rounded-lg" disabled={blocked.value} onClick={() => remove([task])}>移除任务</Button>
        </section>
      )
    }

    function row(task: OfflineTask, index: number) {
      const directory = task.directoryId
      const state = category(task)
      const progress = task.displayPercent ?? task.percent
      const failure = task.statusText ?? '下载失败'
      return (
        <article key={task.hash} class={['-mx-5 px-5 py-3', index % 2 === 1 && 'bg-base-content/[0.03]']} aria-label={task.name}>
          <div class="flex items-start gap-3">
            <div class="min-w-0 flex-1">
              <div class="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1">
                <button type="button" data-app-offline-detail={task.hash} class="hover:text-primary focus-visible:outline-primary min-w-0 text-left text-sm font-medium" aria-label={task.name} onClick={() => details(task)}><FileName name={task.name} lines={2} /></button>
                {state !== 'failed' && <span class="ui-text-muted text-xs">{label(task)}</span>}
              </div>
              {directory && <button type="button" class="ui-text-muted hover:text-primary focus-visible:outline-primary block max-w-full truncate text-left text-xs" title={directoryName(directory)} onClick={() => emit('openDirectory', directory)}>{directoryName(directory)}</button>}
            </div>
            <span class="ui-text-muted flex min-h-8 shrink-0 items-center text-right text-xs tabular-nums">{size(task.size)}</span>
            <Button variant="ghost" shape="circle" size="sm" class="ui-text-muted shrink-0" data-app-offline-menu={task.hash} aria-label={`更多操作：${task.name}`} aria-haspopup="menu" aria-expanded={menu.value?.hash === task.hash} onClick={event => openMenu(task, event)}>
              <Icon name={I.MORE} size="sm" aria-hidden="true" />
            </Button>
          </div>
          {state === 'active' && task.status === 1 && progress !== null && <progress class="progress progress-primary mt-2 w-full" aria-label={`${task.name} 下载进度`} value={progress} max={100} />}
          {state === 'active' && task.status === 1 && (
            <div class="ui-text-muted mt-1 flex flex-wrap justify-between gap-2 text-xs tabular-nums">
              <span>{progress === null ? '进度暂不可用' : `${progress}%`}</span>
              <span>{rate(task.rate)}</span>
            </div>
          )}
          {state === 'active' && task.status === 4 && <p class="ui-text-muted mt-1 text-xs">正在寻找可用资源</p>}
          {state === 'completed' && <p class={['mt-1 text-xs', task.move === 1 ? 'ui-text-muted' : 'text-warning']}>{transfer(task)}</p>}
          {state === 'failed' && (
            <p class="ui-text-error mt-1 text-xs break-all">
              {!/^(?:下载失败|已失败)/.test(failure) && '下载失败：'}
              {failure}
            </p>
          )}
          {state === 'unknown' && <p class="ui-text-muted mt-1 text-xs">暂时无法识别任务状态。</p>}
          {state === 'failed' && <Button color="primary" variant="soft" size="sm" class="mt-2 aria-disabled:opacity-50 sm:rounded-lg" aria-disabled={blocked.value || undefined} onClick={() => retry(task)}>重试</Button>}
        </article>
      )
    }

    function pagination() {
      const page = paginated.value
      if (!page)
        return null
      const alongsideBatch = batch.value.length > 0 && page.pageCount !== null
      const buttonClass = ['sm:rounded-lg', alongsideBatch && 'max-sm:w-8 max-sm:p-0']
      return (
        <nav class={['flex flex-col gap-3', alongsideBatch ? 'mr-auto' : 'w-full']} aria-label="离线任务分页">
          <div class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-1 sm:gap-2">
            <Button variant="ghost" size="sm" class={buttonClass} aria-label="上一页" disabled={props.busy || page.page <= 1} onClick={() => props.onPage(page.page - 1)}>
              {alongsideBatch && <Icon name={I.LEFT} size="sm" class="sm:hidden" aria-hidden="true" />}
              <span class={alongsideBatch && 'max-sm:hidden'}>上一页</span>
            </Button>
            <span class="ui-text-muted text-center text-xs whitespace-nowrap tabular-nums">{page.pageCount === null ? page.page : `${page.page} / ${page.pageCount}`}</span>
            <Button variant="ghost" size="sm" class={buttonClass} aria-label="下一页" disabled={props.busy || page.pageCount === null || page.page >= page.pageCount} onClick={() => props.onPage(page.page + 1)}>
              {alongsideBatch && <Icon name={I.RIGHT} size="sm" class="sm:hidden" aria-hidden="true" />}
              <span class={alongsideBatch && 'max-sm:hidden'}>下一页</span>
            </Button>
          </div>
          {page.pageCount === null && <p class="ui-text-muted text-xs">总页数暂不可用，暂不能跳转下一页。</p>}
        </nav>
      )
    }

    return () => (
      <div class="app-offline-tasks flex min-h-0 flex-1 flex-col">
        <header class="flex flex-none items-center gap-2 px-5 pb-1 sm:pt-3">
          {selected.value && (
            <Button variant="ghost" shape="circle" size="md" class="-ml-2 min-h-11 min-w-11" aria-label="返回离线任务" onClick={back}>
              <Icon name={I.LEFT} size="sm" aria-hidden="true" />
            </Button>
          )}
          <div class="flex min-w-0 flex-1 items-center gap-1">
            <h2 ref={heading} tabindex={-1} data-app-offline-heading="" class="min-w-0 truncate text-base font-semibold focus:outline-none sm:text-lg">{selected.value ? '任务详情' : '离线任务'}</h2>
            {!selected.value && props.read.kind !== 'idle' && (
              <Tooltip content="刷新" placement="bottom">
                <Button variant="ghost" shape="circle" size="md" class="ui-text-muted min-h-11 min-w-11 shrink-0 aria-disabled:opacity-50" aria-label="刷新" aria-disabled={props.busy || undefined} onClick={() => !props.busy && props.onRefresh()}>
                  <Icon name={I.RESTART} size="sm" aria-hidden="true" />
                </Button>
              </Tooltip>
            )}
          </div>
          <div class="ml-auto flex shrink-0 items-center gap-1">
            {!selected.value && props.read.kind !== 'idle' && (
              <Tooltip content="新建下载" placement="bottom">
                <Button
                  color="primary"
                  variant="soft"
                  shape="circle"
                  size="md"
                  class="min-h-11 min-w-11 aria-disabled:opacity-50"
                  aria-label="新建下载"
                  aria-disabled={props.creating || props.mutation.kind === 'pending' || undefined}
                  onClick={() => {
                    if (!props.creating && props.mutation.kind !== 'pending')
                      emit('create')
                  }}
                >
                  <Icon name={I.ADD_TASK} size="custom" class="size-5.5" aria-hidden="true" />
                </Button>
              </Tooltip>
            )}
            <Button variant="ghost" shape="circle" size="md" class="min-h-11 min-w-11" aria-label="收起离线任务" onClick={() => emit('close')}>
              <Icon name={I.CLOSE} size="md" aria-hidden="true" />
            </Button>
          </div>
        </header>
        <div class="relative">
          <Progress placement="container" active={updating.value} />
          <p role="status" class="sr-only">{props.mutation.kind === 'pending' ? '正在处理任务…' : props.read.kind === 'loading' ? `正在加载第 ${props.read.requestedPage} 页…` : ''}</p>
        </div>
        <NavigationStack title={selected.value ? '任务详情' : '离线任务'} pageKey={selected.value?.hash ?? 'offline-tasks'} depth={selected.value ? 1 : 0} canGoBack={!!selected.value} backLabel="返回离线任务" closeLabel="收起离线任务" showHeader={false} fill class={['min-h-0 flex-1', !selected.value && '[&>div]:scroll-pt-17']} onBack={back} onDismiss={() => emit('close')}>
          {{
            default: () => selected.value
              ? detail(selected.value)
              : (
                  <section ref={listView} class="flex min-h-0 flex-col gap-4" aria-label="离线任务列表" aria-busy={updating.value}>
                    {props.read.kind !== 'idle' && (
                      <div class="ui-z-raised sticky top-0 -mx-5 -mt-5 bg-[var(--ui-surface-bg,var(--color-base-100))] px-5 pt-5">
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
                              class={['tab min-w-0 rounded-lg px-1 text-xs whitespace-nowrap sm:text-sm', tab.value === option.id ? 'tab-active bg-primary/10 font-medium text-[color-mix(in_oklab,var(--color-primary)_70%,var(--color-base-content))]' : 'ui-text-muted hover:text-base-content']}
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
                          <div class="py-8 text-center">
                            <p class="ui-text-muted text-sm">登录后可查看离线任务</p>
                            <Button variant="soft" size="sm" class="mt-3 sm:rounded-lg" onClick={() => emit('login')}>登录</Button>
                          </div>
                        )
                      : (
                          <div ref={scroll} id={`${id}-panel`} role="tabpanel" tabindex={items.value.length ? undefined : 0} aria-labelledby={`${id}-${tab.value}`} class="flex min-w-0 flex-col gap-4">
                            {props.read.kind === 'loading' && !snapshot.value && (
                              <p class="ui-text-muted py-8 text-center text-sm" aria-hidden="true">正在加载离线任务…</p>
                            )}
                            {feedback()}
                            {snapshot.value && (
                              items.value.length
                                ? <div>{items.value.map(row)}</div>
                                : <Empty description={snapshot.value.count === 0 ? emptyDescriptions[tab.value] : '本页暂无任务'} size="lg" class="py-8" />
                            )}
                          </div>
                        )}
                  </section>
                ),
            actions: !selected.value && (paginated.value || batch.value.length)
              ? () => (
                  <>
                    {pagination()}
                    {!!batch.value.length && (
                      <Button variant="ghost" color="error" size="sm" class="ui-text-error px-2 sm:rounded-lg" disabled={blocked.value} onClick={() => remove(batch.value, true)}>
                        {tab.value === 'completed' ? '移除本页已转存任务' : '移除本页已失败任务'}
                      </Button>
                    )}
                  </>
                )
              : undefined,
          }}
        </NavigationStack>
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
