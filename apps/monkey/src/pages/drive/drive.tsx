import type { Share } from '@115master/drive115'
import type { ActionMenuGroup, ResponsivePanelActions, ResponsivePanelTrigger } from '@115master/ui'
import type { PropType } from 'vue'
import { ActionMenu, Button, Dialog, DndMonitor, Empty, FloatingDock, Header, HeaderEnd, HeaderStart, NavigationStack, Pagination, Pill, ResponsivePanel, scrollbar, SelectionHeader, StatusFeedback, Tooltip } from '@115master/ui'
import { breakpointsTailwind, useBreakpoints, useMediaQuery } from '@vueuse/core'
import { computed, defineComponent, inject, onBeforeMount, onUnmounted, ref, shallowRef, Teleport, watch } from 'vue'
import { useRouter } from 'vue-router'
import { driveHistoryKey } from '@/app/driveHistory'
import { useSiderFileActions } from '@/app/DriveLayout'
import { useAppModal } from '@/app/modal'
import {
  ActionBar,
  FileFilterSelector,
  FileItem,
  FileList,
  FileNewFolderButton,
  FilePath,
  FileSortSelector,
  FileViewType,
  FILTER_OPTIONS,
  FilterOptions,
  Main,
  SORT_OPTIONS,
  SortOptions,
  TagFilterOptions,
  TagFilterSelector,
  useFilePreview,
  useFileSelection,
} from '@/components'
import { useFileBrowserDialog } from '@/components/FileBroswer/useFileBrowserDialog'
import FileName from '@/components/FileName'
import SearchPalette from '@/components/GlobalSearch/SearchPalette'
import LocationCapsule from '@/components/LocationCapsule/LocationCapsule'
import { SubtitlePreview } from '@/components/SubtitlePreview'
import UploadDropzone from '@/components/Uploads/UploadDropzone'
import { ALL_FILES_LABEL, PAGINATION_LABELS, PAGINATION_PAGE_SIZE_OPTIONS } from '@/constants'
import { useActressAvatar } from '@/hooks/useActressAvatar'
import { useDriveAction } from '@/hooks/useDriveAction'
import { useDriveFolderNames } from '@/hooks/useDriveFolderNames'
import { createSearch, useGlobalSearch } from '@/hooks/useGlobalSearch'
import { I, Icon } from '@/icons'
import { useDriveStore } from '@/store/driveList'
import { useShortcutStore } from '@/store/shortcutList'
import segmentedField from '@/styles/segmented-field.module.css'
import { dropped } from '@/uploads/entries'
import { uploads } from '@/uploads/runtime'
import { actionIcon } from '@/utils/action'
import { errorFeedback } from '@/utils/errorFeedback'
import { getFilesItemId, getFilesItemParent } from '@/utils/filesItem'
import { openFilesItem } from '@/utils/openFilesItem'
import { searchFilters, searchIssue } from '@/utils/searchFilters'
import { useDrivePageActions } from './useDrivePageActions'
import { usePathMenu } from './usePathMenu'
import { useDriveSubtitlePreview } from './useSubtitlePreview'
import './drive.css'

const COMPACT_ACTION_OVERFLOW = ['top', 'tag', 'shortcut', 'extract', 'improve', 'info']

const Drive = defineComponent({
  name: 'Drive',
  props: {
    getScrollElement: {
      type: Function as PropType<() => HTMLElement | undefined>,
      default: undefined,
    },
  },
  setup: (props) => {
    const router = useRouter()
    const history = inject(driveHistoryKey, undefined)
    const store = useDriveStore()
    const browser = useFileBrowserDialog()
    function createVisitUploadRefresh() {
      let runRefresh = store.active ? store.beginRefresh({ activeOnly: true }) : async () => false
      let knownBatches = new Set(uploads.tasks.value.map(task => task.batch))
      const arm = () => {
        runRefresh = store.beginRefresh({ activeOnly: true })
      }
      watch(() => store.active, () => {
        knownBatches = new Set(uploads.tasks.value.map(task => task.batch))
      }, { flush: 'sync' })
      watch(uploads.tasks, (tasks) => {
        if (!store.active)
          return
        const hasNewQueuedBatchForCurrentDir = tasks.some(
          task => !knownBatches.has(task.batch) && task.status === 'queued' && task.target === store.nav.cid,
        )
        knownBatches = new Set(tasks.map(task => task.batch))
        if (hasNewQueuedBatchForCurrentDir)
          arm()
      }, { flush: 'sync' })
      return { arm, capture: () => runRefresh }
    }
    const uploadRefresh = createVisitUploadRefresh()
    watch(() => store.active, (active) => {
      if (active)
        document.title = '115Master'
    }, { immediate: true })
    watch(() => [store.active, store.nav.area, store.nav.cid, store.isSearch, store.query.tags, store.path] as const, (_value, _previous, cleanup) => {
      if (!store.active)
        return
      uploads.location.current.value = store.nav.area === 'all' && !store.isSearch && !store.query.tags
        ? { cid: store.nav.cid, label: store.path[store.path.length - 1]?.cid === store.nav.cid ? store.path.map(item => item.name).join(' / ') : store.nav.cid === '0' ? ALL_FILES_LABEL : '当前目录' }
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
      uploads.location.selected.value = { cid: result.cid, label: result.path.map(item => item.name).join(' / ') || ALL_FILES_LABEL }
      return uploads.location.value.value
    }
    async function dropFiles(event: DragEvent) {
      if (!store.active || !event.dataTransfer?.types.includes('Files'))
        return
      event.preventDefault()
      if (uploads.scanning.value)
        return
      uploadRefresh.arm()
      uploads.open.value = true
      const pendingScan = uploads.scan(progress => dropped(event.dataTransfer!, progress))
        .then(
          entries => ({ ok: true as const, entries }),
          error => ({ ok: false as const, error }),
        )
      if (uploads.ready.value)
        uploads.error.value = ''
      try {
        const target = await uploadTarget()
        if (!target)
          return
        uploads.open.value = true
        const scan = await pendingScan
        if (!scan.ok)
          throw scan.error
        if (scan.entries)
          await uploads.enqueue(scan.entries, target.cid, target.label)
      }
      catch (error) { uploads.error.value = error instanceof Error ? error.message : String(error) }
    }
    let refresh: ReturnType<typeof setTimeout> | undefined
    const unsubscribe = uploads.onCompleted((cid) => {
      if (!store.active || cid !== store.nav.cid)
        return
      const update = uploadRefresh.capture()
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
    const search = useGlobalSearch(router)
    const inlineSearch = createSearch(router)
    watch([() => store.active, () => store.route.fullPath], () => inlineSearch.close())
    watch([
      () => store.active,
      () => store.route.path,
      () => store.query.keyword,
      () => JSON.stringify(searchFilters(store.route.query, store.nav.cid)),
    ], () => {
      if (store.active)
        inlineSearch.reset()
    }, { immediate: true })
    watch(search.show, (open) => {
      if (open)
        inlineSearch.close()
    })
    function editSearch(entry?: string) {
      inlineSearch.command.value = entry
      inlineSearch.show.value = true
    }
    const bp = useBreakpoints(breakpointsTailwind)
    const desktop = bp.greater('sm')
    const compact = useMediaQuery('(width < 40rem), ((pointer: coarse) and (height <= 30rem))')
    const short = useMediaQuery('(max-height: 500px)')
    const searchTooltip = computed(() => desktop.value ? `搜索 (${navigator.platform.includes('Mac') ? '⌘K' : 'Ctrl+K'})` : '搜索')
    const viewType = computed({
      get: () => store.viewType,
      set: (value: 'list' | 'card') => store.viewType = value,
    })
    const more = ref<'filter' | 'menu' | 'sort' | 'tags'>('menu')
    const moreOpen = ref(false)
    const tagDraft = ref<string[]>([])
    const moreTitle = computed(() => ({
      filter: '筛选',
      menu: '更多操作',
      sort: '排序',
      tags: '标签筛选',
    })[more.value])
    const items = computed(() => store.items)
    const isSearch = computed(() => store.nav.area === 'search')
    const locations = useDriveFolderNames(() => store.active && isSearch.value)
    watch(() => [store.active, isSearch.value, store.nav.cid] as const, () => {
      if (store.active && isSearch.value)
        locations.resolve(store.nav.cid)
    }, { immediate: true })
    const paginated = computed(() => store.mode === 'pagination')
    const path = computed(() => store.path)
    const icon = computed(() => {
      if (isSearch.value)
        return I.SEARCH
      if (store.query.tags)
        return I.TAG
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
    const { menu: pathMenu, open: openPathMenu, close: closePathMenu } = usePathMenu({ active: () => store.active, route: () => store.route.fullPath })
    const pathActions = useDrivePageActions(store, action, shortcuts, {
      values: () => pathMenu.value?.status === 'ready' ? [pathMenu.value.item] : [],
      parent: () => pathMenu.value?.parent ?? '0',
      previous: () => pathMenu.value?.previous,
      afterRemove: cid => router.push({ name: 'drive', params: { cid: cid === '0' ? '' : cid } }),
    })
    const pathMenuShow = computed({
      get: () => pathMenu.value !== undefined,
      set: (open) => {
        if (!open)
          closePathMenu()
      },
    })
    const pathMenuPosition = computed(() => pathMenu.value ?? { x: 0, y: 0 })
    const pathMenuGroups = computed<ActionMenuGroup[]>(() => pathMenu.value?.status === 'ready'
      ? pathActions.menuGroups
      : [[{
          id: 'path-status',
          label: pathMenu.value?.status === 'error' ? '读取失败，请重新右键重试' : '正在读取文件夹信息…',
          disabled: true,
          onSelect: () => {},
        }]])

    function handleClickPath(cid: string) {
      if (isSearch.value)
        return
      router.push({ name: 'drive', params: { cid: cid === '0' ? '' : cid } })
    }

    function handlePathContextmenu(item: Share.Entity.PathItem, event: MouseEvent) {
      const index = path.value.findIndex(path => path.cid === item.cid)
      if (index <= 0) {
        closePathMenu()
        return
      }
      event.preventDefault()
      const parent = path.value[index - 1]?.cid ?? item.pid
      void openPathMenu({
        cid: item.cid,
        parent,
        previous: path.value[index - 2]?.cid,
        x: event.clientX,
        y: event.clientY,
      })
    }

    const mainRef = ref<{ el: HTMLElement | undefined } | null>(null)

    const { preview } = useFilePreview({
      get listData() { return items.value },
      get active() { return store.active },
      createSource: item => store.createImagePreviewSource(item),
    })
    const subtitlePreview = useDriveSubtitlePreview({
      items: () => items.value,
      active: () => store.active,
    })

    function openItem(item: Share.Entity.FilesItem) {
      return openFilesItem(item, {
        router,
        alert: opts => modal.alert(opts),
        onPreview: preview,
        onSubtitlePreview: subtitlePreview.open,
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
      closePathMenu()
      blankMenu.value = { x: event.clientX, y: event.clientY }
    }

    watch([contextmenuShow, pathMenuShow, () => store.route.fullPath], () => {
      blankMenu.value = undefined
    }, { flush: 'sync' })
    watch(() => store.active, (active) => {
      if (active)
        return
      contextmenuShow.value = false
      closePathMenu()
      blankMenu.value = undefined
      moreOpen.value = false
      clearTimeout(refresh)
    }, { flush: 'sync' })

    function handleDragMove(cid: string, originItems: Share.Entity.FilesItem[]) {
      return actions.dragMove(cid, originItems, exitSelectMode)
    }

    useSiderFileActions({
      move: handleDragMove,
      addTag: (tagId, files) => action.addTag(files, tagId),
    }, () => store.active)

    const sorter = computed(() => ({
      asc: store.asc ?? 0,
      fc_mix: store.fc_mix ?? 0,
      order: store.order ?? 'user_ptime',
    }))
    const filter = computed(() => FILTER_OPTIONS.find(option => option.value === store.query.type) ?? FILTER_OPTIONS[0]!)
    const directoryStar = computed(() => store.nav.area === 'all' && store.query.star === '1')
    const filterSummary = computed(() => directoryStar.value ? `${filter.value.name}、仅星标` : filter.value.name)
    const starOptions = computed(() => ({
      showStar: store.nav.area === 'all',
      star: directoryStar.value,
      starDisabled: store.tagIds.length > 0,
      onStar: store.changeStar,
    }))
    const onlyStar = computed(() => directoryStar.value && !store.query.type && !store.query.suffix && !store.query.date && !store.tagIds.length)
    const filtered = computed(() => Boolean(store.query.type || store.query.suffix || store.query.date || store.query.star) || store.tagIds.length > 0)
    const conditions = computed(() => ([
      { key: 'type', active: !!store.query.type, label: `类型：${filter.value.name}`, text: filter.value.name, icon: filter.value.icon, command: '@type:' },
      { key: 'tags', active: store.tagIds.length > 0, label: `标签：${store.tagNames.join('、')}`, text: store.tagNames.join('、'), icon: I.TAG, command: '#' },
      { key: 'suffix', active: !!store.query.suffix, label: `扩展名：.${store.query.suffix}`, text: `.${store.query.suffix}`, icon: I.DOCUMENT, command: '@ext:' },
      { key: 'date', active: !!store.query.date, label: `创建日期：${store.query.date}`, text: `创建于 ${store.query.date}`, icon: I.SORT_CREATED, command: '@date:' },
      { key: 'star', active: store.query.star === '1', label: '星标筛选', text: '仅星标', icon: I.STAR, command: '@' },
    ] as const).filter(item => item.active))
    const issue = computed(() => isSearch.value ? searchIssue({ ...store.query, star: store.query.star === '1' }) : '')
    const directory = computed(() => locations.folders.get(store.nav.cid)?.name ?? `目录 ${store.nav.cid}`)
    const scope = computed(() => store.nav.cid === '0' ? ALL_FILES_LABEL : `${directory.value}（含子目录）`)
    const summary = computed(() => {
      if (issue.value)
        return '请调整搜索条件'
      if (store.loading)
        return '正在搜索…'
      if (store.error)
        return '搜索未完成'
      if (store.refreshing)
        return '正在更新…'
      if (paginated.value && store.total > 0) {
        const start = (store.query.page - 1) * store.query.size + 1
        const end = Math.min(start + items.value.length - 1, store.total)
        return `${start.toLocaleString()}–${end.toLocaleString()} / 共 ${store.total.toLocaleString()} 项`
      }
      return `${store.total.toLocaleString()} 项结果`
    })

    function clearSearch(key?: Parameters<typeof store.clearFilters>[0]) {
      const defaults = searchFilters({}, store.nav.cid)
      const filters = key ? { ...searchFilters(store.route.query, store.nav.cid), [key]: defaults[key] } : defaults
      if (searchIssue({ ...filters, keyword: store.query.keyword, tags: filters.tags.join(',') })) {
        inlineSearch.open()
        inlineSearch.filters.value = filters
        return
      }
      void store.clearFilters(key)
    }
    const sort = computed(() => SORT_OPTIONS.find(option => (
      option.order === sorter.value.order && option.asc === sorter.value.asc
    )) ?? SORT_OPTIONS[0]!)

    function renderMore() {
      if (more.value === 'tags') {
        return (
          <div class="drive-tag-filter -mx-5 -mt-4 pb-24">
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
              {...starOptions.value}
              value={store.query.type}
              onFilter={(value) => {
                store.changeType(value)
                more.value = 'menu'
              }}
            />
          </div>
        )
      }

      return (
        <section
          class="w-full"
          role="group"
          aria-label="更多操作设置"
        >
          {isSearch.value && (
            <button
              type="button"
              aria-label={`排序，当前${sort.value.name}`}
              class="hover:bg-base-content/5 flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left"
              onClick={() => more.value = 'sort'}
            >
              <Icon class="ui-text-muted text-lg" name={I.SORT} aria-hidden="true" />
              <span class="flex-1 text-sm">排序</span>
              <span class="ui-text-muted text-sm">{sort.value.name}</span>
              <Icon class="ui-text-muted" name={I.RIGHT} aria-hidden="true" />
            </button>
          )}
          {!isSearch.value && (
            <div class="bg-base-content/5 overflow-hidden rounded-xl">
              <button
                type="button"
                aria-disabled={directoryStar.value}
                aria-label={directoryStar.value ? '标签筛选，关闭星标筛选后可用' : `标签筛选，${store.tagIds.length > 0 ? `已选${store.tagIds.length}个` : '未选择'}`}
                class="hover:bg-base-content/5 flex min-h-12 w-full items-center gap-3 px-3 text-left"
                onClick={() => {
                  if (directoryStar.value)
                    return
                  tagDraft.value = [...store.tagIds]
                  more.value = 'tags'
                }}
              >
                <Icon class="text-base-content/70 text-lg" name={I.TAG} />
                <span class="flex-1 text-sm">
                  标签筛选
                  {directoryStar.value && <span class="ui-text-muted mt-1 block text-xs">关闭星标筛选后可用</span>}
                </span>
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
                <Icon class="text-base-content/70 text-lg" name={I.SORT} />
                <span class="flex-1 text-sm">排序</span>
                <span class="text-base-content/50 text-sm">{sort.value.name}</span>
                <Icon class="text-base-content/40" name={I.RIGHT} />
              </button>
              <div class="border-base-content/10 mx-3 border-t" />
              <button
                type="button"
                aria-label={`筛选，当前${filterSummary.value}`}
                class="hover:bg-base-content/5 flex min-h-12 w-full items-center gap-3 px-3 text-left"
                onClick={() => more.value = 'filter'}
              >
                <Icon class="text-base-content/70 text-lg" name={store.query.type ? filter.value.icon : I.FILTER} />
                <span class="flex-1 text-sm">筛选</span>
                <span class="ui-text-muted text-sm">{filterSummary.value}</span>
                <Icon class="text-base-content/40" name={I.RIGHT} />
              </button>
            </div>
          )}

          {!isSearch.value && (
            <div class="bg-base-content/5 mt-3 flex min-h-14 items-center gap-3 rounded-xl px-3">
              <span class="text-sm">布局</span>
              <div
                class={[segmentedField.track, 'ml-auto grid grid-cols-2 rounded-lg p-1']}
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
                    class={[segmentedField.option, 'flex min-h-9 min-w-16 items-center justify-center gap-1.5 rounded-md px-2 text-sm']}
                    onClick={() => viewType.value = option.value}
                  >
                    <Icon name={option.icon} aria-hidden="true" />
                    {option.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      )
    }

    function renderMoreDialog() {
      return (
        <Dialog
          open={moreOpen.value}
          label="更多操作"
          inset={false}
          size={isSearch.value ? 'md' : 'lg'}
          onUpdate:open={value => moreOpen.value = value}
          onClosed={() => more.value = 'menu'}
        >
          {{
            default: () => (
              <NavigationStack
                fill={!isSearch.value || more.value === 'tags'}
                immersive={!isSearch.value || more.value === 'tags'}
                class={isSearch.value && more.value !== 'tags' ? 'max-h-[calc(100dvh-1rem)] w-full' : 'h-[min(32rem,calc(100dvh-1rem))] w-full'}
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
                        variant="ghost"
                        size="sm"
                        onClick={() => more.value = 'menu'}
                      >
                        取消
                      </Button>
                      <Button
                        data-apply-tags=""
                        color="primary"
                        variant="solid"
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
      )
    }

    function renderMoreTarget() {
      return (
        <Button
          aria-label="更多操作"
          aria-expanded={moreOpen.value}
          aria-haspopup="dialog"
          variant="ghost"
          shape="circle"
          class={isSearch.value ? 'size-10' : 'size-11 sm:size-10'}
          onClick={() => {
            more.value = 'menu'
            moreOpen.value = true
          }}
        >
          <Icon class="text-xl" name={I.MORE} />
        </Button>
      )
    }

    function renderSearchHeader() {
      return (
        <Header class="drive-header">
          <div class="flex w-full min-w-0 flex-col gap-2">
            <div class="drive-search-bar">
              <div class="drive-search-title flex min-w-0 items-center gap-2">
                {history?.canBack.value && (
                  <Button
                    aria-label="返回上一页"
                    variant="ghost"
                    shape="circle"
                    class="size-10 shrink-0"
                    onClick={() => history.back()}
                  >
                    <Icon name={I.LEFT} size="sm" aria-hidden="true" />
                  </Button>
                )}
                <h1 class="text-base font-medium whitespace-nowrap">搜索</h1>
              </div>
              <div class="drive-search-input min-w-0">
                <SearchPalette inline active={store.active} search={inlineSearch} />
              </div>
              <div class="drive-search-actions flex items-center justify-end gap-2">
                {selectMode.value
                  ? (
                      <div class="flex items-center gap-1">
                        <Button variant="soft" class="rounded-full text-sm whitespace-nowrap" aria-label="退出多选" onClick={exitSelectMode}>
                          <Icon name={I.CLOSE} size="xs" aria-hidden="true" />
                          {`已选 ${store.selection.count} 项`}
                        </Button>
                        <Button variant="ghost" shape="circle" aria-label={allSelected.value ? '取消全选' : '全选'} onClick={() => allSelected.value ? exitSelectMode() : selectAll()}>
                          <Icon name={I.SELECT_ALL} aria-hidden="true" />
                        </Button>
                      </div>
                    )
                  : (
                      <>
                        <div class="shrink-0">
                          <FileViewType variant="ghost" value={viewType.value} onUpdateValue={(value: 'list' | 'card') => viewType.value = value} />
                        </div>
                        {renderMoreTarget()}
                      </>
                    )}
              </div>
            </div>
            <div class="drive-search-conditions flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1" aria-label="搜索条件">
              <Button
                aria-label={conditions.value.length ? `筛选，已应用 ${conditions.value.length} 项` : '筛选'}
                variant="ghost"
                size="sm"
                class="min-h-11 shrink-0 gap-1.5 px-3 text-xs font-normal sm:min-h-8"
                onClick={() => editSearch('@')}
              >
                <Icon name={I.FILTER} size="xs" aria-hidden="true" />
                筛选
                {conditions.value.length > 0 && <span class="ui-text-muted tabular-nums">{conditions.value.length}</span>}
              </Button>
              <Button
                aria-label={`修改搜索范围：${scope.value}`}
                title={store.nav.cid === '0' ? scope.value : `${locations.folders.get(store.nav.cid)?.path ?? directory.value}（含子目录）`}
                variant="ghost"
                size="sm"
                class="min-h-11 min-w-0 shrink gap-1.5 px-2 text-xs font-normal sm:min-h-8"
                onClick={() => editSearch('@scope:')}
              >
                <Icon name={store.nav.cid === '0' ? I.ALL_FILE : I.FILE_FOLDER} size="xs" class="ui-text-muted shrink-0" aria-hidden="true" />
                <span class="flex min-w-0 items-center">
                  {store.nav.cid === '0'
                    ? ALL_FILES_LABEL
                    : (
                        <>
                          <FileName name={directory.value} directory title={false} />
                          <span class="hidden shrink-0 @[880px]:inline">及子目录</span>
                        </>
                      )}
                </span>
                <Icon name={I.EXPAND} size="xs" class="ui-text-muted shrink-0" aria-hidden="true" />
              </Button>
              {conditions.value.length > 0 && (
                <div role="group" aria-label="已应用筛选" class={[...scrollbar('xs'), 'drive-search-chips order-last flex w-full min-w-0 items-center gap-1 overflow-x-auto overscroll-x-contain whitespace-nowrap @[880px]:order-none @[880px]:w-auto @[880px]:flex-1']}>
                  {conditions.value.map(item => (
                    <span key={item.key} class="group/filter relative inline-flex shrink-0 py-1 pr-3 max-sm:pr-8 pointer-coarse:pr-8">
                      <Button
                        aria-label={`编辑${item.label}`}
                        title={item.label}
                        variant="ghost"
                        size="sm"
                        class="h-11 max-w-48 min-w-0 gap-1.5 px-2 text-xs font-normal sm:h-8"
                        onClick={() => editSearch(item.command)}
                      >
                        <Icon name={item.icon} size="xs" class="ui-text-muted shrink-0" aria-hidden="true" />
                        <span class="truncate">{item.text}</span>
                      </Button>
                      <Tooltip content={`移除${item.label}`}>
                        <Button
                          aria-label={`移除${item.label}`}
                          variant="ghost"
                          size="xs"
                          shape="circle"
                          class="ui-text-muted pointer-events-none absolute top-0 right-0 size-5 min-h-5 opacity-0 shadow-none group-focus-within/filter:pointer-events-auto group-focus-within/filter:opacity-100 group-hover/filter:pointer-events-auto group-hover/filter:opacity-100 max-sm:size-11 pointer-coarse:pointer-events-auto pointer-coarse:size-11 pointer-coarse:opacity-100"
                          onClick={() => clearSearch(item.key)}
                        >
                          <span class="bg-base-200 absolute top-0 right-0 flex size-5 items-center justify-center rounded-full">
                            <Icon name={I.CLOSE} size="xs" aria-hidden="true" />
                          </span>
                        </Button>
                      </Tooltip>
                    </span>
                  ))}
                  <Button variant="ghost" size="sm" class="ui-text-muted min-h-11 shrink-0 gap-1.5 px-2 text-xs font-normal sm:min-h-8" onClick={() => clearSearch()}>
                    <Icon name={I.RESET} size="xs" aria-hidden="true" />
                    清除筛选
                  </Button>
                </div>
              )}
              <span role="status" aria-label="搜索状态" aria-live="polite" class="drive-search-status ui-text-muted ml-auto inline-flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap tabular-nums">
                {(store.loading || store.refreshing) && <span class="loading loading-spinner size-3" aria-hidden="true" />}
                {summary.value}
              </span>
            </div>
          </div>
        </Header>
      )
    }

    function renderHeaderStart(dragging: boolean, showRefresh = false) {
      const refresh = showRefresh
        ? () => (
            <Tooltip content="刷新">
              <Button aria-label="刷新" variant="ghost" size="sm" shape="circle" class="enabled:ui-text-muted enabled:hover:text-base-content enabled:focus-visible:text-base-content" disabled={store.loading || store.refreshing} onClick={() => void store.refresh()}>
                <Icon size="sm" name={I.RESTART} aria-hidden="true" />
              </Button>
            </Tooltip>
          )
        : undefined
      return (
        icon.value === I.STAR
          ? (
              <LocationCapsule v-slots={{ actions: refresh }}>
                <div class="flex min-h-8 min-w-0 items-center gap-2 pr-1.5 pl-2 pointer-coarse:pr-0">
                  <Icon name={I.STAR} size="md" class="ui-text-muted shrink-0" aria-hidden="true" />
                  <h1 class="truncate text-sm font-medium">星标</h1>
                </div>
              </LocationCapsule>
            )
          : (
              <FilePath
                capsule
                variant="ghost"
                path={path.value}
                icon={icon.value}
                avatar={avatar.value}
                parent={parent.value}
                showParent={parent.value !== undefined}
                flushRoot
                dragging={dragging}
                onDragMove={handleDragMove}
                onItemContextmenu={handlePathContextmenu}
                onNavigate={handleClickPath}
                v-slots={{ actions: refresh }}
              />
            )
      )
    }

    function renderSearchButton(floating = false) {
      return (
        <Tooltip content={searchTooltip.value} placement={floating ? 'left' : undefined}>
          <Button aria-label="搜索" variant="ghost" size={floating ? 'lg' : undefined} shape="circle" onClick={search.open}>
            <Icon class="text-xl" name={I.SEARCH} />
          </Button>
        </Tooltip>
      )
    }

    function renderCompactActions() {
      return (
        <>
          <Pill as="div" variant="floating" size="lg" class="drive-compact-search ui-z-fab fixed p-0">
            {renderSearchButton(true)}
          </Pill>
          <Pill as="div" variant="floating" size="lg" class="ui-z-fab fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] left-[max(1rem,env(safe-area-inset-left))] p-0">
            <FileNewFolderButton variant="ghost" size="lg" onClick={actions.newFolder} />
          </Pill>
        </>
      )
    }

    function renderHeader(dragging: boolean) {
      if (isSearch.value)
        return renderSearchHeader()
      const preserveFolderDropTargets = dragging
      if (selectMode.value && !preserveFolderDropTargets) {
        return (
          <SelectionHeader
            class="drive-header"
            align="end"
            count={store.selection.count}
            countLabel="项"
            exitLabel="退出多选"
            onExit={exitSelectMode}
            allSelected={allSelected.value}
            selectAllLabel="全选"
            onSelectAll={selectAll}
            v-slots={{
              start: () => renderHeaderStart(false),
              exitIcon: () => <Icon name={I.CLOSE} size="xs" aria-hidden="true" />,
              selectAllIcon: () => <Icon name={I.SELECT_ALL} aria-hidden="true" />,
            }}
          />
        )
      }
      return (
        <Header class="drive-header">
          <HeaderStart>
            {renderHeaderStart(dragging, true)}
          </HeaderStart>
          <HeaderEnd class="ml-auto">
            {compact.value
              ? renderMoreTarget()
              : (
                  <>
                    {renderSearchButton()}
                    <div class="inline-flex">
                      <FileNewFolderButton variant="ghost" onClick={actions.newFolder} />
                    </div>
                    <div class="hidden @[480px]:inline-flex">
                      <TagFilterSelector disabledReason={directoryStar.value ? '关闭星标筛选后可用' : ''} variant="ghost" value={store.tagIds} onApply={store.changeTags} onManage={() => router.push('/tags')} />
                    </div>
                    <div class="hidden @[480px]:inline-flex">
                      <FileFilterSelector {...starOptions.value} variant="ghost" value={store.query.type} onFilter={store.changeType} />
                    </div>
                    <div class="hidden @[480px]:inline-flex">
                      <FileSortSelector {...sorter.value} variant="ghost" onSort={store.changeSort} />
                    </div>
                    <div class="hidden @[480px]:inline-flex">
                      <FileViewType variant="ghost" value={viewType.value} onUpdateValue={(value: 'list' | 'card') => viewType.value = value} />
                    </div>
                    <div class="@[480px]:hidden">{renderMoreTarget()}</div>
                  </>
                )}
          </HeaderEnd>
        </Header>
      )
    }

    function renderFilters() {
      if (isSearch.value)
        return
      if (store.tagIds.length === 0 && !store.query.type && !directoryStar.value)
        return

      return (
        <div
          class="flex gap-2 overflow-x-auto px-(--main-content-gutter) pb-2 whitespace-nowrap min-[480px]:hidden"
          aria-label="已应用筛选"
        >
          {directoryStar.value && (
            <span class="bg-primary/10 text-base-content inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full pl-3 text-sm font-medium">
              <Icon name={I.STAR} class="text-primary" aria-hidden="true" />
              仅星标
              <button
                type="button"
                aria-label="清除星标筛选"
                class="hover:bg-primary/10 flex size-8 items-center justify-center rounded-r-full"
                onClick={() => store.changeStar(false)}
              >
                <Icon name={I.CLOSE} aria-hidden="true" />
              </button>
            </span>
          )}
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
              <ResponsivePanel title="筛选">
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
                      {...starOptions.value}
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

    function renderDirectoryError({ error }: { error: Error | string }) {
      const feedback = errorFeedback(error)
      return (
        <div class="flex max-w-lg flex-col items-center gap-4 text-center">
          <StatusFeedback status="error" size="sm" padded={false} message="暂时无法加载文件，请稍后重试" />
          <Button color="primary" size="sm" class="min-h-11 sm:min-h-8" disabled={store.loading || store.refreshing} loading={store.loading || store.refreshing} onClick={() => void store.refresh()}>重试</Button>
          <Button
            variant="link"
            size="xs"
            class="ui-text-muted min-h-11 font-normal sm:min-h-8"
            onClick={() => modal.alert({ title: '错误详情', content: feedback.message })}
          >
            技术详情
          </Button>
        </div>
      )
    }

    function renderDirectoryEmptyActions() {
      if (filtered.value) {
        return <Button variant="soft" onClick={() => onlyStar.value ? store.changeStar(false) : store.clearFilters()}>{onlyStar.value ? '清除星标筛选' : '清除筛选'}</Button>
      }
      if (store.nav.area !== 'all')
        return
      return (
        <div class="flex flex-col items-center gap-4">
          <p class="ui-text-muted text-center text-sm">拖入文件即可上传，或先新建文件夹</p>
          <Button color="primary" size="sm" class="min-h-11 sm:min-h-8" onClick={actions.newFolder}>新建文件夹</Button>
        </div>
      )
    }

    function renderSearchRecovery() {
      const feedback = store.error ? errorFeedback(store.error) : undefined
      return (
        <div class="drive-search-recovery flex flex-1 flex-col items-center justify-center gap-4 px-(--main-content-gutter) pt-6 pb-[max(4rem,env(safe-area-inset-bottom))] sm:pb-20">
          {store.error
            ? (
                <>
                  <StatusFeedback
                    status={issue.value ? 'info' : 'error'}
                    size={short.value ? 'xs' : 'sm'}
                    padded={false}
                    class="max-w-lg wrap-anywhere"
                    message={issue.value || (store.error instanceof Error ? store.error.message : String(store.error))}
                  />
                  <div class="flex flex-col items-center gap-2">
                    <div class="flex flex-wrap justify-center gap-2">
                      {!issue.value && <Button color="primary" size="sm" class="min-h-11 sm:min-h-8" onClick={() => { void store.refresh() }}>重试搜索</Button>}
                      <Button variant="soft" size="sm" class="min-h-11 sm:min-h-8" onClick={() => editSearch()}>修改搜索条件</Button>
                    </div>
                    {!issue.value && feedback?.onDetail && <Button variant="link" size="xs" class="ui-text-muted min-h-11 font-normal sm:min-h-8" onClick={feedback.onDetail}>{feedback.detailLabel}</Button>}
                  </div>
                </>
              )
            : (
                <Empty description="没有找到匹配的文件" size="lg" showImage={!short.value} class="max-w-lg p-0">
                  {{
                    icon: () => <Icon name={I.SEARCH} aria-hidden="true" />,
                    default: () => (
                      <div class="flex flex-col items-center gap-4">
                        <p class="ui-text-muted text-center text-sm">{filtered.value ? '减少筛选条件，或换个关键词试试' : '换个关键词，或检查文件名是否正确'}</p>
                        <div class="flex flex-wrap justify-center gap-2">
                          <Button variant="soft" size="sm" class="min-h-11 sm:min-h-8" onClick={() => editSearch()}>修改搜索条件</Button>
                          {store.nav.cid !== '0' && (
                            <Button variant="ghost" size="sm" class="min-h-11 sm:min-h-8" onClick={() => router.push({ name: 'drive', params: { area: 'search', cid: '0' }, query: { ...store.route.query, page: undefined } })}>搜索全部文件</Button>
                          )}
                        </div>
                      </div>
                    ),
                  }}
                </Empty>
              )}
        </div>
      )
    }

    function renderList(dragging: boolean) {
      const searchRecovery = isSearch.value && (store.error || (!store.loading && store.total === 0))
      return (
        <FileList
          class={searchRecovery ? 'flex min-h-0! flex-1 flex-col' : 'pt-2 pb-20 data-[view-type=card]:px-(--main-content-gutter)!'}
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
          emptyDescription={onlyStar.value ? '当前目录暂无星标文件' : filtered.value ? '没有符合条件的文件' : '暂无文件'}
          onLoadMore={store.loadMore}
        >
          {{
            feedback: isSearch.value ? renderSearchRecovery : undefined,
            error: !isSearch.value ? renderDirectoryError : undefined,
            emptyAction: !isSearch.value ? renderDirectoryEmptyActions : undefined,
            item: ({ item, index }: { item: Share.Entity.FilesItem, index: number }) => (
              <FileItem
                class="data-[view-type=list]:px-(--main-content-gutter)"
                key={getFilesItemId(item)}
                index={index}
                setsize={items.value.length}
                viewType={viewType.value}
                selectMode={selectMode.value}
                keyword={store.isSearch || store.query.tags ? store.query.keyword : ''}
                search={isSearch.value}
                location={locations.folders.get(getFilesItemParent(item))}
                onVisible={() => locations.resolve(getFilesItemParent(item))}
                cid={store.nav.cid}
                order={store.order}
                asc={store.asc}
                {...itemProps(item, dragging)}
                onRename={store.active ? actions.renameItem : undefined}
                onPreview={() => preview(item)}
                onSubtitlePreview={subtitlePreview.open}
                onExtract={actions.extract}
              />
            ),
            overlay: () => (
              <ActionMenu
                aria-label="文件操作"
                groups={actions.menuGroups}
                open={contextmenuShow.value}
                position={contextmenuPosition.value}
                onUpdate:open={open => contextmenuShow.value = open}
              />
            ),
          }}
        </FileList>
      )
    }

    const paginationState = computed((previous: { key: string, total: number } | undefined) => {
      const { page: _page, size: _size, ...filters } = store.query
      const key = JSON.stringify([store.nav.area, store.nav.cid, store.mode, filters])
      return {
        key,
        total: store.loading && previous?.key === key ? previous.total : store.total,
      }
    })
    const bottomMode = computed(() => {
      if (selectMode.value && store.selection.count > 0)
        return 'actions'
      if (paginated.value && paginationState.value.total > 0)
        return 'pagination'
      return null
    })

    function renderBottom() {
      return (
        <div
          class="drive-bottom-dock ui-z-elevated pointer-events-none fixed right-0 bottom-[var(--drive-bottom-gap)] left-(--sider-width) flex items-center justify-center"
          data-app-drive-bottom={bottomMode.value ?? undefined}
        >
          <FloatingDock contentKey={bottomMode.value}>
            {bottomMode.value === 'actions'
              ? (
                  <ActionBar
                    groups={actions.groups}
                    overflowIds={compact.value ? COMPACT_ACTION_OVERFLOW : undefined}
                    variant="solid"
                    class="max-w-[var(--drive-dock-width)]!"
                  />
                )
              : (
                  <Pagination
                    class="max-w-[var(--drive-dock-width)]"
                    currentPage={store.query.page}
                    currentPageSize={store.query.size}
                    total={paginationState.value.total}
                    labels={PAGINATION_LABELS}
                    pageSizeOptions={PAGINATION_PAGE_SIZE_OPTIONS}
                    onCurrentPageChange={store.changePage}
                    onCurrentPageSizeChange={store.changeSize}
                  />
                )}
          </FloatingDock>
        </div>
      )
    }

    watch(() => store.nav.cid, () => {
      closePathMenu()
      exitSelectMode()
    })

    onBeforeMount(() => {
      if (store.active && store.route.query.offline_url)
        actions.cloudDownload(store.route.query.offline_url as string)
    })

    return () => (
      <DndMonitor>
        {{ default: ({ active }: { active: boolean }) => (
          <Main ref={mainRef} class="drive-page relative flex min-h-dvh flex-col" data-app-drive-subtitle={subtitlePreview.previewId.value ? '' : undefined}>
            <UploadDropzone
              class="flex min-h-dvh flex-col"
              prompt="松开上传"
              onFiles={dropFiles}
            >
              {renderHeader(store.active && active)}
              {store.active && compact.value && !isSearch.value && (!selectMode.value || active) && renderCompactActions()}
              {renderMoreDialog()}
              <ActionMenu
                aria-label="文件操作"
                groups={pathMenuGroups.value}
                open={pathMenuShow.value}
                position={pathMenuPosition.value}
                onUpdate:open={open => pathMenuShow.value = open}
              />
              {renderFilters()}
              <section class="flex flex-1 flex-col" aria-label="文件内容" aria-busy={store.loading || store.refreshing} onContextmenu={handleBlankContextmenu}>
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
            {subtitlePreview.previewId.value && (
              <Teleport to="body">
                <div class="drive-subtitle-preview ui-z-sheet" data-app-subtitle-preview>
                  <SubtitlePreview
                    items={subtitlePreview.items.value}
                    previewId={subtitlePreview.previewId.value}
                    load={subtitlePreview.load}
                    onClose={() => subtitlePreview.close()}
                  />
                </div>
              </Teleport>
            )}
          </Main>
        ) }}
      </DndMonitor>
    )
  },
})

export default Drive
