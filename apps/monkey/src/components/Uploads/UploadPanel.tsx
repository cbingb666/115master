import type { PropType } from 'vue'
import type { ClearableTaskStatus, TaskStatus, UploadTask } from '@/uploads/queue'
import { Button, Empty, scrollbar, useModal } from '@115master/ui'
import { format } from '@115master/utils'
import { useResizeObserver } from '@vueuse/core'
import { computed, defineComponent, h, nextTick, ref, useId, watch } from 'vue'
import FileName from '@/components/FileName'
import { I, Icon } from '@/icons'
import { active, finished, summarize } from '@/uploads/presentation'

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

const tabs = [
  { id: 'active', label: '进行中', match: (task: UploadTask) => !finished(task) && task.status !== 'failed' },
  { id: 'completed', label: '已完成', match: (task: UploadTask) => task.status === 'completed' },
  { id: 'failed', label: '已失败', match: (task: UploadTask) => task.status === 'failed' },
  { id: 'cancelled', label: '已取消', match: (task: UploadTask) => task.status === 'cancelled' },
]

const UploadPanel = defineComponent({
  name: 'UploadPanel',
  props: {
    tasks: { type: Array as PropType<readonly UploadTask[]>, required: true },
    busy: { type: Boolean, default: false },
    ready: { type: Boolean, default: true },
    error: { type: String, default: '' },
    destination: { type: String, default: '根目录' },
    customTarget: { type: Boolean, default: false },
    scanning: { type: Object as PropType<{ files: number, folders: number } | null>, default: null },
    notice: { type: String, default: '' },
  },
  emits: {
    pause: (_id?: string, _batch?: string, _ids?: string[]) => true,
    resume: (_id?: string, _batch?: string, _ids?: string[]) => true,
    retry: (_id?: string, _batch?: string, _ids?: string[]) => true,
    cancel: (_id?: string, _batch?: string, _ids?: string[]) => true,
    authorize: (_batch: string, _id: string) => true,
    restart: (_id: string, _acknowledged?: boolean) => true,
    forget: (_id: string) => true,
    open: (_cid: string) => true,
    files: () => true,
    target: () => true,
    follow: () => true,
    clear: (_status: ClearableTaskStatus) => true,
    check: () => true,
  },
  setup(props, { emit }) {
    const modal = useModal()
    const panel = ref<HTMLElement>()
    const controls = ref<HTMLElement>()
    const list = ref<HTMLElement>()
    const independent = ref(false)
    const container = computed(() => panel.value?.parentElement)
    useResizeObserver([container, controls], () => {
      const parent = container.value
      const fixed = controls.value
      if (!parent || !fixed || !panel.value?.closest('.app-upload-window')) {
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
    const size = (bytes: number) => bytes === 0 ? '0 B' : format.fileSize(bytes)
    const destinationParts = computed(() => {
      const parts = props.destination.split('/').map(part => part.trim()).filter(Boolean)
      return { current: parts[parts.length - 1] ?? '根目录', parents: parts.slice(0, -1).join(' / ') }
    })
    const tab = ref('active')
    watch(tab, () => {
      const target = independent.value ? list.value : panel.value?.closest('.ui-navigation-stack__content')
      if (target)
        target.scrollTop = 0
    }, { flush: 'post' })
    const category = computed(() => tabs.find(option => option.id === tab.value)!)
    watch(() => props.tasks.length, (count, previous) => {
      if (count && !previous)
        tab.value = tabs.find(option => props.tasks.some(option.match))?.id ?? 'active'
    }, { immediate: true })
    const expanded = ref<Record<string, boolean>>({})
    const id = useId()
    const cancelling = ref<{ batch: string, ids: string[], other: number } | null>(null)
    const limit = ref(50)
    const decision = ref<{ id: string, mode: 'restart' | 'forget' } | null>(null)
    const batches = computed(() => [...new Set(props.tasks.map(task => task.batch))].map((batchId) => {
      const items = props.tasks.filter(task => task.batch === batchId)
      const names = [...new Set(items.map(task => task.path.split('/')[0]))]
      return {
        id: batchId,
        items,
        createdAt: items[0].createdAt,
        single: items.length === 1 && !items[0].directory,
        sourceNames: names,
        name: names.length === 1 ? names[0] : `${names[0]} 等 ${names.length} 项`,
        target: items[0].target,
        destination: items[0].destination || (items[0].target === '0' ? '根目录' : '原上传目录（点击查看）'),
        summary: summarize(items),
      }
    }))
    const scoped = computed(() => props.tasks.filter(category.value.match))
    const groups = computed(() => batches.value.map((group) => {
      const items = group.items.filter(task => scoped.value.includes(task)).sort((a, b) => Number(active(b)) - Number(active(a)))
      return { ...group, items, visible: items, summary: summarize(items) }
    }).filter(group => group.items.length))
    const clearable = computed(() => scoped.value.length && ['completed', 'failed', 'cancelled'].includes(tab.value) ? tab.value as ClearableTaskStatus : undefined)

    async function clear() {
      const status = clearable.value
      if (!status || props.busy)
        return
      const confirmed = await modal.confirm({
        title: '清空上传任务记录',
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
      cancelling.value = null
      tab.value = tabs[target].id
      limit.value = 50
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
        return task.status === 'cancelled' ? '已结束追踪' : '登记结果待核对'
      return task.instant && task.status === 'completed' ? '已完成 · 秒传' : labels[task.status]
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
      if (task.uncertain)
        return '登记结果尚未确认，可稍后核对，或结束追踪。'
      if (task.remedy === 'restart')
        return '上传会话已失效，请重新上传。'
      if (task.remedy === 'relogin')
        return '登录已失效，请重新登录后重试。'
      if (task.remedy === 'verify')
        return '需要完成网盘验证后重试。'
      return task.directory ? '目录尚未准备好，重试后可继续上传。' : '上传未完成，已保留可恢复的进度，请重试。'
    }

    return () => (
      <section ref={panel} aria-label="上传任务" data-app-upload-panel="" data-app-upload-scroll={independent.value ? 'list' : 'panel'} class={['flex min-h-0 flex-col gap-4', independent.value ? 'flex-1' : 'shrink-0']}>
        <div ref={controls} class="flex shrink-0 flex-col gap-4">
          <div class="border-base-content/20 bg-base-200/30 flex flex-col items-center gap-2.5 rounded-xl border border-dashed px-4 py-5 text-center sm:rounded-lg">
            <Icon name={I.FILE_UPLOAD} size="custom" class="text-primary size-8" aria-hidden="true" />
            <p class="text-sm font-medium">拖入文件或文件夹</p>
            <Button color="primary" variant="solid" size="sm" class="px-4 sm:rounded-lg" disabled={props.busy} onClick={() => emit('files')}>选择文件</Button>
          </div>
          <div role="group" aria-label="上传位置" class="flex flex-col gap-2">
            <h3 class="font-medium">上传到</h3>
            <button type="button" aria-label={`选择上传目录，当前：${destinationParts.value.current}`} class="app-field-choice rounded-field focus-visible:outline-primary flex w-full min-w-0 cursor-pointer items-center gap-3 border-0 p-3 text-left transition-colors ease-[var(--ui-ease-standard)] focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 sm:rounded-lg" disabled={props.busy} onClick={() => emit('target')}>
              <Icon name={I.FILE_FOLDER} size="lg" class="text-primary/80 shrink-0 drop-shadow-md" aria-hidden="true" />
              <span class="flex min-w-0 flex-1 flex-col">
                <FileName class="text-sm font-medium" name={destinationParts.value.current} directory />
                {destinationParts.value.parents && <FileName class="ui-text-muted text-sm" name={destinationParts.value.parents} directory />}
              </span>
              <Icon name={I.RIGHT} size="sm" class="text-base-content/40 shrink-0" aria-hidden="true" />
            </button>
            {props.customTarget && (
              <div class="border-base-content/10 flex items-center justify-between gap-2 border-t pt-2 text-xs">
                <span class="ui-text-muted">已指定位置</span>
                <Button class="sm:rounded-lg" variant="ghost" size="xs" disabled={props.busy} onClick={() => emit('follow')}>跟随当前目录</Button>
              </div>
            )}
          </div>
          {props.scanning && (
            <p role="status" class="text-primary text-sm">
              {`正在读取文件夹，已发现 ${props.scanning.files} 个文件、${props.scanning.folders} 个文件夹…`}
            </p>
          )}
          {props.error && (
            <p role="alert" class="text-error text-sm break-words">
              {props.error}
              {' '}
              {!props.ready && <button type="button" class="underline" onClick={() => emit('check')}>重新检查</button>}
            </p>
          )}
          {props.notice && <p role="status" class="text-success text-sm">{props.notice}</p>}
          <div class="flex min-w-0 flex-col gap-2">
            <h3 class="font-medium">任务列表</h3>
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
                    'tab flex-1 flex-nowrap gap-1 rounded-lg px-2 text-xs whitespace-nowrap sm:gap-2 sm:text-sm',
                    tab.value === option.id
                      ? 'tab-active bg-primary/10 font-medium text-[color-mix(in_oklab,var(--color-primary)_70%,var(--color-base-content))]'
                      : 'ui-text-muted hover:text-base-content',
                  ]}
                  onKeydown={event => navigate(event, index)}
                  onClick={() => {
                    tab.value = option.id
                    limit.value = 50
                    cancelling.value = null
                  }}
                >
                  {option.label}
                  {' '}
                  <span class={['badge badge-sm shrink-0 rounded-lg border-0 font-normal text-inherit tabular-nums', tab.value === option.id ? 'bg-primary/15' : 'bg-base-content/5']}>{props.tasks.filter(option.match).length}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
        <div ref={list} id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${tab.value}`} class={['flex flex-col', ...scrollbar(), independent.value && 'mx-[calc(var(--upload-panel-gutter,0px)*-1)] min-h-0 flex-1 overflow-y-auto overscroll-contain px-[var(--upload-panel-gutter,0px)]']} tabindex={0}>
          <div class="border-base-content/10 mb-2 flex flex-wrap items-center gap-2 border-b pb-3 empty:hidden" role="group" aria-label="批量上传操作">
            {scoped.value.some(active) && <Button class="sm:rounded-lg" variant="soft" size="sm" disabled={props.busy} aria-label="全部暂停" onClick={() => emit('pause', undefined, undefined, scoped.value.map(task => task.id))}>暂停</Button>}
            {scoped.value.some(task => task.status === 'paused') && <Button class="sm:rounded-lg" variant="soft" size="sm" disabled={props.busy} aria-label="继续已暂停" onClick={() => emit('resume', undefined, undefined, scoped.value.map(task => task.id))}>继续</Button>}
            {scoped.value.some(task => task.status === 'failed' && task.remedy !== 'restart') && <Button class="sm:rounded-lg" variant="soft" color="primary" size="sm" disabled={props.busy} aria-label="重试失败任务" onClick={() => emit('retry', undefined, undefined, scoped.value.map(task => task.id))}>重试</Button>}
          </div>
          {!groups.value.length && <Empty description={`暂无${category.value.label}`} size="lg" class="py-8" />}
          {groups.value.map((group, index) => (
            <article key={group.id} class={['mx-[calc(var(--upload-panel-gutter,0px)*-1)] px-[calc(var(--upload-panel-gutter,0px)+0.75rem)] py-3', index % 2 === 1 && 'bg-base-content/[0.03]']} aria-label={`上传批次 ${group.name}`}>
              <div class="flex items-start gap-2">
                <div class="min-w-0 flex-1">
                  <div class="flex min-h-8 items-center gap-2">
                    {group.single
                      ? <FileName class="flex-1 text-sm font-medium" name={group.items[0].name} />
                      : (
                          <button type="button" class="hover:text-primary focus-visible:outline-primary flex min-w-0 flex-1 items-center gap-1 rounded text-left text-sm font-medium" title={group.name} aria-expanded={!!expanded.value[group.id]} aria-controls={`${id}-files-${group.id}`} aria-label={`${expanded.value[group.id] ? '收起' : '展开'} ${group.name}`} onClick={() => expanded.value[group.id] = !expanded.value[group.id]}>
                            {group.sourceNames.length === 1
                              ? <FileName name={group.name} directory />
                              : <span class="truncate">{group.name}</span>}
                            <Icon name={I.RIGHT} size="xs" class={['ui-text-muted shrink-0 transition-transform motion-reduce:transition-none', expanded.value[group.id] && 'rotate-90']} aria-hidden="true" />
                          </button>
                        )}
                    {group.single && (!finished(group.items[0]) || group.items[0].uncertain) && <span class="ui-text-muted shrink-0 text-xs">{label(group.items[0])}</span>}
                  </div>
                  <div class="ui-text-muted flex items-center gap-1.5 text-xs">
                    <button type="button" class="hover:text-primary min-w-0 text-left transition-colors" title={group.destination} onClick={() => emit('open', group.target)}><FileName name={group.destination.split(' / ').join('/')} directory /></button>
                    {group.single && group.items[0].instant && group.items[0].status === 'completed' && !group.items[0].uncertain && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span class="shrink-0">{label(group.items[0])}</span>
                      </>
                    )}
                  </div>
                </div>
                <div class="ui-text-muted shrink-0 text-right text-xs">
                  <div class="flex min-h-8 items-center justify-end tabular-nums">{size(group.single ? group.items[0].size : group.summary.total)}</div>
                  {group.createdAt ? <time class="app-font-time block" datetime={new Date(group.createdAt).toISOString()} title={`创建时间：${format.dateTime(group.createdAt)}`}>{format.recentDateTime(group.createdAt)}</time> : null}
                </div>
              </div>
              {!group.single && !group.items.every(finished) && (
                <p class="ui-text-muted mt-2 text-xs">
                  {`已完成 ${group.summary.completed}/${group.summary.count}`}
                  {group.summary.issues ? ` · 待处理 ${group.summary.issues}` : ''}
                </p>
              )}
              {!group.single && group.items.some(active) && <progress class="progress progress-primary mt-2 w-full" aria-label={`${group.name} 上传进度`} value={group.summary.percent} max={100} />}
              {group.items.some(task => task.status === 'needs-permission') && (
                <div role="group" aria-label="恢复上传授权" class="border-primary/20 bg-primary/5 mt-3 rounded-xl border p-3 sm:rounded-lg">
                  <p class="text-sm font-medium">
                    {`需要授权读取 ${permissions(group.items).length} 个本地来源`}
                  </p>
                  <p class="ui-text-muted mt-1 text-xs">点击来源旁的“继续”，授权后恢复对应任务。</p>
                  <div class="mt-3 flex flex-col gap-2">
                    {permissions(group.items).map(source => (
                      <div key={source.id} class="flex items-center justify-between gap-3">
                        <span class="min-w-0 text-sm break-all">
                          来源：
                          {source.name}
                        </span>
                        <Button color="primary" variant="solid" size="sm" class="shrink-0 sm:rounded-lg" disabled={props.busy} aria-label={`继续上传 ${source.name}`} onClick={() => emit('authorize', group.id, source.id)}>继续</Button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {(!group.single || group.items.some(task => task.status === 'needs-permission')) && (
                <div class="border-base-content/10 mt-3 flex flex-wrap gap-2 border-t pt-3 empty:hidden" role="group" aria-label="本分类操作">
                  {!group.single && group.items.some(active) && <Button class="sm:rounded-lg" variant="soft" size="sm" disabled={props.busy} aria-label="暂停本分类任务" onClick={() => emit('pause', undefined, group.id, group.items.map(task => task.id))}>暂停</Button>}
                  {!group.single && group.items.some(task => task.status === 'paused') && <Button class="sm:rounded-lg" variant="soft" size="sm" disabled={props.busy} aria-label="继续本分类已暂停" onClick={() => emit('resume', undefined, group.id, group.items.map(task => task.id))}>继续</Button>}
                  {!group.single && group.items.some(task => task.status === 'failed' && task.remedy !== 'restart') && <Button class="sm:rounded-lg" variant="soft" color="primary" size="sm" disabled={props.busy} aria-label="重试本分类失败项" onClick={() => emit('retry', undefined, group.id, group.items.map(task => task.id))}>重试</Button>}
                  {!group.single && group.items.some(task => !finished(task) && !task.uncertain) && <Button class="sm:rounded-lg" variant="ghost" color="error" size="sm" disabled={props.busy} aria-label={`取消 ${group.name} 当前分类的任务`} onClick={() => ask(group.id)}>取消</Button>}
                </div>
              )}
              {cancelling.value?.batch === group.id && (
                <div id={`${id}-cancel`} tabindex={-1} role="group" aria-label="取消确认" class="bg-base-200 mt-3 rounded-lg p-3 text-sm">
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
              {!group.single && group.items.some(task => task.status === 'needs-file') && (
                <p class="text-warning mt-2 text-sm">
                  {`本批有 ${group.items.filter(task => task.status === 'needs-file').length} 项本地来源不可用，无法继续。可展开查看原因或取消任务。`}
                </p>
              )}
              {(group.single || expanded.value[group.id]) && (
                <ul id={`${id}-files-${group.id}`} class={['divide-base-content/10 divide-y', !group.single && 'mt-3']} aria-label="上传文件列表">
                  {group.visible.slice(0, limit.value).map(task => (
                    <li key={task.id} class={['empty:hidden', group.single ? 'pt-1' : 'py-3']}>
                      {!group.single && (
                        <div class="flex justify-between gap-2">
                          <span class="min-w-0 text-sm break-all">{task.name}</span>
                          <span class="ui-text-muted shrink-0 text-xs">{label(task)}</span>
                        </div>
                      )}
                      {task.path !== task.name && (
                        <p class="ui-text-muted mt-1 text-xs break-all">
                          原路径：
                          {task.path}
                        </p>
                      )}
                      {['hashing', 'uploading', 'paused'].includes(task.status) && !task.directory && <progress class="progress progress-primary mt-2 w-full" aria-label={`${labels[task.status]} ${task.name}`} value={task.status === 'hashing' ? task.preparedBytes ?? 0 : task.completed} max={Math.max(1, task.size)} />}
                      {!task.directory && task.status !== 'hashing' && !(group.single && finished(task)) && <p class="ui-text-muted mt-1 text-xs tabular-nums">{task.status === 'completed' ? size(task.size) : `${size(task.completed)} / ${size(task.size)}`}</p>}
                      {task.status === 'needs-file' && <p class="text-warning mt-2 text-xs">{task.error || '未保存可恢复的本地来源，无法继续此任务。'}</p>}
                      {task.status === 'queued' && task.error && <p class="ui-text-muted mt-2 text-xs">{task.error}</p>}
                      {task.status === 'failed' && <p class="text-error mt-2 text-xs">{remedy(task)}</p>}
                      {task.error && task.status === 'failed' && (
                        <details class="ui-text-muted mt-1 text-xs">
                          <summary>错误详情</summary>
                          <p class="mt-1 break-words">{task.error}</p>
                        </details>
                      )}
                      {!finished(task) && (
                        <div class="mt-2 flex flex-wrap gap-2">
                          {active(task) && <Button class="sm:rounded-lg" variant="soft" size="sm" disabled={props.busy} aria-label={`暂停 ${task.name}`} onClick={() => emit('pause', task.id)}>暂停</Button>}
                          {task.status === 'paused' && <Button class="sm:rounded-lg" variant="soft" size="sm" disabled={props.busy} aria-label={`继续 ${task.name}`} onClick={() => emit('resume', task.id)}>继续</Button>}
                          {task.status === 'failed' && (task.remedy === 'restart' || task.uncertain) && task.restartable && <Button class="sm:rounded-lg" variant="soft" color="primary" size="sm" disabled={props.busy} onClick={() => task.uncertain ? decide(task.id, 'restart') : emit('restart', task.id)}>重新上传</Button>}
                          {task.status === 'failed' && task.remedy !== 'restart' && <Button class="sm:rounded-lg" variant="soft" color="primary" size="sm" disabled={props.busy} onClick={() => emit('retry', task.id)}>{task.remedy === 'relogin' ? '重新登录' : task.remedy === 'verify' ? '去验证' : task.uncertain ? '核对结果' : '重试'}</Button>}
                          {!task.uncertain && <Button class="sm:rounded-lg" variant="ghost" color="error" size="sm" disabled={props.busy} aria-label={`取消 ${task.name}`} onClick={() => task.directory ? ask(group.id, task.id) : emit('cancel', task.id)}>取消</Button>}
                        </div>
                      )}
                      {task.uncertain && !active(task) && !finished(task) && <Button class="sm:rounded-lg" variant="ghost" size="sm" disabled={props.busy} onClick={() => decide(task.id, 'forget')}>结束追踪</Button>}
                      {decision.value?.id === task.id && (
                        <div id={`${id}-decision`} tabindex={-1} role="group" aria-label="登记结果确认" class="bg-base-200 mt-3 rounded-lg p-3 text-sm">
                          <p>网盘中可能已有文件。重新上传可能产生重复文件；结束追踪不会删除网盘文件。</p>
                          <div class="mt-2 flex gap-2">
                            <Button class="sm:rounded-lg" variant="solid" color={decision.value.mode === 'restart' ? 'primary' : 'error'} size="sm" disabled={props.busy} onClick={() => decided(task.id)}>{decision.value.mode === 'restart' ? '确认重新上传' : '确认结束追踪'}</Button>
                            <Button class="sm:rounded-lg" variant="soft" size="sm" onClick={() => decision.value = null}>返回</Button>
                          </div>
                        </div>
                      )}
                    </li>
                  ))}
                  {group.visible.length > limit.value && <li class="py-2"><Button class="sm:rounded-lg" variant="ghost" size="sm" onClick={() => limit.value += 50}>显示更多文件</Button></li>}
                </ul>
              )}
            </article>
          ))}
          {clearable.value && (
            <footer class="border-base-content/10 mt-3 flex items-center justify-between gap-3 border-t pt-2">
              <span class="ui-text-muted text-xs">
                {`共 ${scoped.value.length} 条记录`}
              </span>
              <Button variant="ghost" size="sm" class="shrink-0 sm:rounded-lg" disabled={props.busy} onClick={clear}>清空记录</Button>
            </footer>
          )}
        </div>
      </section>
    )
  },
})

export default UploadPanel
