import type { ActionMenuGroup } from '@115master/ui'
import type { RecycleOperation, SecurityKeyState } from './useRecycle'
import { ActionMenu, Button, Empty, FloatingDock, Header, HeaderEnd, HeaderStart, Pagination, Pill, Progress, StatusFeedback, useCollectionSelection } from '@115master/ui'
import { useIntersectionObserver, useTitle } from '@vueuse/core'
import { computed, defineComponent, ref } from 'vue'
import { ActionBar, FileViewType, Layout, Main, Sider, SiderContent } from '@/components'
import { PAGINATION_DEFAULT_PAGE_SIZE_OPTIONS, PAGINATION_LABELS } from '@/constants'
import { I, Icon } from '@/icons'
import { actionIcon } from '@/utils/action'
import { errorFeedback } from '@/utils/errorFeedback'
import RecycleDialog from './RecycleDialog.vue'
import RecycleItem from './RecycleItem.vue'
import { useRecycle } from './useRecycle'

export default defineComponent({
  name: 'RecyclePage',
  setup() {
    useTitle('回收站 · 115Master')
    const recycle = useRecycle()
    const list = ref<HTMLElement>()
    const sentinel = ref<HTMLElement>()
    const dialog = ref<{ operation: RecycleOperation, ids: string[] }>({ operation: 'restore', ids: [] })
    const opened = ref(false)
    const security = ref<SecurityKeyState>('checking')
    const locked = computed(() => recycle.busy.value || recycle.uncertain.value || recycle.loading.value || !!recycle.error.value)
    useIntersectionObserver(sentinel, ([entry]) => {
      if (entry?.isIntersecting && !recycle.moreError.value)
        void recycle.loadMore()
    }, { rootMargin: '320px' })
    const selection = useCollectionSelection({
      items: () => recycle.eligible.value,
      key: item => item.id,
      selection: {
        has: item => recycle.selected.value.has(item.id),
        set: recycle.toggle,
        clear: recycle.clear,
        size: () => recycle.selected.value.size,
      },
      container: () => opened.value || locked.value ? undefined : list.value,
      onActivate: item => recycle.toggle(item, true),
    })

    async function checkSecurity() {
      const current = dialog.value
      security.value = 'checking'
      const result = await recycle.checkSecurity()
      if (opened.value && dialog.value === current) {
        security.value = result.state
        recycle.failure.value = result.error ?? ''
      }
    }

    async function open(operation: RecycleOperation) {
      if (locked.value)
        return
      const ids = operation === 'clear' ? [] : [...recycle.selected.value]
      recycle.failure.value = ''
      if (operation !== 'clear' && ids.length === 0)
        return
      if (operation === 'clear' && (recycle.restoring.value || recycle.total.value === 0))
        return
      if (operation === 'restore' && ids.length === 1) {
        await recycle.submit(operation, ids)
        return
      }
      dialog.value = { operation, ids }
      opened.value = true
      if (operation !== 'restore')
        await checkSecurity()
    }

    function syncDialog() {
      if (recycle.uncertain.value || recycle.loading.value || dialog.value.operation === 'clear')
        return
      const eligible = new Set(recycle.eligible.value.map(item => item.id))
      dialog.value.ids = dialog.value.ids.filter(id => eligible.has(id))
      if (!dialog.value.ids.length)
        opened.value = false
    }

    async function confirm(password: string) {
      if (!opened.value || locked.value)
        return
      const result = await recycle.submit(dialog.value.operation, dialog.value.ids, password)
      if (result !== 'failed')
        opened.value = false
      syncDialog()
    }

    async function retry() {
      if (await recycle.refresh()) {
        recycle.failure.value = ''
        syncDialog()
      }
    }

    const actions = computed<ActionMenuGroup[]>(() => [[{
      id: 'restore',
      label: '还原',
      leading: actionIcon(I.RESTART),
      disabled: locked.value || recycle.selected.value.size === 0,
      onSelect: () => open('restore'),
    }, {
      id: 'delete',
      label: '彻底删除',
      leading: actionIcon(I.DELETE),
      tone: 'destructive',
      disabled: locked.value || recycle.selected.value.size === 0,
      onSelect: () => open('delete'),
    }]])

    return () => (
      <Layout>
        <Sider><SiderContent /></Sider>
        <Main class="relative flex min-h-screen flex-col">
          <Header>
            <HeaderStart>
              <h1>
                <Pill variant="glass-floating">
                  <Icon name={I.DELETE} />
                  回收站
                </Pill>
              </h1>
            </HeaderStart>
            <HeaderEnd>
              <FileViewType value={recycle.view.value} onUpdateValue={value => recycle.view.value = value} />
              <Button variant="glass-floating" onClick={recycle.reload}>刷新</Button>
              <Button variant="glass-floating" color="error" aria-label="清空回收站" disabled={locked.value || recycle.restoring.value || recycle.total.value === 0} onClick={() => open('clear')}>
                <span class="hidden sm:inline">清空回收站</span>
                <span class="sm:hidden">清空</span>
              </Button>
            </HeaderEnd>
          </Header>
          <div class="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
            <label class="flex items-center gap-2">
              加载方式
              <select class="select select-sm appearance-none" aria-label="加载方式" value={recycle.mode.value} onChange={event => recycle.changeMode((event.target as HTMLSelectElement).value as 'pagination' | 'infinite')}>
                <option value="pagination">分页</option>
                <option value="infinite">无限滚动</option>
              </select>
            </label>
            <label class="flex items-center gap-2">
              删除时间
              <select class="select select-sm appearance-none" aria-label="删除时间排序" value={recycle.asc.value} onChange={event => recycle.changeSort(Number((event.target as HTMLSelectElement).value) as 0 | 1)}>
                <option value="0">从新到旧</option>
                <option value="1">从旧到新</option>
              </select>
            </label>
            <label class="flex items-center gap-2">
              每页数量
              <select class="select select-sm w-20 appearance-none" aria-label="每页数量" value={recycle.size.value} onChange={event => recycle.changeSize(Number((event.target as HTMLSelectElement).value))}>
                {PAGINATION_DEFAULT_PAGE_SIZE_OPTIONS.map(size => <option key={size} value={size}>{size}</option>)}
              </select>
            </label>
            <span class="text-base-content/60">{`共 ${recycle.total.value} 项`}</span>
            <Button size="sm" variant="ghost" disabled={recycle.eligible.value.length === 0} onClick={selection.selectAll}>全选</Button>
            <Button size="sm" variant="ghost" disabled={!recycle.selected.value.size} onClick={selection.clear}>取消选择</Button>
            <span role="status">{`已选 ${recycle.selected.value.size} 项`}</span>
          </div>
          {recycle.restoring.value && <p role="status" class="text-info px-4 py-2 text-sm">{recycle.expired.value ? '仍有文件夹正在还原，可手动刷新' : '有文件夹正在还原，请稍后再试'}</p>}
          {recycle.busy.value && !opened.value && <p role="status" class="px-4 py-2 text-sm">处理中</p>}
          {recycle.notice.value && <p role="status" class="text-success px-4 py-2 text-sm">{recycle.notice.value}</p>}
          {recycle.failure.value && !opened.value && <p role="alert" class="text-error px-4 py-2 text-sm">{recycle.failure.value}</p>}
          {recycle.uncertain.value && !opened.value && <div class="px-4"><Button disabled={recycle.loading.value} onClick={recycle.reload}>刷新重试</Button></div>}
          <Progress active={recycle.loading.value} />
          {!recycle.loading.value && !recycle.error.value && recycle.total.value === 0 && <Empty class="py-16" description="回收站为空" />}
          {recycle.error.value
            ? <StatusFeedback status="error" {...errorFeedback(recycle.error.value)} retryLabel="重试" onRetry={recycle.refresh} />
            : (
                <ul ref={list} aria-label="回收站列表" data-app-view-type={recycle.view.value} class={['grid gap-2 p-4', recycle.view.value === 'card' ? 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-4' : 'grid-cols-1']}>
                  {recycle.items.value.map(item => (
                    <RecycleItem key={item.id} item={item} view={recycle.view.value} selected={recycle.selected.value.has(item.id)} {...(item.status === '0' ? selection.itemProps(item) : { onContextmenu: (event: MouseEvent) => event.preventDefault() })} onToggle={(checked: boolean) => recycle.toggle(item, checked)} />
                  ))}
                </ul>
              )}
          {recycle.mode.value === 'pagination'
            ? (
                <div class="px-4 pb-8">
                  <Pagination currentPage={recycle.page.value} currentPageSize={recycle.size.value} total={recycle.total.value} labels={PAGINATION_LABELS} showSizeChanger={false} onPageSizeChange={recycle.changeSize} onCurrentPageChange={page => recycle.page.value = page} />
                </div>
              )
            : (
                <div ref={sentinel} class="flex justify-center p-6" aria-live="polite">
                  {recycle.moreError.value && <span role="alert">加载更多失败，</span>}
                  {recycle.hasMore.value
                    ? <Button variant="ghost" disabled={recycle.loading.value || recycle.loadingMore.value} onClick={recycle.loadMore}>{recycle.moreError.value ? '重试加载' : '加载更多'}</Button>
                    : (
                        <span class="text-base-content/60 text-sm">
                          已加载全部
                          {recycle.total.value}
                          {' '}
                          项
                        </span>
                      )}
                </div>
              )}
          <ActionMenu
            aria-label="回收站操作"
            groups={actions.value}
            open={selection.menu.value !== null}
            position={selection.menu.value ?? { x: 0, y: 0 }}
            onUpdate:open={(open) => {
              if (!open)
                selection.closeMenu()
            }}
          />
          <div class="ui-z-elevated pointer-events-none fixed right-0 bottom-16 left-(--sider-width) flex items-center justify-center">
            <FloatingDock contentKey={recycle.selected.value.size ? 'actions' : null}>
              <ActionBar groups={actions.value} />
            </FloatingDock>
          </div>
          <RecycleDialog
            open={opened.value}
            count={dialog.value.ids.length}
            operation={dialog.value.operation}
            security={security.value}
            busy={recycle.busy.value}
            disabled={locked.value}
            retryable={opened.value && recycle.uncertain.value}
            error={opened.value ? recycle.failure.value : ''}
            onConfirm={confirm}
            onCheck={checkSecurity}
            onRetry={retry}
            onClose={() => {
              if (!recycle.busy.value)
                opened.value = false
            }}
          />
        </Main>
      </Layout>
    )
  },
})
