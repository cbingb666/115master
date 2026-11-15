import type { PropType } from 'vue'
import type { OfflineCategory, OfflineMutation, OfflinePage, OfflineRead, OfflineTask } from './useOfflineTasks'
import { Button, Empty, NavigationStack, Progress, scrollbar, useModal } from '@115master/ui'
import { format } from '@115master/utils'
import { computed, defineComponent, h, nextTick, ref, useId, watch } from 'vue'
import FileName from '@/components/FileName'
import { I, Icon } from '@/icons'

const categories = [
  { id: 'active', label: '进行中' },
  { id: 'completed', label: '已完成' },
  { id: 'failed', label: '已失败' },
  { id: 'all', label: '全部' },
] as const satisfies readonly { id: OfflineCategory, label: string }[]

function category(task: OfflineTask): 'active' | 'completed' | 'failed' | 'unknown' {
  if (task.displayStatus === 'failed' || task.displayStatus === 'forbidden')
    return 'failed'
  if (task.displayStatus && (task.displayStatus !== 'finished' || task.status !== 2))
    return 'unknown'
  if (task.status === 1 || task.status === 4)
    return 'active'
  if (task.status === -1)
    return 'failed'
  if (task.status === 2 && (task.move === 0 || task.move === 1 || task.move === 2))
    return 'completed'
  return 'unknown'
}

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
    notice: { type: String, default: '' },
    onRefresh: { type: Function as PropType<() => Promise<void>>, required: true },
    onPage: { type: Function as PropType<(page: number) => Promise<void>>, required: true },
    onCategory: { type: Function as PropType<(category: OfflineCategory) => Promise<void>>, required: true },
    onRemove: { type: Function as PropType<(snapshot: OfflinePage, hashes: readonly string[]) => Promise<boolean>>, required: true },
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
    const scroll = ref<HTMLElement>()
    const id = useId()
    let position = 0
    let focusHash = ''
    let restoring = false
    let confirming = false
    const snapshot = computed(() => props.read.kind === 'ready' ? props.read.page : props.read.kind === 'loading' || props.read.kind === 'error' ? props.read.previous : null)
    const items = computed(() => snapshot.value?.tasks ?? [])
    const stale = computed(() => props.read.kind === 'error' && props.read.stale)
    const blocked = computed(() => props.busy || stale.value || (props.mutation.kind === 'error' && props.mutation.uncertain))
    const batch = computed(() => items.value.filter(task => tab.value === 'completed' ? category(task) === 'completed' && task.status === 2 && task.move === 1 : tab.value === 'failed' && category(task) === 'failed'))
    const size = (value: number | null) => value === null ? '大小未知' : value === 0 ? '0 B' : format.fileSize(value)
    const rate = (value: number | null) => value === null ? '速度暂不可用' : `${value === 0 ? '0 B' : format.fileSize(value)}/s`

    watch([() => snapshot.value?.category, () => snapshot.value?.page], () => {
      position = 0
      const target = scroll.value?.closest<HTMLElement>('.ui-navigation-stack__content')
      if (target)
        target.scrollTop = 0
    })

    function restore() {
      if (!restoring || !scroll.value)
        return
      const container = scroll.value.closest<HTMLElement>('.ui-navigation-stack__content')
      if (container)
        container.scrollTop = position
      const target = [...scroll.value.querySelectorAll<HTMLButtonElement>('[data-app-offline-detail]')].find(button => button.dataset.appOfflineDetail === focusHash)
      target?.focus({ preventScroll: true })
      restoring = false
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

    async function details(task: OfflineTask) {
      const target = scroll.value?.closest<HTMLElement>('.ui-navigation-stack__content')
      position = target?.scrollTop ?? 0
      focusHash = task.hash
      selected.value = task
      await nextTick()
      if (target)
        target.scrollTop = 0
    }

    async function back() {
      selected.value = null
      restoring = true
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
          title: batchRemoval ? '移除本页任务' : '移除离线下载任务',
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
      position = 0
      ;(event.currentTarget as HTMLElement).parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[target]?.focus()
    }

    function feedback() {
      return (
        <>
          {props.read.kind === 'error' && (
            <div role="alert" class="text-error text-sm">
              <p>{props.read.message}</p>
              {snapshot.value && <p class="ui-text-muted mt-1 text-xs">{props.read.stale ? '列表尚未更新，请刷新后核对。' : `仍显示第 ${snapshot.value.page} 页上次加载的结果。`}</p>}
              <Button variant="soft" size="sm" class="mt-2 sm:rounded-lg" disabled={props.busy} onClick={() => props.read.kind === 'error' && props.onPage(props.read.requestedPage)}>重新加载</Button>
            </div>
          )}
          {props.mutation.kind === 'error' && (
            <div role="alert" class="text-error text-sm">
              <p>{props.mutation.message}</p>
              <Button variant="soft" size="sm" class="mt-2 sm:rounded-lg" disabled={props.busy} onClick={props.onRefresh}>刷新并核对</Button>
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
        ['目录 ID', task.directoryId ?? '未提供'],
      ]
      const raw: [string, string | number | null][] = [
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
        <section class="flex flex-col gap-4" aria-label="任务详情">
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
          <Button color="error" variant="ghost" size="sm" class="self-start sm:rounded-lg" disabled={blocked.value} onClick={() => remove([task])}>移除任务</Button>
        </section>
      )
    }

    function row(task: OfflineTask, index: number) {
      const directory = task.directoryId
      const state = category(task)
      const progress = task.displayPercent ?? task.percent
      return (
        <article key={task.hash} class={['mx-[-1.25rem] px-8 py-3', index % 2 === 1 && 'bg-base-content/[0.03]']} aria-label={task.name}>
          <div class="flex items-start gap-3">
            <div class="min-w-0 flex-1">
              <div class="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1">
                <button type="button" data-app-offline-detail={task.hash} class="hover:text-primary focus-visible:outline-primary min-w-0 text-left text-sm font-medium" aria-label={task.name} onClick={() => details(task)}><FileName name={task.name} lines={2} /></button>
                <span class="ui-text-muted text-xs">{label(task)}</span>
              </div>
              {directory && <button type="button" class="ui-text-muted hover:text-primary text-left text-xs break-all" onClick={() => emit('openDirectory', directory)}>{`目录 ID ${directory}`}</button>}
            </div>
            <span class="ui-text-muted flex min-h-8 shrink-0 items-center text-right text-xs tabular-nums">{size(task.size)}</span>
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
          {state === 'failed' && <p class="text-error mt-1 text-xs break-all">{task.statusText ?? '未提供失败原因。'}</p>}
          {state === 'unknown' && <p class="ui-text-muted mt-1 text-xs">状态含义待确认，可在详情中查看原始值。</p>}
          {state !== 'completed' && (
            <div class="mt-2 flex flex-wrap gap-2">
              <Button variant="soft" size="sm" class="sm:rounded-lg" onClick={() => details(task)}>查看详情</Button>
              <Button variant="ghost" color="error" size="sm" class="sm:rounded-lg" disabled={blocked.value} onClick={() => remove([task])}>移除</Button>
            </div>
          )}
        </article>
      )
    }

    return () => (
      <div class="app-offline-tasks flex min-h-0 flex-1 flex-col">
        <header class="flex flex-none items-center gap-2 px-5 pt-3 pb-1">
          {selected.value && (
            <Button variant="ghost" shape="circle" size="md" class="-ml-2" aria-label="返回离线下载任务" onClick={back}>
              <Icon name={I.LEFT} size="sm" aria-hidden="true" />
            </Button>
          )}
          <h2 class="min-w-0 flex-1 truncate text-base font-semibold sm:text-lg">{selected.value ? '任务详情' : '离线下载任务'}</h2>
          <div class="ml-auto flex shrink-0 items-center gap-1">
            {!selected.value && (
              <>
                <Button color="primary" variant="solid" size="sm" class="gap-1.5 px-2 sm:rounded-lg" aria-label="新建下载" disabled={props.busy} onClick={() => emit('create')}>
                  <Icon name={I.ADD_LINK} size="sm" aria-hidden="true" />
                  <span>
                    新建
                    <span class="hidden sm:inline">下载</span>
                  </span>
                </Button>
                <Button variant="ghost" size="sm" class="ui-text-muted gap-1.5 px-2 sm:rounded-lg" aria-label="刷新" disabled={props.busy} onClick={props.onRefresh}>
                  <Icon name={I.RESTART} size="sm" aria-hidden="true" />
                  <span class="hidden sm:inline">刷新</span>
                </Button>
              </>
            )}
            <Button variant="ghost" shape="circle" size="md" aria-label="收起离线下载任务" onClick={() => emit('close')}>
              <Icon name={I.CLOSE} size="md" aria-hidden="true" />
            </Button>
          </div>
        </header>
        <NavigationStack title={selected.value ? '任务详情' : '离线下载任务'} pageKey={selected.value?.hash ?? 'offline-tasks'} depth={selected.value ? 1 : 0} canGoBack={!!selected.value} backLabel="返回离线下载任务" closeLabel="收起离线下载任务" showHeader={false} fill class="min-h-0 flex-1" onBack={back} onDismiss={() => emit('close')}>
          {selected.value
            ? detail(selected.value)
            : (
                <section class="flex min-h-0 flex-col gap-4" aria-label="离线下载任务列表" aria-busy={props.busy}>
                  <div class="tabs tabs-box bg-base-content/[0.03] grid min-w-0 grid-cols-2 rounded-xl sm:grid-cols-4" role="tablist" aria-label="任务状态">
                    {categories.map((option, index) => (
                      <button
                        key={option.id}
                        id={`${id}-${option.id}`}
                        type="button"
                        role="tab"
                        aria-selected={tab.value === option.id}
                        aria-controls={`${id}-panel`}
                        disabled={props.mutation.kind === 'pending'}
                        class={['tab min-w-0 gap-1 rounded-lg px-1 text-xs sm:text-sm', tab.value === option.id ? 'tab-active bg-primary/10 text-primary font-medium' : 'ui-text-muted hover:text-base-content']}
                        onKeydown={event => navigate(event, index)}
                        onClick={() => {
                          void props.onCategory(option.id)
                          position = 0
                          const target = scroll.value?.closest<HTMLElement>('.ui-navigation-stack__content')
                          if (target)
                            target.scrollTop = 0
                        }}
                      >
                        {option.label}
                        {tab.value === option.id && <span class="badge badge-sm bg-primary/15 rounded-lg border-0 font-normal text-inherit tabular-nums">{snapshot.value?.count ?? '—'}</span>}
                      </button>
                    ))}
                  </div>
                  {props.read.kind === 'idle' && (
                    <div class="py-8 text-center">
                      <p class="ui-text-muted text-sm">登录后可查看离线下载任务</p>
                      <Button variant="soft" size="sm" class="mt-3 sm:rounded-lg" onClick={() => emit('login')}>登录</Button>
                    </div>
                  )}
                  {props.read.kind === 'loading' && (
                    <div class="relative min-h-8" role="status">
                      <Progress placement="container" />
                      <p class="ui-text-muted pt-3 text-xs">{`正在加载第 ${props.read.requestedPage} 页…`}</p>
                    </div>
                  )}
                  {feedback()}
                  <div ref={scroll} id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${tab.value}`} class={['min-w-0', ...scrollbar()]}>
                    {snapshot.value && (items.value.length ? items.value.map(row) : <Empty description={snapshot.value.count === 0 ? tab.value === 'all' ? '暂无离线下载任务' : `暂无${categories.find(option => option.id === tab.value)?.label}任务` : '本页暂无任务'} size="lg" class="py-8" />)}
                  </div>
                  {snapshot.value && (
                    <footer class="border-base-content/10 flex flex-col gap-3 border-t pt-2">
                      <div class="ui-text-muted flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span>{`本页 ${snapshot.value.tasks.length} 条`}</span>
                        <span>{snapshot.value.count === null ? '分类总数暂不可用' : `${categories.find(option => option.id === tab.value)?.label}共 ${snapshot.value.count} 条`}</span>
                      </div>
                      <div class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2">
                        <Button variant="ghost" size="sm" class="sm:rounded-lg" disabled={props.busy || snapshot.value.page <= 1} onClick={() => snapshot.value && props.onPage(snapshot.value.page - 1)}>上一页</Button>
                        <span class="ui-text-muted text-center text-xs tabular-nums">{snapshot.value.pageCount === null ? `第 ${snapshot.value.page} 页` : `第 ${snapshot.value.page} / ${snapshot.value.pageCount} 页`}</span>
                        <Button variant="ghost" size="sm" class="sm:rounded-lg" disabled={props.busy || snapshot.value.pageCount === null || snapshot.value.page >= snapshot.value.pageCount} onClick={() => snapshot.value && props.onPage(snapshot.value.page + 1)}>下一页</Button>
                      </div>
                      {snapshot.value.pageCount === null && <p class="ui-text-muted text-xs">总页数暂不可用，暂不能跳转下一页。</p>}
                      {(tab.value === 'completed' || tab.value === 'failed') && <Button variant="ghost" color="error" size="sm" class="self-end sm:rounded-lg" disabled={blocked.value || !batch.value.length} onClick={() => remove(batch.value, true)}>{tab.value === 'completed' ? '移除本页已转存任务' : '移除本页已失败任务'}</Button>}
                    </footer>
                  )}
                </section>
              )}
        </NavigationStack>
      </div>
    )
  },
})

export default OfflineTaskPanel
