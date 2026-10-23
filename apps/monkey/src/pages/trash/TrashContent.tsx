import type { Share } from '@115master/drive115'
import type { ActionMenuGroup, InputHandle, ResponsivePanelActions, ResponsivePanelTrigger } from '@115master/ui'
import { ActionMenu, Button, Dialog, Empty, FloatingDock, Header, HeaderEnd, HeaderStart, Input, Pagination, Progress, ResponsivePanel, SelectionHeader, StatusFeedback, Tooltip, useCollectionSelection, useModalMonitor } from '@115master/ui'
import { useEventListener, useStorage, useThrottleFn } from '@vueuse/core'
import { computed, defineComponent, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue'
import ActionBar from '@/components/ActionBar/ActionBar'
import FilePageSizeSelector from '@/components/FilePageSizeSelector/FilePageSizeSelector'
import FileViewType from '@/components/FileViewType/FileViewType'
import { PAGINATION_DEFAULT_PAGE_SIZE_OPTIONS, PAGINATION_LABELS } from '@/constants'
import { useDriveListMode } from '@/hooks/useDriveListMode'
import { useFilePageSize } from '@/hooks/useFilePageSize'
import { I, Icon } from '@/icons'
import { actionIcon } from '@/utils/action'
import { drive115 } from '@/utils/drive115Instance'
import TrashItem from './TrashItem'
import '../drive/drive.css'

const TrashContent = defineComponent({
  name: 'TrashContent',
  setup() {
    const items = shallowRef<Share.Entity.RbItem[]>([])
    const total = ref(0)
    const page = ref(1)
    const preference = useFilePageSize()
    const size = ref(preference.value)
    const mode = useDriveListMode()
    const paginated = computed(() => mode.value === 'pagination')
    const view = useStorage<'list' | 'card'>('115Master_drive_view_type', 'card')
    const loading = ref(true)
    const error = ref('')
    const loadingMore = ref(false)
    const moreError = ref('')
    const sentinel = ref<HTMLElement>()
    const hasMore = computed(() => !paginated.value && page.value * size.value < total.value)
    const selected = ref<string[]>([])
    const selectable = computed(() => items.value.filter(item => item.id && item.status !== '-1'))
    const chosen = computed(() => selectable.value.filter(item => selected.value.includes(item.id)))
    const targets = shallowRef<Share.Entity.RbItem[]>([])
    const kind = ref<'restore' | 'delete' | 'clear'>('restore')
    const stage = ref<'confirm' | 'checking' | 'password' | 'setup' | 'upgrade' | 'error'>('confirm')
    const configured = ref(false)
    const password = ref('')
    const input = ref<InputHandle>()
    const form = `app-trash-${useId()}`
    const destructive = computed(() => kind.value !== 'restore')
    const valid = computed(() => !destructive.value || (stage.value === 'password' && /^\d{6}$/.test(password.value)))
    const open = ref(false)
    const busy = ref(false)
    const failure = ref('')
    const notice = ref('')
    const locked = computed(() => loading.value || busy.value)
    const list = ref<HTMLElement>()
    const modal = useModalMonitor()
    const selection = useCollectionSelection({
      items: () => selectable.value,
      key: item => item.id,
      selection: {
        has: item => selected.value.includes(item.id),
        size: () => chosen.value.length,
        clear: () => selected.value = [],
        set: (item, checked) => {
          if (locked.value || modal.active.value)
            return
          selected.value = checked
            ? [...new Set([...selected.value, item.id])]
            : selected.value.filter(id => id !== item.id)
        },
      },
      container: () => locked.value || modal.active.value ? undefined : list.value,
      onActivate: item => selection.set(item, true),
    })
    const actions = computed<ActionMenuGroup[]>(() => [[
      {
        id: 'restore',
        label: '还原',
        leading: actionIcon(I.RESTORE),
        disabled: locked.value || chosen.value.length === 0,
        onSelect: () => confirm('restore', chosen.value),
      },
      {
        id: 'delete',
        label: '彻底删除',
        leading: actionIcon(I.DELETE),
        tone: 'destructive',
        disabled: locked.value || chosen.value.length === 0,
        onSelect: () => confirm('delete', chosen.value),
      },
    ]])
    const bottom = computed(() => selection.active.value ? 'actions' : paginated.value && !loading.value && total.value > size.value ? 'pagination' : null)
    let generation = 0
    let disposed = false
    let verification = 0
    let attempted = { number: 1, limit: size.value }

    onBeforeUnmount(() => {
      generation++
      verification++
      disposed = true
    })
    onMounted(() => load())
    watch([preference, mode], ([limit, current], [, previous]) => {
      if (current !== previous) {
        items.value = []
        total.value = 0
        page.value = 1
        selection.clear()
      }
      if (current !== previous || limit !== size.value || loading.value)
        void load(1, limit)
    })

    async function fetch(number: number, limit: number) {
      const result = await drive115.file.getRbList({ aid: 7, cid: 0, offset: (number - 1) * limit, limit, format: 'json' })
      if (!result.state)
        throw new Error(result.message || '回收站加载失败，请重试。')
      return result
    }

    function unique(values: Share.Entity.RbItem[]) {
      const seen = new Set<string>()
      return values.filter((item) => {
        if (!item.id)
          return true
        if (seen.has(item.id))
          return false
        seen.add(item.id)
        return true
      })
    }

    async function load(number = page.value, limit = preference.value): Promise<void> {
      const token = ++generation
      const infinite = !paginated.value
      attempted = { number, limit }
      loading.value = true
      loadingMore.value = false
      error.value = ''
      moreError.value = ''
      try {
        const numbers = infinite ? Array.from({ length: number }, (_, index) => index + 1) : [number]
        const results = await Promise.all(numbers.map(value => fetch(value, limit)))
        if (token !== generation)
          return
        const result = results[0]!
        const count = Math.max(0, Number(result.count) || 0)
        const last = Math.max(1, Math.ceil(count / limit))
        if (!infinite && number > last)
          return await load(last, limit)
        if (number !== page.value || limit !== size.value || items.value.length === 0)
          window.scrollTo({ top: 0, behavior: 'auto' })
        // 空回收站的成功响应可能省略 data，始终保持页面列表为数组。
        items.value = unique(results.slice(0, last).flatMap(value => Array.isArray(value.data) ? value.data : []))
        total.value = count
        configured.value = Number(result.rb_pass) > 0
        page.value = Math.min(number, last)
        size.value = limit
        preference.value = limit
        selection.clear()
      }
      catch (cause) {
        if (token === generation)
          error.value = cause instanceof Error ? cause.message : '回收站加载失败，请重试。'
      }
      finally {
        if (token === generation)
          loading.value = false
      }
    }

    async function loadMore() {
      if (paginated.value || locked.value || loadingMore.value || modal.active.value || !hasMore.value)
        return
      const token = generation
      const number = page.value + 1
      loadingMore.value = true
      moreError.value = ''
      try {
        const result = await fetch(number, size.value)
        if (token !== generation)
          return
        items.value = unique([...items.value, ...(Array.isArray(result.data) ? result.data : [])])
        total.value = Math.max(0, Number(result.count) || 0)
        page.value = number
      }
      catch (cause) {
        if (token === generation)
          moreError.value = cause instanceof Error ? cause.message : '加载更多失败，请重试。'
      }
      finally {
        if (token === generation)
          loadingMore.value = false
      }
    }

    function checkMore() {
      if (locked.value || error.value || loadingMore.value || moreError.value || !hasMore.value || !sentinel.value || modal.active.value)
        return
      if (sentinel.value.getBoundingClientRect().top <= window.innerHeight + 480)
        void loadMore()
    }

    useEventListener(window, 'scroll', useThrottleFn(checkMore, 50), { passive: true })
    useEventListener(window, 'resize', checkMore)
    watch(
      [() => items.value.length, loadingMore, hasMore, locked, () => modal.active.value],
      () => void nextTick(checkMore),
      { flush: 'post' },
    )

    function confirm(action: typeof kind.value, values: Share.Entity.RbItem[] = []) {
      if (locked.value || (action === 'clear' ? total.value === 0 : values.length === 0))
        return
      targets.value = [...values]
      kind.value = action
      verification++
      stage.value = 'confirm'
      password.value = ''
      failure.value = ''
      open.value = true
    }

    function close() {
      if (busy.value)
        return
      open.value = false
      verification++
      password.value = ''
    }

    async function verify() {
      if (stage.value === 'checking' || busy.value || !open.value)
        return
      const token = ++verification
      stage.value = 'checking'
      failure.value = ''
      password.value = ''
      try {
        const result = await drive115.user.getSecurityKeyStatus()
        if (disposed || token !== verification || !open.value)
          return
        if (!result.state || !result.data)
          throw new Error(result.message || '无法检查安全密钥状态，请重试。')
        stage.value = result.data.is_new ? 'password' : result.data.is_set || configured.value ? 'upgrade' : 'setup'
        if (stage.value === 'password') {
          await nextTick()
          if (!disposed && token === verification && open.value)
            input.value?.focus()
        }
      }
      catch (cause) {
        if (disposed || token !== verification || !open.value)
          return
        failure.value = cause instanceof Error ? cause.message : '无法检查安全密钥状态，请重试。'
        stage.value = 'error'
      }
    }

    async function submit() {
      if (!open.value || busy.value)
        return
      if (destructive.value && stage.value !== 'password') {
        await verify()
        return
      }
      if (!valid.value)
        return
      // /rb/clean 省略 rid 会清空全部，选中删除必须有明确且非空的目标。
      if (kind.value !== 'clear' && (targets.value.length === 0 || targets.value.some(item => !item.id)))
        return
      busy.value = true
      failure.value = ''
      try {
        const ids = Object.fromEntries(targets.value.map((item, index) => [`rid[${index}]`, item.id]))
        const result = kind.value === 'clear'
          ? await drive115.file.cleanAllRbFiles({ password: password.value })
          : kind.value === 'restore'
            ? await drive115.file.restoreRbFiles(ids)
            : await drive115.file.cleanRbFiles({ ...ids, password: password.value })
        if (disposed)
          return
        if (!result.state)
          throw new Error(result.message || '操作失败，请重试。')
        notice.value = kind.value === 'restore'
          ? `已提交还原 ${targets.value.length} 项，部分文件夹可能需要稍后刷新查看。`
          : ''
        open.value = false
        password.value = ''
        selection.clear()
        if (kind.value === 'clear') {
          generation++
          items.value = []
          total.value = 0
          page.value = 1
          error.value = ''
          moreError.value = ''
          loading.value = false
          loadingMore.value = false
        }
        else {
          await load()
        }
      }
      catch (cause) {
        failure.value = cause instanceof Error ? cause.message : '操作失败，请重试。'
      }
      finally {
        busy.value = false
      }
    }

    return () => (
      <section class="drive-page flex min-w-0 flex-1 flex-col" aria-label="回收站" aria-busy={locked.value}>
        <Progress active={locked.value} />
        {selection.active.value
          ? (
              <SelectionHeader
                class="drive-header"
                align="end"
                variant="plain"
                count={chosen.value.length}
                countLabel="项"
                exitLabel="退出多选"
                onExit={() => !locked.value && selection.clear()}
                allSelected={selection.allSelected.value}
                selectAllLabel="全选"
                onSelectAll={() => !locked.value && selection.selectAll()}
                v-slots={{
                  exitIcon: () => <Icon name={I.CLOSE} size="xs" aria-hidden="true" />,
                  selectAllIcon: () => <Icon name={I.SELECT_ALL} aria-hidden="true" />,
                }}
              />
            )
          : (
              <Header class="drive-header">
                <HeaderStart>
                  <div class="flex min-h-10 items-center gap-2">
                    <Icon name={I.DELETE} class="ui-text-muted" aria-hidden="true" />
                    <h1 class="text-base font-medium">回收站</h1>
                  </div>
                </HeaderStart>
                <HeaderEnd>
                  <div class="hidden items-center gap-2 @[480px]:inline-flex">
                    <Tooltip content="刷新回收站">
                      <Button variant="ghost" shape="circle" aria-label="刷新回收站" disabled={locked.value} onClick={() => load()}>
                        <Icon name={I.RESTART} class="text-xl" aria-hidden="true" />
                      </Button>
                    </Tooltip>
                    <Tooltip content="清空回收站">
                      <Button variant="ghost" shape="circle" color="error" aria-label="清空回收站" disabled={locked.value || total.value === 0} onClick={() => confirm('clear')}>
                        <Icon name={I.DELETE} class="text-xl" aria-hidden="true" />
                      </Button>
                    </Tooltip>
                    {paginated.value && (
                      <fieldset disabled={locked.value} class="contents">
                        <FilePageSizeSelector variant="ghost" currentPageSize={size.value} onChangePageSize={limit => load(1, limit)} />
                      </fieldset>
                    )}
                    <FileViewType variant="ghost" value={view.value} onUpdateValue={value => view.value = value} />
                  </div>
                  <div class="@[480px]:hidden">
                    <ResponsivePanel title="更多操作">
                      {{
                        target: (trigger: ResponsivePanelTrigger) => (
                          <Button {...trigger} variant="ghost" shape="circle" disabled={locked.value}>
                            <Icon name={I.MORE} class="text-xl" aria-hidden="true" />
                          </Button>
                        ),
                        default: (panel: ResponsivePanelActions) => (
                          <div class="flex min-w-56 flex-col gap-2 p-2">
                            <Button
                              variant="ghost"
                              class="justify-start"
                              disabled={locked.value}
                              onClick={() => {
                                panel.close()
                                void load()
                              }}
                            >
                              <Icon name={I.RESTART} aria-hidden="true" />
                              刷新回收站
                            </Button>
                            {paginated.value && (
                              <label class="flex min-h-12 items-center justify-between gap-4 px-4 text-sm">
                                每页数量
                                <select
                                  aria-label="每页数量"
                                  class="select select-sm w-24 appearance-none"
                                  value={size.value}
                                  disabled={locked.value}
                                  onChange={(event) => {
                                    panel.close()
                                    void load(1, Number((event.target as HTMLSelectElement).value))
                                  }}
                                >
                                  {!PAGINATION_DEFAULT_PAGE_SIZE_OPTIONS.includes(size.value) && <option value={size.value} disabled>{`${size.value} 项`}</option>}
                                  {PAGINATION_DEFAULT_PAGE_SIZE_OPTIONS.map(value => <option value={value}>{`${value} 项`}</option>)}
                                </select>
                              </label>
                            )}
                            <div class="bg-base-content/5 flex min-h-14 items-center gap-4 rounded-xl px-4">
                              <span class="text-sm">布局</span>
                              <div class="bg-base-content/10 ml-auto grid grid-cols-2 rounded-lg p-1" role="radiogroup" aria-label="布局">
                                {([
                                  { value: 'list', label: '列表', icon: I.LIST },
                                  { value: 'card', label: '卡片', icon: I.GRID },
                                ] as const).map(option => (
                                  <button
                                    type="button"
                                    role="radio"
                                    aria-label={option.label}
                                    aria-checked={view.value === option.value}
                                    class={[
                                      'flex min-h-9 min-w-16 items-center justify-center gap-1.5 rounded-md px-2 text-sm',
                                      view.value === option.value ? 'bg-base-100 text-primary shadow-sm' : 'text-base-content/60',
                                    ]}
                                    onClick={() => view.value = option.value}
                                  >
                                    <Icon name={option.icon} aria-hidden="true" />
                                    {option.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                            <div class="border-base-content/10 border-t" />
                            <Button
                              variant="ghost"
                              color="error"
                              class="justify-start"
                              disabled={locked.value || total.value === 0}
                              onClick={() => {
                                panel.close()
                                confirm('clear')
                              }}
                            >
                              <Icon name={I.DELETE} aria-hidden="true" />
                              清空回收站
                            </Button>
                          </div>
                        ),
                      }}
                    </ResponsivePanel>
                  </div>
                </HeaderEnd>
              </Header>
            )}
        <div class="px-(--main-content-gutter)">
          <p class="ui-text-muted py-2 text-xs">{`${total.value} 项`}</p>
          {notice.value && <p role="status" class="ui-text-muted py-2 text-sm">{notice.value}</p>}
          {error.value && <StatusFeedback status="error" message={error.value} retryLabel="重试" onRetry={() => load(attempted.number, attempted.limit)} />}
        </div>
        <div ref={list} class="relative flex-1 pt-2 pb-24">
          {loading.value && items.value.length === 0 && <p role="status" class="text-base-content/60 py-20 text-center">正在加载回收站…</p>}
          {!loading.value && !error.value && items.value.length === 0 && <Empty description="回收站为空" size="xl" class="py-20" />}
          {items.value.length > 0 && (
            <ul aria-label="回收站文件" class={view.value === 'card' ? 'grid grid-cols-2 gap-2 px-(--main-content-gutter) sm:grid-cols-4 sm:gap-4 2xl:grid-cols-5' : 'flex flex-col gap-1'}>
              {items.value.map(item => (
                <TrashItem
                  key={item.id}
                  item={item}
                  view={view.value}
                  selected={selected.value.includes(item.id)}
                  selecting={selection.active.value}
                  disabled={locked.value || item.status === '-1' || !item.id}
                  onToggle={checked => selection.set(item, checked)}
                  {...(locked.value || item.status === '-1' || !item.id ? {} : selection.itemProps(item))}
                />
              ))}
            </ul>
          )}
          {!paginated.value && !loading.value && !error.value && items.value.length > 0 && (
            <div ref={sentinel} role="status" aria-label="文件加载状态" class="text-base-content/50 flex h-16 items-center justify-center text-xs">
              {loadingMore.value && (
                <span class="flex items-center gap-2">
                  <span class="loading loading-spinner loading-sm" aria-hidden="true" />
                  正在加载更多
                </span>
              )}
              {moreError.value && <button type="button" class="btn btn-ghost btn-sm" title={moreError.value} onClick={loadMore}>加载失败，点击重试</button>}
              {!hasMore.value && !loadingMore.value && !moreError.value && `已加载全部 ${items.value.length} 项`}
            </div>
          )}
        </div>
        <div class="drive-bottom-dock ui-z-elevated pointer-events-none fixed right-0 bottom-(--drive-bottom-gap) left-[var(--sider-width,0px)] flex items-center justify-center" data-app-drive-bottom={bottom.value ?? undefined}>
          <FloatingDock class="rounded-none" variant="plain" contentKey={bottom.value}>
            {bottom.value === 'actions'
              ? <ActionBar groups={actions.value} variant="solid" class="max-w-[var(--drive-dock-width)]!" />
              : (
                  <nav aria-label="回收站分页">
                    <fieldset disabled={locked.value}>
                      <Pagination
                        variant="solid"
                        currentPage={page.value}
                        currentPageSize={size.value}
                        total={total.value}
                        showSizeChanger={false}
                        labels={PAGINATION_LABELS}
                        onCurrentPageChange={number => load(number)}
                        onPageSizeChange={limit => load(1, limit)}
                      />
                    </fieldset>
                  </nav>
                )}
          </FloatingDock>
        </div>
        <ActionMenu
          aria-label="回收站操作"
          groups={actions.value}
          open={selection.menu.value !== null}
          position={selection.menu.value ?? { x: 0, y: 0 }}
          onUpdate:open={value => !value && selection.closeMenu()}
        />
        <Dialog
          open={open.value}
          title={destructive.value && stage.value !== 'confirm' ? '验证安全密钥' : { restore: '还原文件', delete: '彻底删除文件', clear: '清空回收站' }[kind.value]}
          aria-busy={busy.value || stage.value === 'checking'}
          closeOnEscape={!busy.value}
          closeOnBackdrop={!busy.value}
          closeOnSwipe={!busy.value}
          onUpdate:open={value => !value && close()}
        >
          {{
            default: () => (
              <form
                id={form}
                class="space-y-3"
                onSubmit={(event) => {
                  event.preventDefault()
                  void submit()
                }}
              >
                <p>
                  {kind.value === 'clear'
                    ? `将彻底删除回收站中的全部 ${total.value} 项，包括其他页面，删除后无法恢复。`
                    : destructive.value ? `将彻底删除 ${targets.value.length} 项，删除后无法恢复。` : `将 ${targets.value.length} 项还原到原位置。`}
                </p>
                {targets.value.length > 0 && (
                  <ul class="text-base-content/70 max-h-40 list-inside list-disc overflow-y-auto text-sm">
                    {targets.value.map(item => <li key={item.id} class="break-all">{item.file_name}</li>)}
                  </ul>
                )}
                {destructive.value && stage.value === 'checking' && <p role="status" class="text-base-content/60 text-sm">正在检查安全密钥状态…</p>}
                {destructive.value && (stage.value === 'setup' || stage.value === 'upgrade') && (
                  <div class="space-y-3">
                    <p role="status" class="text-base-content/70 text-sm">
                      {stage.value === 'upgrade' ? '安全密钥需要升级，请先在 115 完成升级后继续。' : '尚未设置安全密钥，请先在 115 完成设置后继续。'}
                    </p>
                    <a
                      class="link text-primary text-sm"
                      href={stage.value === 'upgrade'
                        ? 'https://115.com/?nav=safe&mode=my_set&open=forgot_superpwd'
                        : 'https://115.com/?nav=safe&child=user&mode=my_set&type=superpwd'}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {stage.value === 'upgrade' ? '前往升级安全密钥' : '前往设置安全密钥'}
                    </a>
                  </div>
                )}
                {destructive.value && stage.value === 'password' && (
                  <div class="space-y-2">
                    <label class="flex flex-col gap-2 text-sm">
                      安全密钥
                      <Input
                        ref={input}
                        type="password"
                        inputmode="numeric"
                        pattern="[0-9]{6}"
                        maxlength={6}
                        required
                        autocomplete="off"
                        aria-label="安全密钥"
                        aria-describedby={`${form}-hint`}
                        class="w-full"
                        disabled={busy.value}
                        value={password.value}
                        onInput={event => password.value = (event.target as HTMLInputElement).value}
                        onKeydown={(event) => {
                          if (event.key !== 'Enter' || event.isComposing)
                            return
                          event.preventDefault()
                          if (!event.repeat)
                            void submit()
                        }}
                      />
                      <span id={`${form}-hint`} class="text-base-content/60 text-xs">请输入 6 位数字安全密钥。</span>
                    </label>
                    <a class="link text-sm" href="https://115.com/?nav=safe&mode=my_set&open=forgot_superpwd" target="_blank" rel="noopener noreferrer">忘记安全密钥</a>
                  </div>
                )}
                {failure.value && <p role="alert" class="text-error text-sm">{failure.value}</p>}
              </form>
            ),
            actions: () => (
              <>
                <Button variant="glass-floating" size="sm" disabled={busy.value} onClick={close}>取消</Button>
                <Button variant="glass-floating" size="sm" color={destructive.value ? 'error' : 'primary'} type="submit" {...{ form }} disabled={destructive.value && stage.value === 'password' && !valid.value} loading={busy.value || stage.value === 'checking'}>
                  {destructive.value && stage.value !== 'password'
                    ? { confirm: kind.value === 'delete' ? '确定' : '继续验证', checking: '检查中', setup: '我已完成，重新检查', upgrade: '我已完成，重新检查', error: '重试验证' }[stage.value]
                    : { restore: '确认还原', delete: '确认彻底删除', clear: '确认清空' }[kind.value]}
                </Button>
              </>
            ),
          }}
        </Dialog>
      </section>
    )
  },
})

export default TrashContent
