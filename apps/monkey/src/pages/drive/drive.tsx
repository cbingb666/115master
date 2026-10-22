import type { Share } from '@115master/drive115'
import type { ActionMenuGroup, ResponsivePanelActions, ResponsivePanelTrigger } from '@115master/ui'
import type { PropType } from 'vue'
import { ActionMenu, Button, Dialog, DndMonitor, FloatingDock, Header, HeaderEnd, HeaderStart, NavigationStack, Pagination, Pill, ResponsivePanel, SelectionHeader, Tooltip } from '@115master/ui'
import { breakpointsTailwind, useBreakpoints } from '@vueuse/core'
import { computed, defineComponent, onBeforeMount, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useSiderDragMove } from '@/app/DriveLayout'
import { useAppModal } from '@/app/modal'
import { router } from '@/app/router'
import {
  ActionBar,
  FileFilterSelector,
  FileItem,
  FileList,
  FileNewFolderButton,
  FilePageSizeSelector,
  FilePath,
  FileSortSelector,
  FileViewType,
  FILTER_OPTIONS,
  FilterOptions,
  Main,
  PageSizeOptions,
  SORT_OPTIONS,
  SortOptions,
  TagFilterOptions,
  TagFilterSelector,
  useFilePreview,
  useFileSelection,
} from '@/components'
import { useFileBrowserDialog } from '@/components/FileBroswer/useFileBrowserDialog'
import UploadDropzone from '@/components/Uploads/UploadDropzone.vue'
import { PAGINATION_LABELS } from '@/constants'
import { useActressAvatar } from '@/hooks/useActressAvatar'
import { useDriveAction } from '@/hooks/useDriveAction'
import { useGlobalSearch } from '@/hooks/useGlobalSearch'
import { I, Icon } from '@/icons'
import { useDriveStore } from '@/store/driveList'
import { useShortcutStore } from '@/store/shortcutList'
import { dropped } from '@/uploads/entries'
import { uploads } from '@/uploads/runtime'
import { actionIcon } from '@/utils/action'
import { getFilesItemId } from '@/utils/filesItem'
import { openFilesItem } from '@/utils/openFilesItem'
import { useDrivePageActions } from './useDrivePageActions'
import './drive.css'

interface PathMenu {
  item: Share.Entity.FolderItem
  parent: string
  previous?: string
  x: number
  y: number
}

function folder(path: Share.Entity.PathItem, parent: string): Share.Entity.FolderItem {
  return {
    cid: path.cid,
    current_time: 0,
    fc: 0,
    ico: '',
    is_top: 0,
    iv: 0,
    m: 0,
    n: path.name,
    ns: path.name,
    pc: '',
    pid: parent,
    play_long: 0,
    s: 0,
    score: 0,
    sha: '',
    t: 0,
    tu: 0,
    u: '',
  }
}

const Drive = defineComponent({
  name: 'Drive',
  props: {
    getScrollElement: {
      type: Function as PropType<() => HTMLElement | undefined>,
      default: undefined,
    },
  },
  setup: (props) => {
    const store = useDriveStore()
    const browser = useFileBrowserDialog()
    let complete = store.active ? store.beginRefresh() : async () => false
    let batches = new Set(uploads.tasks.value.map(task => task.batch))
    watch(() => store.active, () => {
      batches = new Set(uploads.tasks.value.map(task => task.batch))
    }, { flush: 'sync' })
    watch(uploads.tasks, (tasks) => {
      if (!store.active)
        return
      const queued = tasks.some(task => !batches.has(task.batch) && task.status === 'queued' && task.target === store.nav.cid)
      batches = new Set(tasks.map(task => task.batch))
      // 只有当前访问中新入队的上传重新取得资格；旧任务完成及后退不授权刷新。
      if (queued)
        complete = store.beginRefresh()
    }, { flush: 'sync' })
    watch(() => store.active, (active) => {
      if (active)
        document.title = '115Master'
    }, { immediate: true })
    watch(() => [store.active, store.nav.area, store.nav.cid, store.isSearch, store.query.tags, store.path] as const, (_value, _previous, cleanup) => {
      if (!store.active)
        return
      uploads.location.current.value = store.nav.area === 'all' && !store.isSearch && !store.query.tags
        ? { cid: store.nav.cid, label: store.path[store.path.length - 1]?.cid === store.nav.cid ? store.path.map(item => item.name).join(' / ') : store.nav.cid === '0' ? '根目录' : '当前目录' }
        : null
      const target = uploads.location.current.value
      cleanup(() => {
        if (uploads.location.current.value === target)
          uploads.location.current.value = null
      })
    }, { immediate: true, flush: 'sync' })
    async function uploadTarget() {
      if (uploads.location.value.value)
        return uploads.location.value.value
      const result = await browser.pick({ intent: 'upload', initialCid: store.nav.cid })
      if (!result)
        return
      uploads.location.selected.value = { cid: result.cid, label: result.path.map(item => item.name).join(' / ') || '根目录' }
      return uploads.location.value.value
    }
    async function dropFiles(event: DragEvent) {
      if (!store.active || !event.dataTransfer?.types.includes('Files'))
        return
      event.preventDefault()
      if (uploads.scanning.value)
        return
      complete = store.beginRefresh()
      uploads.open.value = true
      const entries = uploads.scan(progress => dropped(event.dataTransfer!, progress))
      // The destination picker can remain open while traversal finishes.
      void entries.catch(() => undefined)
      try {
        const target = await uploadTarget()
        if (!target)
          return
        uploads.open.value = true
        const selected = await entries
        if (selected)
          await uploads.enqueue(selected, target.cid, target.label)
      }
      catch (error) { uploads.error.value = error instanceof Error ? error.message : String(error) }
    }
    let refresh: ReturnType<typeof setTimeout> | undefined
    const unsubscribe = uploads.onCompleted((cid) => {
      if (!store.active || cid !== store.nav.cid)
        return
      const update = complete
      clearTimeout(refresh)
      refresh = setTimeout(() => {
        if (store.active && cid === store.nav.cid)
          void update()
      }, 400)
    })
    onUnmounted(() => {
      unsubscribe()
      clearTimeout(refresh)
    })

    const shortcuts = useShortcutStore()
    const modal = useAppModal()
    const search = useGlobalSearch()
    const bp = useBreakpoints(breakpointsTailwind)
    const desktop = bp.greater('sm')
    const searchTooltip = computed(() => desktop.value ? '搜索 (⌘K)' : '搜索')
    const viewType = computed({
      get: () => store.viewType,
      set: (value: 'list' | 'card') => store.viewType = value,
    })
    const more = ref<'filter' | 'menu' | 'page' | 'sort' | 'tags'>('menu')
    const moreOpen = ref(false)
    const tagDraft = ref<string[]>([])
    const moreTitle = computed(() => ({
      filter: '文件类型',
      menu: '更多操作',
      page: '每页数量',
      sort: '排序',
      tags: '标签筛选',
    })[more.value])
    const items = computed(() => store.items)
    const isSearch = computed(() => store.nav.area === 'search')
    const paginated = computed(() => store.mode === 'pagination')
    const path = computed(() => {
      if (store.query.tags || store.nav.area !== 'all')
        return store.path ?? []
      return (store.path ?? []).map((item, index) => index === 0 ? { ...item, name: '根目录' } : item)
    })
    const icon = computed(() => {
      if (store.query.tags)
        return I.TAG
      if (isSearch.value)
        return I.SEARCH
      if (store.nav.area === 'star')
        return I.STAR
      return store.nav.cid === '0' ? I.ALL_FILE : I.FILE_FOLDER
    })
    const avatar = useActressAvatar(() => icon.value === I.FILE_FOLDER ? path.value[path.value.length - 1]?.name : undefined)
    const parent = computed(() => {
      if (store.nav.area !== 'all' || store.query.tags || path.value[path.value.length - 1]?.cid !== store.nav.cid)
        return
      return path.value[path.value.length - 2]?.cid
    })
    const action = useDriveAction()
    const actions = useDrivePageActions(store, action, shortcuts)
    const pathMenu = shallowRef<PathMenu>()
    const pathActions = useDrivePageActions(store, action, shortcuts, {
      values: () => pathMenu.value ? [pathMenu.value.item] : [],
      parent: () => pathMenu.value?.parent ?? '0',
      previous: () => pathMenu.value?.previous,
      afterRemove: cid => router.push({ name: 'drive', params: { cid: cid === '0' ? '' : cid } }),
    })
    const pathMenuShow = computed({
      get: () => pathMenu.value !== undefined,
      set: (open) => {
        if (!open)
          pathMenu.value = undefined
      },
    })
    const pathMenuPosition = computed(() => pathMenu.value ?? { x: 0, y: 0 })

    function handleClickPath(cid: string) {
      if (isSearch.value)
        return
      router.push({ name: 'drive', params: { cid: cid === '0' ? '' : cid } })
    }

    function handlePathContextmenu(item: Share.Entity.PathItem, event: MouseEvent) {
      const index = path.value.findIndex(path => path.cid === item.cid)
      if (index <= 0) {
        pathMenu.value = undefined
        return
      }
      event.preventDefault()
      const parent = path.value[index - 1]?.cid ?? item.pid
      pathMenu.value = {
        item: folder(item, parent),
        parent,
        previous: path.value[index - 2]?.cid,
        x: event.clientX,
        y: event.clientY,
      }
    }

    const mainRef = ref<{ el: HTMLElement | undefined } | null>(null)

    const { preview } = useFilePreview({
      get listData() { return items.value },
    })

    function openItem(item: Share.Entity.FilesItem) {
      return openFilesItem(item, {
        router,
        alert: opts => modal.alert(opts),
        onPreview: preview,
        onExtract: actions.extract,
      })
    }

    const {
      selectMode,
      allSelected,
      exitSelectMode,
      selectAll,
      contextmenuShow,
      contextmenuPosition,
      itemProps,
    } = useFileSelection({
      get items() { return items.value },
      get selected() { return store.selection.checked },
      set: store.selection.toggle,
      clear: store.selection.clear,
      onActivate: openItem,
      onDragMove: handleDragMove,
      container: () => store.active ? mainRef.value?.el : undefined,
    })

    const blankMenu = shallowRef<{ x: number, y: number }>()
    const blankActions: ActionMenuGroup[] = [
      [{
        id: 'new-folder',
        label: '新建文件夹',
        leading: actionIcon(I.NEW_FOLDER),
        visible: () => !isSearch.value,
        onSelect: actions.newFolder,
      }],
      [{
        id: 'refresh',
        label: '刷新',
        leading: actionIcon(I.RESTART),
        onSelect: async () => { await store.refresh() },
      }],
      [{
        id: 'select-all',
        label: '全选',
        leading: actionIcon(I.SELECT_ALL),
        disabled: () => items.value.length === 0,
        onSelect: selectAll,
      }],
    ]

    function handleBlankContextmenu(event: MouseEvent) {
      if (event.defaultPrevented || !(event.target instanceof Element)
        || event.target.closest('[role="listitem"], button, a, input, textarea, select, [contenteditable], [role="menu"]')) {
        return
      }
      event.preventDefault()
      contextmenuShow.value = false
      pathMenu.value = undefined
      blankMenu.value = { x: event.clientX, y: event.clientY }
    }

    watch([contextmenuShow, pathMenuShow, () => store.route.fullPath], () => {
      blankMenu.value = undefined
    }, { flush: 'sync' })
    watch(() => store.active, (active) => {
      if (active)
        return
      contextmenuShow.value = false
      pathMenu.value = undefined
      blankMenu.value = undefined
      moreOpen.value = false
      clearTimeout(refresh)
    }, { flush: 'sync' })

    /** 确认移动后退出多选，取消时保留当前选择 */
    function handleDragMove(cid: string, originItems: Share.Entity.FilesItem[]) {
      return actions.dragMove(cid, originItems, exitSelectMode)
    }

    useSiderDragMove(handleDragMove, () => store.active)

    const sorter = computed(() => ({
      asc: store.asc ?? 0,
      fc_mix: store.fc_mix ?? 0,
      order: store.order ?? 'user_ptime',
    }))
    const filter = computed(() => FILTER_OPTIONS.find(option => option.value === store.query.type) ?? FILTER_OPTIONS[0]!)
    const filtered = computed(() => Boolean(store.query.type) || store.tagIds.length > 0)
    const sort = computed(() => SORT_OPTIONS.find(option => (
      option.order === sorter.value.order && option.asc === sorter.value.asc
    )) ?? SORT_OPTIONS[0]!)
    const page = computed(() => ({
      currentPageSize: store.query.size,
      onChangePageSize: store.changeSize,
    }))

    function renderMore() {
      if (more.value === 'tags') {
        return (
          <div class="-mx-5 pb-24">
            <TagFilterOptions
              value={tagDraft.value}
              actions={false}
              scrollable={false}
              onUpdateValue={ids => tagDraft.value = ids}
              onManage={() => {
                moreOpen.value = false
                router.push('/tags')
              }}
            />
          </div>
        )
      }

      if (more.value === 'sort') {
        return (
          <div class="-mx-5">
            <SortOptions
              {...sorter.value}
              onSort={(order, asc, fc_mix) => {
                store.changeSort(order, asc, fc_mix)
                more.value = 'menu'
              }}
            />
          </div>
        )
      }

      if (more.value === 'filter') {
        return (
          <div class="-mx-5">
            <FilterOptions
              value={store.query.type}
              onFilter={(value) => {
                store.changeType(value)
                more.value = 'menu'
              }}
            />
          </div>
        )
      }

      if (more.value === 'page') {
        return (
          <ul class="menu w-full p-0">
            <PageSizeOptions
              currentPageSize={page.value.currentPageSize}
              onChangePageSize={(size) => {
                page.value.onChangePageSize(size)
                more.value = 'menu'
              }}
            />
          </ul>
        )
      }

      return (
        <section
          class="w-full"
          role="group"
          aria-label="更多操作设置"
        >
          {!isSearch.value && (
            <div class="bg-base-content/5 overflow-hidden rounded-xl">
              <button
                type="button"
                aria-label={`标签筛选，${store.tagIds.length > 0 ? `已选${store.tagIds.length}个` : '未选择'}`}
                class="hover:bg-base-content/5 flex min-h-12 w-full items-center gap-3 px-3 text-left"
                onClick={() => {
                  tagDraft.value = [...store.tagIds]
                  more.value = 'tags'
                }}
              >
                <Icon class="text-base-content/70 text-lg" name={I.TAG} />
                <span class="flex-1 text-sm">标签筛选</span>
                <span class="text-base-content/50 text-sm">
                  {store.tagIds.length > 0 ? `已选 ${store.tagIds.length} 个` : '未选择'}
                </span>
                <Icon class="text-base-content/40" name={I.RIGHT} />
              </button>
              <div class="border-base-content/10 mx-3 border-t" />
              <button
                type="button"
                aria-label={`排序，当前${sort.value.name}`}
                class="hover:bg-base-content/5 flex min-h-12 w-full items-center gap-3 px-3 text-left"
                onClick={() => more.value = 'sort'}
              >
                <Icon class="text-base-content/70 text-lg" name={sort.value.icon} />
                <span class="flex-1 text-sm">排序</span>
                <span class="text-base-content/50 text-sm">{sort.value.name}</span>
                <Icon class="text-base-content/40" name={I.RIGHT} />
              </button>
              <div class="border-base-content/10 mx-3 border-t" />
              <button
                type="button"
                aria-label={`文件类型，当前${filter.value.name}`}
                class="hover:bg-base-content/5 flex min-h-12 w-full items-center gap-3 px-3 text-left"
                onClick={() => more.value = 'filter'}
              >
                <Icon class="text-base-content/70 text-lg" name={store.query.type ? filter.value.icon : I.FILTER} />
                <span class="flex-1 text-sm">文件类型</span>
                <span class="text-base-content/50 text-sm">{filter.value.name}</span>
                <Icon class="text-base-content/40" name={I.RIGHT} />
              </button>
            </div>
          )}

          {paginated.value && (
            <button
              type="button"
              aria-label={`每页数量，当前${page.value.currentPageSize}项`}
              class="bg-base-content/5 hover:bg-base-content/10 mt-3 flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left"
              onClick={() => more.value = 'page'}
            >
              <Icon class="text-base-content/70 text-lg" name={I.DOCUMENT} />
              <span class="flex-1 text-sm">每页数量</span>
              <span class="text-base-content/50 text-sm">{`${page.value.currentPageSize} 项`}</span>
              <Icon class="text-base-content/40" name={I.RIGHT} />
            </button>
          )}

          <div class="bg-base-content/5 mt-3 flex min-h-14 items-center gap-3 rounded-xl px-3">
            <span class="text-sm">布局</span>
            <div
              class="bg-base-content/10 ml-auto grid grid-cols-2 rounded-lg p-1"
              role="radiogroup"
              aria-label="布局"
            >
              {([
                { icon: I.LIST, name: '列表', value: 'list' as const },
                { icon: I.GRID, name: '卡片', value: 'card' as const },
              ]).map(option => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-label={option.name}
                  aria-checked={viewType.value === option.value}
                  class={{
                    'flex min-h-9 min-w-16 items-center justify-center gap-1.5 rounded-md px-2 text-sm': true,
                    'bg-base-100 text-primary shadow-sm': viewType.value === option.value,
                    'text-base-content/60': viewType.value !== option.value,
                  }}
                  onClick={() => viewType.value = option.value}
                >
                  <Icon name={option.icon} />
                  {option.name}
                </button>
              ))}
            </div>
          </div>
        </section>
      )
    }

    function renderHeader(dragging: boolean) {
      // 拖拽期间保留目录导航，提供上级目录投放目标。
      if (selectMode.value && !dragging) {
        return (
          <SelectionHeader
            count={store.selection.count}
            countLabel="项"
            exitLabel="退出多选"
            onExit={exitSelectMode}
            allSelected={allSelected.value}
            selectAllLabel="全选"
            onSelectAll={selectAll}
            v-slots={{
              exitIcon: () => <Icon class="text-xl" name={I.CLOSE} />,
              selectAllIcon: () => <Icon class="text-xl" name={I.SELECT_ALL} />,
            }}
          />
        )
      }
      return (
        <Header>
          <HeaderStart>
            {icon.value === I.STAR
              ? (
                  <Pill variant="glass-floating" class="gap-2 px-4 font-medium">
                    <Icon name={I.STAR} size="lg" aria-hidden="true" />
                    <span>星标</span>
                  </Pill>
                )
              : (
                  <FilePath
                    path={path.value}
                    icon={icon.value}
                    avatar={avatar.value}
                    parent={parent.value}
                    dragging={dragging}
                    onDragMove={handleDragMove}
                    onItemContextmenu={handlePathContextmenu}
                    onNavigate={handleClickPath}
                  />
                )}
          </HeaderStart>
          <HeaderEnd>
            <Tooltip content={searchTooltip.value}>
              <Button aria-label="搜索" variant="glass-floating" shape="circle" onClick={() => search.open()}>
                <Icon class="text-xl" name={I.SEARCH} />
              </Button>
            </Tooltip>
            {!isSearch.value && (
              <div class="inline-flex">
                <FileNewFolderButton onClick={actions.newFolder} />
              </div>
            )}
            <div class="hidden @[480px]:inline-flex">
              <TagFilterSelector
                value={store.tagIds}
                onApply={store.changeTags}
                onManage={() => router.push('/tags')}
              />
            </div>
            {isSearch.value
              ? paginated.value && (
                <div class="hidden @[480px]:inline-flex">
                  <FilePageSizeSelector {...page.value} />
                </div>
              )
              : (
                  <>
                    <div class="hidden @[480px]:inline-flex">
                      <FileFilterSelector value={store.query.type} onFilter={store.changeType} />
                    </div>
                    <div class="hidden @[480px]:inline-flex">
                      <FileSortSelector
                        {...sorter.value}
                        onSort={store.changeSort}
                      />
                    </div>
                    {paginated.value && (
                      <div class="hidden @[480px]:inline-flex">
                        <FilePageSizeSelector {...page.value} />
                      </div>
                    )}
                  </>
                )}
            <div class="hidden @[480px]:inline-flex">
              <FileViewType
                value={viewType.value}
                onUpdateValue={(e: 'list' | 'card') => viewType.value = e}
              />
            </div>
            <div class="@[480px]:hidden">
              <Button
                aria-label="更多操作"
                aria-expanded={moreOpen.value}
                aria-haspopup="dialog"
                variant="glass-floating"
                shape="circle"
                onClick={() => {
                  more.value = 'menu'
                  moreOpen.value = true
                }}
              >
                <Icon class="text-xl" name={I.MORE} />
              </Button>
            </div>
            <Dialog
              open={moreOpen.value}
              label="更多操作"
              inset={false}
              size="lg"
              onUpdate:open={value => moreOpen.value = value}
              onClosed={() => more.value = 'menu'}
            >
              {{
                default: () => (
                  <NavigationStack
                    fill
                    immersive
                    class="h-[min(32rem,calc(100dvh-1rem))] w-full"
                    title={moreTitle.value}
                    pageKey={more.value}
                    depth={more.value === 'menu' ? 0 : 1}
                    canGoBack={more.value !== 'menu'}
                    backLabel="返回更多操作"
                    closeLabel="关闭更多操作"
                    onBack={() => more.value = 'menu'}
                    onDismiss={() => moreOpen.value = false}
                  >
                    {renderMore()}
                  </NavigationStack>
                ),
                ...(more.value === 'tags'
                  ? {
                      actions: () => (
                        <>
                          <span class="text-base-content/50 w-full basis-full text-xs max-sm:[&~.ui-button]:basis-0">
                            {`已选 ${tagDraft.value.length} 个`}
                          </span>
                          <Button
                            data-cancel-tags=""
                            variant="glass-floating"
                            size="sm"
                            onClick={() => more.value = 'menu'}
                          >
                            取消
                          </Button>
                          <Button
                            data-apply-tags=""
                            color="primary"
                            variant="glass-floating"
                            size="sm"
                            onClick={() => {
                              store.changeTags(tagDraft.value)
                              moreOpen.value = false
                            }}
                          >
                            应用筛选
                          </Button>
                        </>
                      ),
                    }
                  : {}),
              }}
            </Dialog>
          </HeaderEnd>
        </Header>
      )
    }

    function renderFilters() {
      if (store.tagIds.length === 0 && !store.query.type)
        return

      return (
        <div
          class="flex gap-2 overflow-x-auto px-(--main-content-gutter) pb-2 whitespace-nowrap min-[480px]:hidden"
          aria-label="已应用筛选"
        >
          {store.tagIds.length > 0 && (
            <span class="bg-primary/10 text-primary inline-flex h-8 shrink-0 items-center rounded-full">
              <ResponsivePanel title="标签筛选">
                {{
                  target: (trigger: ResponsivePanelTrigger) => (
                    <button
                      {...trigger}
                      type="button"
                      aria-label={`编辑标签筛选，已选${store.tagIds.length}个`}
                      class="flex h-8 items-center gap-1.5 rounded-l-full pl-3 text-sm font-medium"
                    >
                      <Icon name={I.TAG} />
                      {`标签 ${store.tagIds.length}`}
                    </button>
                  ),
                  default: ({ close }: ResponsivePanelActions) => (
                    <TagFilterOptions
                      value={store.tagIds}
                      onApply={(ids) => {
                        store.changeTags(ids)
                        close()
                      }}
                      onCancel={close}
                      onManage={() => {
                        close()
                        router.push('/tags')
                      }}
                    />
                  ),
                }}
              </ResponsivePanel>
              <button
                type="button"
                aria-label="清除标签筛选"
                class="hover:bg-primary/10 flex size-8 items-center justify-center rounded-r-full"
                onClick={() => store.changeTags([])}
              >
                <Icon name={I.CLOSE} />
              </button>
            </span>
          )}

          {store.query.type && (
            <span class="bg-primary/10 text-primary inline-flex h-8 shrink-0 items-center rounded-full">
              <ResponsivePanel title="文件类型筛选">
                {{
                  target: (trigger: ResponsivePanelTrigger) => (
                    <button
                      {...trigger}
                      type="button"
                      aria-label={`编辑文件类型筛选，当前${filter.value.name}`}
                      class="flex h-8 items-center gap-1.5 rounded-l-full pl-3 text-sm font-medium"
                    >
                      <Icon name={filter.value.icon} />
                      {filter.value.name}
                    </button>
                  ),
                  default: ({ close }: ResponsivePanelActions) => (
                    <FilterOptions
                      value={store.query.type}
                      onFilter={(value) => {
                        store.changeType(value)
                        close()
                      }}
                    />
                  ),
                }}
              </ResponsivePanel>
              <button
                type="button"
                aria-label="清除文件类型筛选"
                class="hover:bg-primary/10 flex size-8 items-center justify-center rounded-r-full"
                onClick={() => store.changeType('')}
              >
                <Icon name={I.CLOSE} />
              </button>
            </span>
          )}
        </div>
      )
    }

    function renderList(dragging: boolean) {
      return (
        <FileList
          class="
            pt-2
            pb-20
            data-[view-type=card]:px-(--main-content-gutter)!
          "
          active={store.active}
          getScrollElement={props.getScrollElement}
          items={items.value}
          viewType={viewType.value}
          loading={store.loading}
          refreshing={store.refreshing}
          infinite={!paginated.value}
          hasMore={store.hasMore}
          loadingMore={store.loadingMore}
          loadMoreError={store.moreError}
          error={store.error ?? undefined}
          empty={!store.loading && store.total === 0}
          emptyDescription={filtered.value ? '没有符合条件的文件' : '暂无文件'}
          onLoadMore={store.loadMore}
        >
          {{
            ...(filtered.value && {
              emptyAction: () => (
                <Button variant="soft" onClick={store.clearFilters}>清除筛选</Button>
              ),
            }),
            item: ({ item, index }: { item: Share.Entity.FilesItem, index: number }) => (
              <FileItem
                class="data-[view-type=list]:px-(--main-content-gutter)"
                key={getFilesItemId(item)}
                index={index}
                setsize={items.value.length}
                viewType={viewType.value}
                selectMode={selectMode.value}
                keyword={store.isSearch || store.query.tags ? store.query.keyword : ''}
                cid={store.nav.cid}
                order={store.order}
                asc={store.asc}
                {...itemProps(item, dragging)}
                onPreview={() => preview(item)}
                onExtract={actions.extract}
              />
            ),
            overlay: () => (
              <ActionMenu
                aria-label="文件操作"
                groups={actions.groups}
                open={contextmenuShow.value}
                position={contextmenuPosition.value}
                onUpdate:open={open => contextmenuShow.value = open}
              />
            ),
          }}
        </FileList>
      )
    }

    const bottomMode = computed(() => {
      if (selectMode.value && store.selection.count > 0)
        return 'actions'
      if (paginated.value && !store.loading && store.pageCount > 1)
        return 'pagination'
      return null
    })

    function renderBottom() {
      return (
        <div class="drive-bottom-dock ui-z-elevated pointer-events-none fixed right-0 bottom-[var(--drive-bottom-gap)] left-(--sider-width) flex items-center justify-center">
          <FloatingDock contentKey={bottomMode.value}>
            {bottomMode.value === 'actions'
              ? <ActionBar groups={actions.groups} />
              : (
                  <Pagination
                    currentPage={store.query.page}
                    currentPageSize={store.query.size}
                    showSizeChanger={false}
                    total={store.total}
                    labels={PAGINATION_LABELS}
                    onCurrentPageChange={store.changePage}
                    onPageSizeChange={store.changeSize}
                  />
                )}
          </FloatingDock>
        </div>
      )
    }

    // cid 变化时退出选择模式（清空选中 + 复位 Shift 锚点）
    watch(() => store.nav.cid, () => {
      pathMenu.value = undefined
      exitSelectMode()
    })

    onBeforeMount(() => {
      if (store.active && store.route.query.offline_url)
        actions.cloudDownload(store.route.query.offline_url as string)
    })

    return () => (
      <DndMonitor>
        {{ default: ({ active }: { active: boolean }) => (
          <Main ref={mainRef} class="drive-page relative flex min-h-screen flex-col">
            <UploadDropzone
              class="flex min-h-screen flex-col"
              destination={uploads.location.value.value?.label}
              onFiles={dropFiles}
            >
              {renderHeader(store.active && active)}
              <ActionMenu
                aria-label="文件操作"
                groups={pathActions.groups}
                open={pathMenuShow.value}
                position={pathMenuPosition.value}
                onUpdate:open={open => pathMenuShow.value = open}
              />
              {renderFilters()}
              <section class="flex-1" aria-label="文件内容" onContextmenu={handleBlankContextmenu}>
                {renderList(store.active && active)}
              </section>
              <ActionMenu
                aria-label="目录操作"
                groups={blankActions}
                open={blankMenu.value !== undefined}
                position={blankMenu.value ?? { x: 0, y: 0 }}
                onUpdate:open={(open) => {
                  if (!open)
                    blankMenu.value = undefined
                }}
              />
              {renderBottom()}
            </UploadDropzone>
          </Main>
        ) }}
      </DndMonitor>
    )
  },
})

export default Drive
