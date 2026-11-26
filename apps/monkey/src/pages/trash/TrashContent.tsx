import type { Share } from '@115master/drive115'
import type { ActionMenuGroup, InputHandle, ResponsiveMenuTrigger } from '@115master/ui'
import type { FileListViewportItem } from '@/components/FileList/FileListViewport'
import { ActionMenu, Button, Dialog, FloatingDock, Header, HeaderEnd, HeaderStart, Input, Loading, Pagination, ResponsiveMenu, SelectionHeader, Skeleton, StatusFeedback, Tooltip, useCollectionSelection, useModalMonitor } from '@115master/ui'
import { useMediaQuery, useStorage } from '@vueuse/core'
import { computed, defineComponent, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue'
import ActionBar from '@/components/ActionBar/ActionBar'
import FileListViewport from '@/components/FileList/FileListViewport'
import FileViewType from '@/components/FileViewType/FileViewType'
import LocationCapsule from '@/components/LocationCapsule/LocationCapsule'
import { PAGINATION_LABELS, PAGINATION_PAGE_SIZE_OPTIONS } from '@/constants'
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
    const compact = useMediaQuery('(width < 40rem), ((pointer: coarse) and (height <= 30rem))')
    const view = useStorage<'list' | 'card'>('115Master_drive_view_type', 'card')
    const loading = ref(true)
    const error = ref('')
    const loadingMore = ref(false)
    const moreError = ref('')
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
    const bottom = computed(() => selection.active.value ? 'actions' : paginated.value && total.value > (compact.value ? size.value : 0) ? 'pagination' : null)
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

    const blankMenu = shallowRef<{ x: number, y: number }>()
    const blankActions = computed<ActionMenuGroup[]>(() => [
      [{
        id: 'refresh',
        label: '刷新',
        leading: actionIcon(I.RESTART),
        disabled: locked.value,
        onSelect: () => load(),
      }],
      [{
        id: 'select-all',
        label: '全选',
        leading: actionIcon(I.SELECT_ALL),
        disabled: locked.value || selectable.value.length === 0,
        onSelect: selection.selectAll,
      }],
    ])

    function handleBlankContextmenu(event: MouseEvent) {
      if (event.defaultPrevented || !(event.target instanceof Element)
        || event.target.closest('[role="listitem"], button, a, input, textarea, select, [contenteditable], [role="menu"]')) {
        return
      }
      event.preventDefault()
      selection.closeMenu()
      blankMenu.value = { x: event.clientX, y: event.clientY }
    }

    watch([selection.menu, locked], ([menu, isLocked]) => {
      if (menu !== null || isLocked)
        blankMenu.value = undefined
    }, { flush: 'sync' })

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
        {selection.active.value
          ? (
              <SelectionHeader
                class="drive-header"
                align="end"
                count={chosen.value.length}
                countLabel="项"
                exitLabel="退出多选"
                onExit={() => !locked.value && selection.clear()}
                allSelected={selection.allSelected.value}
                selectAllLabel="全选"
                onSelectAll={() => !locked.value && selection.selectAll()}
                v-slots={{
                  start: () => (
                    <div class="flex min-h-10 items-center gap-2">
                      <Icon name={I.DELETE} size="md" class="ui-text-muted" aria-hidden="true" />
                      <h1 class="text-sm font-medium">回收站</h1>
                    </div>
                  ),
                  exitIcon: () => <Icon name={I.CLOSE} size="xs" aria-hidden="true" />,
                  selectAllIcon: () => <Icon name={I.SELECT_ALL} aria-hidden="true" />,
                }}
              />
            )
          : (
              <Header class="drive-header">
                <HeaderStart>
                  <LocationCapsule
                    v-slots={{
                      actions: () => (
                        <Tooltip content="刷新回收站">
                          <Button variant="ghost" size="sm" shape="circle" aria-label="刷新回收站" class="enabled:ui-text-muted enabled:hover:text-base-content enabled:focus-visible:text-base-content" disabled={locked.value} onClick={() => load()}>
                            <Icon name={I.RESTART} size="sm" aria-hidden="true" />
                          </Button>
                        </Tooltip>
                      ),
                    }}
                  >
                    <div class="flex min-h-8 min-w-0 items-center gap-2 pr-1.5 pl-2 pointer-coarse:pr-0">
                      <Icon name={I.DELETE} size="md" class="ui-text-muted shrink-0" aria-hidden="true" />
                      <h1 class="truncate text-sm font-medium">回收站</h1>
                    </div>
                  </LocationCapsule>
                </HeaderStart>
                <HeaderEnd>
                  <FileViewType variant="ghost" value={view.value} onUpdateValue={value => view.value = value} />
                  <ResponsiveMenu title="更多操作">
                    {{
                      target: (trigger: ResponsiveMenuTrigger) => (
                        <Button {...trigger} variant="ghost" shape="circle" class="app-compact:size-11 pointer-coarse:size-11" disabled={locked.value}>
                          <Icon name={I.MORE} class="text-xl" aria-hidden="true" />
                        </Button>
                      ),
                      default: () => (
                        <>
                          {compact.value && paginated.value && total.value <= size.value && (
                            <>
                              <li role="presentation" class="ui-text-muted px-3 py-2 text-xs">每页数量</li>
                              {PAGINATION_PAGE_SIZE_OPTIONS.map(limit => (
                                <li key={limit} role="none">
                                  <button
                                    type="button"
                                    role="menuitemradio"
                                    aria-checked={size.value === limit}
                                    class="min-h-11 px-3"
                                    onClick={() => load(1, limit)}
                                  >
                                    {PAGINATION_LABELS.pageSizeOption(limit)}
                                    {size.value === limit && <Icon name={I.APPLY} size="sm" aria-hidden="true" />}
                                  </button>
                                </li>
                              ))}
                            </>
                          )}
                          <li role="none" class={locked.value || total.value === 0 ? 'menu-disabled' : undefined}>
                            <button
                              type="button"
                              role="menuitem"
                              class="text-error px-3"
                              disabled={locked.value || total.value === 0}
                              onClick={() => confirm('clear')}
                            >
                              <Icon name={I.DELETE} class="size-5 shrink-0" aria-hidden="true" />
                              清空回收站
                            </button>
                          </li>
                        </>
                      ),
                    }}
                  </ResponsiveMenu>
                </HeaderEnd>
              </Header>
            )}
        {(notice.value || (items.value.length > 0 && error.value)) && (
          <div class="px-(--main-content-gutter)">
            {notice.value && <p role="status" class="ui-text-muted py-2 text-sm">{notice.value}</p>}
            {items.value.length > 0 && error.value && (
              <StatusFeedback status="error" message={error.value} retryLabel="重试" onRetry={() => load(attempted.number, attempted.limit)} />
            )}
          </div>
        )}
        <div ref={list} class="relative flex flex-1 flex-col" onContextmenu={handleBlankContextmenu}>
          {loading.value && items.value.length === 0 && (
            <div role="status" class="pt-2 pb-20">
              <span class="sr-only">正在加载回收站…</span>
              {view.value === 'card'
                ? (
                    <div aria-hidden="true" class="grid grid-cols-2 gap-2 px-(--main-content-gutter) sm:grid-cols-4 sm:gap-4 2xl:grid-cols-5">
                      {([
                        ['w-4/5', 'w-3/5', 'w-2/5'],
                        ['w-3/4', 'w-1/2', 'w-1/3'],
                        ['w-5/6', 'w-2/3', 'w-1/2'],
                        ['w-2/3', 'w-1/2', 'w-2/5'],
                        ['w-4/5', 'w-3/5', 'w-1/3'],
                        ['w-3/5', 'w-2/5', 'w-1/2'],
                        ['w-5/6', 'w-1/2', 'w-2/5'],
                        ['w-3/4', 'w-3/5', 'w-1/3'],
                      ] as const).map((widths, index) => (
                        <div key={index} class="flex min-w-0 flex-col overflow-hidden rounded-lg">
                          <Skeleton class="aspect-video w-full" />
                          <div class="flex flex-col gap-2 p-3">
                            <Skeleton shape="line" class={['h-3.5', widths[0]]} />
                            <Skeleton shape="line" class={['h-3', widths[1]]} />
                            <Skeleton shape="line" class={['h-3', widths[2]]} />
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                : (
                    <div aria-hidden="true" class="flex flex-col gap-1">
                      {(['w-2/5', 'w-1/2', 'w-1/3', 'w-3/5', 'w-2/5', 'w-1/2'] as const).map((titleWidth, index) => (
                        <div key={index} class={['@container flex items-center gap-3 px-(--main-content-gutter) py-1', index % 2 === 1 && 'bg-base-content/[0.03]']}>
                          <Skeleton class="size-14 shrink-0" />
                          <div class="flex min-w-0 flex-1 flex-col gap-2 @[560px]:flex-row @[560px]:items-center @[560px]:gap-4">
                            <div class="flex min-w-0 flex-1 flex-col gap-1.5">
                              <Skeleton shape="line" class={['h-3.5', titleWidth]} />
                              <Skeleton shape="line" class="h-3 w-1/3 max-w-44" />
                            </div>
                            <div class="flex shrink-0 items-center gap-x-4">
                              <Skeleton shape="line" class="h-3 w-14" />
                              <Skeleton shape="line" class="h-3 w-28" />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
            </div>
          )}
          <FileListViewport
            class="flex-1 pt-2 pb-20 data-[view-type=card]:px-(--main-content-gutter)!"
            items={items.value}
            getKey={(item: Share.Entity.RbItem) => item.id}
            viewType={view.value}
            label="回收站文件"
            loading={loading.value && items.value.length === 0}
            refreshing={(loading.value && items.value.length > 0) || busy.value}
            error={items.value.length === 0 ? (error.value || null) : null}
            empty={!loading.value && !error.value && items.value.length === 0}
            emptyLayout="page"
            emptyTitle="回收站为空"
            infinite={!paginated.value}
            hasMore={hasMore.value && !error.value && !locked.value && !modal.active.value}
            completion={!hasMore.value && !error.value}
            loadingMore={loadingMore.value}
            loadMoreError={moreError.value || null}
            onLoadMore={loadMore}
          >
            {{
              error: () => (
                <StatusFeedback
                  status="error"
                  message={error.value}
                  retryLabel="重试"
                  onRetry={() => load(attempted.number, attempted.limit)}
                />
              ),
              item: ({ item, index }: { item: FileListViewportItem, index: number }) => {
                const rbItem = item as Share.Entity.RbItem
                const canOperate = Boolean(rbItem.id && rbItem.status !== '-1')
                const itemDisabled = locked.value || !canOperate
                return (
                  <TrashItem
                    key={rbItem.id}
                    class="data-[view-type=list]:px-(--main-content-gutter)"
                    item={rbItem}
                    view={view.value}
                    index={index}
                    setsize={items.value.length}
                    selected={selected.value.includes(rbItem.id)}
                    selecting={selection.active.value}
                    disabled={itemDisabled}
                    menuOpen={selection.menu.value !== null && selection.menu.value.item.id === rbItem.id}
                    onToggle={checked => selection.set(rbItem, checked)}
                    onMore={canOperate ? position => !locked.value && selection.openMenu(rbItem, position) : undefined}
                    {...(itemDisabled ? {} : selection.itemProps(rbItem))}
                  />
                )
              },
              overlay: () => (
                <ActionMenu
                  aria-label="回收站操作"
                  groups={actions.value}
                  open={selection.menu.value !== null}
                  position={selection.menu.value ?? { x: 0, y: 0 }}
                  onUpdate:open={value => !value && selection.closeMenu()}
                />
              ),
            }}
          </FileListViewport>
        </div>
        <div class="drive-bottom-dock ui-z-elevated pointer-events-none fixed right-0 bottom-(--drive-bottom-gap) left-[var(--sider-width,0px)] flex items-center justify-center" data-app-drive-bottom={bottom.value ?? undefined}>
          <FloatingDock contentKey={bottom.value}>
            {bottom.value === 'actions'
              ? <ActionBar groups={actions.value} variant="solid" class="max-w-[var(--drive-dock-width)]!" />
              : (
                  <nav aria-label="回收站分页">
                    <fieldset disabled={locked.value}>
                      <Pagination
                        class="max-w-[var(--drive-dock-width)]"
                        currentPage={page.value}
                        currentPageSize={size.value}
                        total={total.value}
                        labels={PAGINATION_LABELS}
                        pageSizeOptions={PAGINATION_PAGE_SIZE_OPTIONS}
                        onCurrentPageChange={number => load(number)}
                        onCurrentPageSizeChange={limit => load(1, limit)}
                      />
                    </fieldset>
                  </nav>
                )}
          </FloatingDock>
        </div>
        <ActionMenu
          aria-label="回收站列表操作"
          groups={blankActions.value}
          open={blankMenu.value !== undefined}
          position={blankMenu.value ?? { x: 0, y: 0 }}
          onUpdate:open={(value) => {
            if (!value)
              blankMenu.value = undefined
          }}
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
                    {targets.value.map(item => <li key={item.id} dir="auto" class="app-file-name-wrap">{item.file_name}</li>)}
                  </ul>
                )}
                {destructive.value && stage.value === 'checking' && (
                  <div>
                    <Loading variant="text" size="sm" label="正在检查安全密钥状态…" />
                  </div>
                )}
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
                <Button variant="ghost" size="sm" disabled={busy.value} onClick={close}>取消</Button>
                <Button variant="solid" size="sm" color={destructive.value ? 'error' : 'primary'} type="submit" {...{ form }} disabled={destructive.value && stage.value === 'password' && !valid.value} loading={busy.value || stage.value === 'checking'}>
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
