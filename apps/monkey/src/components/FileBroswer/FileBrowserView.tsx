import type { Share } from '@115master/drive115'
import type { ActionMenuGroup, InputHandle } from '@115master/ui'
import type { ComponentPublicInstance, PropType, Ref } from 'vue'
import type { LocationCatalog } from './locations/locationCatalog'
import type { FileBrowserRuntime } from './runtime'
import type { DriveView } from '@/components/FileViewType/driveViews'
import type { DriveListMode } from '@/hooks/useDriveListMode'
import type { HistoryNav, NavSource } from '@/hooks/useDriveNav/types'
import {
  ActionMenu,
  ActionRow,
  Button,
  DialogHeader,
  DrawerBackButton,
  DrawerCloseButton,
  DrawerHeader,
  DrawerHeaderStart,
  DrawerTitle,
  FieldGroup,
  FieldRow,
  formatError,
  Input,
  PanelScrollArea,
  scrollbar,
  SegmentedControl,
  StatusFeedback,
  Tooltip,
} from '@115master/ui'
import { watchDebounced } from '@vueuse/core'
import { computed, defineComponent, nextTick, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { useAppModal } from '@/app/modalContext'
import FileItem from '@/components/FileItem/FileItem'
import FileItemThumbnail from '@/components/FileItem/FileItemThumbnail'
import FileList from '@/components/FileList/FileList'
import FileNewFolderButton from '@/components/FileNewFolderButton/FileNewFolderButton'
import FilePath from '@/components/FilePath/FilePath'
import { FileSortSelector, SORT_OPTIONS, SortOptions } from '@/components/FileSortSelector'
import DriveLayoutMenu from '@/components/FileViewType/DriveLayoutMenu'
import { DRIVE_VIEWS } from '@/components/FileViewType/driveViews'
import { useActivePreference } from '@/hooks/useActivePreference'
import { useDriveListCore } from '@/hooks/useDriveList/core'
import { useFixedHeaderHeight } from '@/hooks/useFixedHeaderHeight'
import { useLockFn } from '@/hooks/useLockFn'
import { I, Icon } from '@/icons'
import { actionIcon } from '@/utils/action'
import { getFilesItemId } from '@/utils/filesItem'
import { canPickFile } from './fileSelection'
import FileBrowserLocations from './locations/FileBrowserLocations'

type ThumbnailProps = InstanceType<typeof FileItemThumbnail>['$props']
type Navigation = NavSource & Pick<HistoryNav, 'push' | 'returnTo'>

/** 单次目录访问：持有自己的列表、搜索、布局和滚动容器。 */
const FileBrowserView = defineComponent({
  name: 'FileBrowserView',
  props: {
    title: {
      type: String,
      required: true,
    },
    cid: {
      type: Object as () => Ref<string>,
      required: true,
    },
    page: {
      type: Object as () => Ref<number>,
      required: false,
    },
    size: {
      type: Object as () => Ref<number>,
      required: false,
    },
    mode: {
      type: Object as PropType<Ref<DriveListMode>>,
      required: true,
    },
    total: {
      type: Object as () => Ref<number>,
      required: false,
    },
    keyword: {
      type: Object as PropType<Ref<string>>,
      required: true,
    },
    keywordInput: {
      type: Object as PropType<Ref<string>>,
      required: true,
    },
    currentPathRef: {
      type: Object as () => Ref<Partial<Share.Entity.PathItem>[] | null>,
      required: false,
    },
    nav: {
      type: Object as PropType<Navigation>,
      required: true,
    },
    active: {
      type: Boolean,
      default: true,
    },
    refresh: {
      type: Number,
      default: 0,
    },
    locations: {
      type: Object as PropType<LocationCatalog>,
      required: true,
    },
    locationAvatars: {
      type: Object as PropType<Readonly<Ref<Readonly<Record<string, string | undefined>>>>>,
      required: true,
    },
    runtime: {
      type: Object as PropType<FileBrowserRuntime>,
      required: true,
    },
    onOpenLocation: {
      type: Function as PropType<(cid: string) => void>,
      required: true,
    },
    isMobile: Boolean,
    emptyTitle: String,
    fileExtensions: Array as PropType<readonly string[]>,
    onPickFile: Function as PropType<(file: Share.Entity.FileItem) => void>,
  },
  setup(props) {
    const modal = useAppModal()
    const nav = props.nav
    const { keyword, keywordInput } = props
    const headerRef = shallowRef<ComponentPublicInstance>()
    const scrollRef = ref<HTMLDivElement>()
    const getScrollElement = () => scrollRef.value
    const headerHeight = useFixedHeaderHeight(headerRef, () => props.active)
    const scrollStyle = computed(() => headerHeight.value === undefined
      ? undefined
      : { '--file-browser-header-height': `${headerHeight.value}px` })
    const layout = props.runtime.useLayout()
    const menus = shallowRef(0)
    const sheets = new Set<ReturnType<typeof modal.open>>()
    let activation = 0

    /** 移动端搜索展开交互：默认仅搜索图标，点击后展开搜索框并 focus，同时隐藏操作按钮 */
    const searchExpanded = ref(false)
    const searchInputRef = ref<InputHandle>()
    const source = {
      cid: computed(() => keyword.value.trim() ? '0' : nav.cid.value),
      area: computed(() => keyword.value.trim() ? 'search' : nav.area.value),
    }
    const page = props.page ?? shallowRef(1)
    const size = useActivePreference<number>(props.runtime.usePageSize(), () => props.active, props.size)
    const mode = useActivePreference<DriveListMode>(props.runtime.useLoadMode(), () => props.active, props.mode)
    const paginated = computed(() => mode.value === 'pagination')
    const explorer = useDriveListCore({
      client: props.runtime.driveList,
      source: {
        cid: source.cid,
        area: source.area,
        search: computed(() => !!keyword.value.trim()),
      },
      page,
      size,
      mode,
      active: () => props.active,
      filter: {
        keyword,
        fc: () => props.onPickFile ? '' : 1,
        nf: () => props.onPickFile ? '' : '1',
      },
    })
    const {
      newFolder,
      renameItem,
      deleteBatch,
      showItemInfo,
      showFeedback,
    } = props.runtime.useActions({
      active: () => props.active,
      isMobile: () => props.isMobile,
      onOpenLocation: props.onOpenLocation,
    })
    const contextmenuShow = shallowRef(false)
    const layoutOpen = shallowRef(false)
    const filmOpen = shallowRef(false)
    const list = {
      get active() { return props.active },
      get viewType() { return layout.value },
      set viewType(value) { layout.value = value },
      get items() { return explorer.items.value },
      get loading() { return explorer.loading.value },
      get error() { return explorer.error.value },
      get total() { return explorer.total.value },
      get nav() { return { area: 'browser', cid: source.cid.value } },
      get query() { return { keyword: keyword.value } },
    }
    const fallbackGalleryVersion = shallowRef('offsite')
    const galleryBindings = props.runtime.useGallery
      ? props.runtime.useGallery({
          list,
          blocked: () => contextmenuShow.value || layoutOpen.value || (searchExpanded.value && keywordInput.value !== keyword.value),
          filmOpen,
        })
      : {
          viewType: layout,
          version: fallbackGalleryVersion,
          onViewport: () => {},
          row: () => ({}),
        }
    const viewType = galleryBindings.viewType
    const gallery = {
      version: galleryBindings.version,
      onViewport: galleryBindings.onViewport,
    }
    const galleryRow = galleryBindings.row
    const contextmenuPosition = shallowRef({ x: 0, y: 0 })
    const contextmenuItem = shallowRef<Share.Entity.FilesItem | null>(null)

    function openMenu(item: Share.Entity.FilesItem, position: { x: number, y: number }) {
      if (!props.active)
        return
      contextmenuItem.value = item
      contextmenuPosition.value = position
      contextmenuShow.value = true
    }

    function handleContextmenu(item: Share.Entity.FilesItem, e: MouseEvent) {
      e.preventDefault()
      openMenu(item, { x: e.clientX, y: e.clientY })
    }

    watch(contextmenuShow, (open) => {
      if (!open)
        contextmenuItem.value = null
    }, { flush: 'sync' })

    async function handleNewFolder() {
      if (!props.active)
        return
      const refresh = explorer.beginRefresh()
      if (await newFolder(nav.cid.value || '0'))
        await refresh()
    }

    const handleRename = useLockFn(async (item: Share.Entity.FilesItem) => {
      if (!props.active)
        return
      const commit = explorer.beginMutation()
      const n = await renameItem(item)
      if (n)
        await commit([{ id: getFilesItemId(item), patch: { n } }])
    })

    async function handleDelete() {
      if (!props.active || !contextmenuItem.value)
        return
      const item = contextmenuItem.value
      const commit = explorer.beginMutation()
      if (await deleteBatch(nav.cid.value || '0', [item]))
        await commit([{ id: getFilesItemId(item), remove: true }])
    }

    const contextmenuActions = computed<ActionMenuGroup[]>(() => {
      const infoAction = {
        id: 'info',
        label: '文件信息',
        leading: actionIcon(I.FILE_INFO),
        onSelect: () => {
          if (props.active && contextmenuItem.value)
            showItemInfo(contextmenuItem.value)
        },
      }
      if (props.runtime.offsite)
        return [[infoAction]]
      return [
        [
          infoAction,
          {
            id: 'feedback',
            label: '反馈错误',
            leading: actionIcon(I.FEEDBACK),
            onSelect: () => {
              if (props.active && contextmenuItem.value)
                showFeedback(contextmenuItem.value.n)
            },
          },
        ],
        [
          {
            id: 'rename',
            label: '重命名',
            leading: actionIcon(I.RENAME),
            onSelect: () => {
              if (contextmenuItem.value)
                return handleRename(contextmenuItem.value)
            },
          },
          { id: 'delete', label: '删除', leading: actionIcon(I.DELETE), tone: 'destructive', onSelect: handleDelete },
        ],
      ]
    })

    watch(() => props.active, (active) => {
      if (active)
        return
      activation++
      menus.value++
      contextmenuShow.value = false
      contextmenuItem.value = null
      sheets.forEach(instance => instance.close())
    }, { flush: 'sync' })
    watch(() => props.refresh, () => {
      if (props.active)
        void explorer.refresh()
    })
    onScopeDispose(() => {
      activation++
      sheets.forEach(instance => instance.close())
    })

    function track(instance: ReturnType<typeof modal.open>) {
      sheets.add(instance)
      void instance.closed.then(() => sheets.delete(instance), () => sheets.delete(instance))
    }

    /** 仅当前访问同步弹窗的确认目标与分页状态。 */
    watch([nav.cid, () => props.active], ([cid, active]) => {
      if (active)
        props.cid.value = cid
    }, { immediate: true })

    watch(keyword, (value) => {
      if (props.active && value !== keywordInput.value)
        keywordInput.value = value
    })

    // 输入时捕获激活周期；离开再返回不会提交旧的延迟搜索。
    watchDebounced(() => ({ value: keywordInput.value, activation }), (pending) => {
      if (!props.active || pending.activation !== activation)
        return
      keyword.value = pending.value
    }, { debounce: 300, maxWait: 1000, flush: 'sync' })

    function clearKeyword() {
      if (!props.active)
        return
      keywordInput.value = ''
      keyword.value = ''
    }

    /** 搜索默认收起为纯 icon 按钮，点击展开；移动端展开时隐藏操作按钮 */
    const showSearchBox = computed(() => searchExpanded.value)
    const showActions = computed(() => !searchExpanded.value)
    const emptyAvatar = shallowRef<string | undefined>(undefined)
    const avatar = props.runtime.useHeaderAvatar?.(() => keyword.value.trim() || nav.cid.value === '0'
      ? undefined
      : explorer.path.value[explorer.path.value.length - 1]?.name) ?? emptyAvatar
    const currentLocation = computed(() => {
      const path = explorer.path.value
      if (path?.length)
        return path[path.length - 1]?.name ?? '当前目录'
      const location = props.locations.groups.value
        .flatMap(group => group.items)
        .find(item => item.cid === nav.cid.value)
      return location?.label ?? '当前目录'
    })
    const parent = computed(() => {
      const path = explorer.path.value
      if (!props.active || keyword.value.trim() || path[path.length - 1]?.cid !== nav.cid.value)
        return
      return path[path.length - 2]?.cid
    })
    const currentSort = computed(() => SORT_OPTIONS.find(option => (
      option.order === explorer.order.value && option.asc === explorer.asc.value
    )) ?? SORT_OPTIONS[0]!)

    function expandSearch() {
      if (!props.active)
        return
      const session = activation
      searchExpanded.value = true
      nextTick(() => {
        if (props.active && session === activation)
          searchInputRef.value?.focus()
      })
    }
    function collapseSearch() {
      searchExpanded.value = false
      clearKeyword()
    }

    /** 同步路径到外部 */
    watch([explorer.path, () => props.active], ([path, active]) => {
      if (active && props.currentPathRef)
        props.currentPathRef.value = path
    }, { immediate: true })

    const paginationState = computed((previous: { key: string, total: number } | undefined) => {
      const key = JSON.stringify([source.area.value, source.cid.value, keyword.value.trim(), mode.value])
      return {
        key,
        total: explorer.loading.value && previous?.key === key ? previous.total : explorer.total.value,
      }
    })
    watch([paginationState, () => props.active], ([pagination, active]) => {
      if (active && props.total)
        props.total.value = pagination.total
    }, { immediate: true })

    function handleReturnTo(cid: string) {
      if (props.active)
        nav.returnTo(cid)
    }

    function openLocations() {
      if (!props.active)
        return
      const instance: ReturnType<typeof modal.open> = modal.open({
        surface: 'drawer',
        label: '选择位置',
        keepPreviousVisible: true,
        placement: 'bottom',
        size: 'lg',
        initialFocus: '[data-file-browser-locations="sheet"] button[aria-current="location"]',
        content: () => (
          <section class="flex min-h-0 flex-1 flex-col">
            <DrawerHeader>
              <DrawerTitle>选择位置</DrawerTitle>
            </DrawerHeader>
            <PanelScrollArea density="compact" inset="none" class="flex-1 overscroll-y-contain bg-(--ui-surface-bg)">
              <FileBrowserLocations
                activeCid={keyword.value ? '' : nav.cid.value}
                groups={props.locations.groups.value}
                avatars={props.locationAvatars.value}
                variant="sheet"
                onOpen={(cid) => {
                  props.onOpenLocation(cid)
                  instance.close()
                }}
                onRetry={key => void props.locations.retry(key)}
              />
            </PanelScrollArea>
          </section>
        ),
      })
      track(instance)
    }

    function openTools() {
      if (!props.active)
        return
      const page = shallowRef<'menu' | 'sort'>('menu')
      const title = computed(() => page.value === 'sort'
        ? '排序'
        : '目录操作')
      const instance: ReturnType<typeof modal.open> = modal.open({
        surface: 'drawer',
        label: '目录操作',
        keepPreviousVisible: true,
        placement: 'bottom',
        size: 'md',
        content: () => (
          <section class="flex min-h-0 flex-1 flex-col">
            <DrawerHeader>
              <DrawerHeaderStart>
                {page.value !== 'menu' && (
                  <DrawerBackButton label="返回目录操作" onClick={() => page.value = 'menu'} />
                )}
                <DrawerTitle>{title.value}</DrawerTitle>
              </DrawerHeaderStart>
              <DrawerCloseButton label="关闭目录操作" onClick={instance.close} />
            </DrawerHeader>
            <PanelScrollArea density="compact" class="flex-1 pb-[max(var(--ui-panel-inset-compact),env(safe-area-inset-bottom))]">
              {page.value === 'sort'
                ? (
                    <div class="-mx-4">
                      <SortOptions
                        order={explorer.order.value || 'user_ptime'}
                        asc={explorer.asc.value || 0}
                        fc_mix={explorer.fcMix.value || 0}
                        onSort={(order, asc, fc_mix) => {
                          void handleSort(order, asc, fc_mix)
                          page.value = 'menu'
                        }}
                      />
                    </div>
                  )
                : (
                    <div class="space-y-3">
                      <FieldGroup>
                        <ActionRow
                          label="新建文件夹"
                          chevron={false}
                          onClick={() => {
                            const session = activation
                            instance.close()
                            void instance.closed.then(() => {
                              if (props.active && session === activation)
                                return handleNewFolder()
                            })
                          }}
                        >
                          {{
                            leading: () => <Icon class="ui-text-muted text-lg" name={I.NEW_FOLDER} aria-hidden="true" />,
                          }}
                        </ActionRow>
                        <ActionRow
                          label="排序"
                          aria-label={`排序，当前${currentSort.value.name}`}
                          onClick={() => page.value = 'sort'}
                        >
                          {{
                            leading: () => <Icon class="ui-text-muted text-lg" name={I.SORT} aria-hidden="true" />,
                            trailing: () => currentSort.value.name,
                          }}
                        </ActionRow>
                      </FieldGroup>

                      <FieldGroup>
                        <FieldRow label="布局" htmlFor={false}>
                          {{
                            default: () => (
                              <SegmentedControl<DriveView, (typeof DRIVE_VIEWS)[number]>
                                aria-label="布局"
                                class="shrink-0"
                                options={DRIVE_VIEWS}
                                modelValue={viewType.value}
                                onUpdate:modelValue={value => viewType.value = value}
                                v-slots={{
                                  option: ({ option }) => (
                                    <span class="flex min-w-14 items-center justify-center gap-1.5">
                                      <Icon name={option.icon} aria-hidden="true" />
                                      {option.label}
                                    </span>
                                  ),
                                }}
                              />
                            ),
                          }}
                        </FieldRow>
                      </FieldGroup>
                    </div>
                  )}
            </PanelScrollArea>
          </section>
        ),
      })
      track(instance)
    }

    function handleClickItem(data: Share.Entity.FilesItem) {
      if (!props.active || !explorer.items.value.includes(data))
        return
      if (data.fc === 0)
        nav.push(data.cid)
      else if (canPickFile(data, props.fileExtensions))
        props.onPickFile?.(data)
    }

    const disabledFile = (item: Share.Entity.FilesItem) => !!props.onPickFile && item.fc === 1 && !canPickFile(item, props.fileExtensions)
    const emptyTitle = computed(() => {
      if (keyword.value.trim())
        return props.onPickFile ? '没有找到匹配的文件' : '没有找到匹配的文件夹'
      return props.emptyTitle ?? (props.onPickFile ? undefined : '没有子文件夹')
    })

    async function handleSort(
      order: Parameters<typeof explorer.changeSort>[0],
      asc: Share.Base.Sorter['asc'],
      fc_mix: Share.Base.Sorter['fc_mix'],
    ) {
      await explorer.changeSort(order, asc, fc_mix)
    }

    function trail() {
      return (
        <div
          class={[
            'flex min-w-0 items-center gap-2',
            props.isMobile ? 'px-4 pb-2' : 'flex-1',
          ]}
        >
          <FilePath
            key={menus.value}
            capsule
            class="min-w-0 flex-1"
            variant="ghost"
            path={explorer.path.value}
            icon={keyword.value.trim() ? I.SEARCH : nav.cid.value === '0' ? I.ALL_FILE : I.FILE_FOLDER}
            avatar={avatar.value}
            parent={parent.value}
            fallback={keyword.value.trim() ? '搜索结果' : currentLocation.value}
            onNavigate={handleReturnTo}
            data-file-browser-path
            v-slots={{
              actions: () => !searchExpanded.value && (
                <Tooltip content="刷新">
                  <Button
                    aria-label="刷新"
                    variant="ghost"
                    size="sm"
                    shape="circle"
                    class="enabled:ui-text-muted enabled:hover:text-base-content enabled:focus-visible:text-base-content shrink-0"
                    disabled={!props.active || explorer.loading.value || explorer.refreshing.value}
                    onClick={() => props.active && void explorer.refresh()}
                  >
                    <Icon size="sm" name={I.RESTART} aria-hidden="true" />
                  </Button>
                </Tooltip>
              ),
              default: () => props.isMobile && (
                <Tooltip content="选择位置">
                  <Button
                    aria-haspopup="dialog"
                    aria-label="选择位置"
                    variant="ghost"
                    shape="circle"
                    class="ml-auto shrink-0"
                    onClick={openLocations}
                  >
                    <Icon name={I.ALL_FILE} size="sm" />
                  </Button>
                </Tooltip>
              ),
            }}
          />
        </div>
      )
    }

    return () => (
      <>
        <DialogHeader ref={headerRef} class="file-browser__header">
          <div class="relative flex min-h-15 items-center" data-file-browser-header-row>
            {props.isMobile && (
              <h2
                tabindex={-1}
                data-file-browser-title
                class={[
                  'ui-z-raised flex h-15 min-w-0 flex-1 items-center truncate px-6 text-base font-medium',
                  searchExpanded.value && 'hidden',
                ]}
              >
                {props.title}
              </h2>
            )}

            <div
              class={[
                'ui-z-raised flex h-15 min-w-0 items-center gap-4 px-6',
                !props.isMobile || searchExpanded.value ? 'flex-1' : 'shrink-0',
              ]}
              data-file-browser-toolbar
            >
              {!props.isMobile && trail()}

              <div
                class={[
                  'ml-auto flex min-w-0 items-center gap-2',
                  searchExpanded.value ? 'flex-1' : 'shrink-0',
                ]}
              >
                {showSearchBox.value && (
                  <Input
                    ref={searchInputRef}
                    size="md"
                    shape="pill"
                    class={[
                      'min-w-0',
                      props.isMobile ? 'flex-1' : 'w-sm max-w-[60vw]',
                    ]}
                    value={keywordInput.value}
                    type="text"
                    placeholder={props.onPickFile ? '搜索文件或目录' : '搜索目录'}
                    aria-label={props.onPickFile ? '搜索文件或目录' : '搜索目录'}
                    onInput={e => keywordInput.value = (e.target as HTMLInputElement).value}
                    onKeyup={(e: KeyboardEvent) => {
                      if (!props.active || e.key !== 'Enter')
                        return
                      keyword.value = keywordInput.value
                    }}
                  >
                    {{
                      prefix: () => <Icon class="ui-text-muted text-xl" name={I.SEARCH} aria-hidden="true" />,
                      suffix: () => keywordInput.value && (
                        <Button
                          variant="ghost"
                          size="xs"
                          shape="circle"
                          title="清空搜索"
                          onClick={clearKeyword}
                        >
                          <Icon class="ui-text-muted text-base" name={I.CLOSE} aria-hidden="true" />
                        </Button>
                      ),
                    }}
                  </Input>
                )}

                {searchExpanded.value && (
                  <Button
                    variant="ghost"
                    size="md"
                    class="shrink-0"
                    onClick={collapseSearch}
                  >
                    取消
                  </Button>
                )}

                {!searchExpanded.value && (
                  <Tooltip content="搜索">
                    <Button
                      aria-label="搜索"
                      variant="ghost"
                      shape="circle"
                      class="shrink-0"
                      onClick={expandSearch}
                    >
                      <Icon class="text-xl" name={I.SEARCH} />
                    </Button>
                  </Tooltip>
                )}

                {showActions.value && (
                  props.isMobile
                    ? (
                        <Tooltip content="更多操作">
                          <Button
                            aria-label="更多操作"
                            aria-haspopup="dialog"
                            variant="ghost"
                            shape="circle"
                            class="shrink-0"
                            onClick={openTools}
                          >
                            <Icon class="text-xl" name={I.MORE} />
                          </Button>
                        </Tooltip>
                      )
                    : (
                        <div key={menus.value} class="ui-z-elevated relative flex shrink-0 items-center gap-2">
                          <FileNewFolderButton variant="ghost" onClick={handleNewFolder} />
                          <FileSortSelector
                            variant="ghost"
                            asc={explorer.asc.value || 0}
                            fc_mix={explorer.fcMix.value || 0}
                            order={explorer.order.value || 'user_ptime'}
                            onSort={handleSort}
                          />
                          <DriveLayoutMenu active={props.active} value={viewType.value} onUpdateValue={value => viewType.value = value} onOpenChange={open => layoutOpen.value = open} />
                        </div>
                      )
                )}
              </div>
            </div>
          </div>

          {props.isMobile && trail()}
        </DialogHeader>
        <div
          ref={scrollRef}
          class={[
            ...scrollbar('md', 'native'),
            'file-browser__scroll relative flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-y-contain',
          ]}
          style={scrollStyle.value}
          data-file-browser-scroll
          data-ui-scrollbar-scroll-only=""
        >
          <FileList
            active={props.active && !filmOpen.value}
            onViewport={gallery.onViewport}
            items={explorer.items.value}
            getScrollElement={getScrollElement}
            viewType={viewType.value}
            class="
            file-browser__list
            min-w-0
            data-[view-type=card]:px-7
            [&>[data-file-list-sentinel]]:h-auto
            [&>[data-file-list-sentinel]]:max-h-16
            [&>[data-file-list-sentinel]]:grow
            [&>[role=list]]:min-h-auto
            [&>[role=list]]:pt-4
          "
            loading={explorer.loading.value}
            infinite={!paginated.value}
            hasMore={explorer.hasMore.value}
            loadingMore={explorer.loadingMore.value}
            loadMoreError={explorer.moreError.value}
            onLoadMore={explorer.loadMore}
            error={explorer.error.value ?? null}
            empty={!explorer.loading.value && explorer.items.value.length === 0}
            emptyTitle={emptyTitle.value}
          >
            {{
              error: ({ error }: { error: Error | string }) => (
                <StatusFeedback
                  status="error"
                  layout="page"
                  message="加载失败，请重试"
                  retryLabel="重试"
                  retryDisabled={!props.active || explorer.loading.value || explorer.refreshing.value}
                  retryLoading={explorer.loading.value || explorer.refreshing.value}
                  onRetry={() => {
                    if (props.active)
                      void explorer.refresh()
                  }}
                  detailLabel="详情"
                  onDetail={() => modal.alert({
                    title: '错误信息',
                    content: formatError(error),
                    keepPreviousVisible: true,
                  })}
                />
              ),
              item: ({ item, index }: { item: Share.Entity.FilesItem, index: number }) => (
                <FileItem
                  class={['data-[view-type=list]:px-6', disabledFile(item) && 'opacity-45']}
                  aria-disabled={disabledFile(item) || undefined}
                  aria-label={disabledFile(item) ? `${item.n}，此文件格式不可选择` : undefined}
                  key={`${viewType.value}:${getFilesItemId(item)}`}
                  data={item}
                  keyword={keyword.value}
                  index={index}
                  setsize={explorer.items.value.length}
                  pathSelect={true}
                  gallery={viewType.value === 'gallery' ? galleryRow(item) : undefined}
                  videoPreviewScope={gallery.version.value}
                  disabled={disabledFile(item)}
                  viewType={viewType.value}
                  onClick={() => handleClickItem(item)}
                  onContextmenu={(e: MouseEvent) => {
                    if (!disabledFile(item))
                      handleContextmenu(item, e)
                  }}
                  menuOpen={contextmenuShow.value && contextmenuItem.value === item}
                  onMore={disabledFile(item) ? undefined : position => openMenu(item, position)}
                >
                  {{
                    thumbnail: (thumbnailProps: ThumbnailProps) => (
                      <FileItemThumbnail {...thumbnailProps} />
                    ),
                  }}
                </FileItem>
              ),
              overlay: () => (
                <ActionMenu
                  aria-label="文件操作"
                  groups={contextmenuActions.value}
                  open={contextmenuShow.value}
                  position={contextmenuPosition.value}
                  to={scrollRef.value?.closest<HTMLElement>('[data-ui-modal-root]') ?? undefined}
                  onUpdate:open={open => contextmenuShow.value = open}
                />
              ),
            }}
          </FileList>
        </div>
      </>
    )
  },
})

export default FileBrowserView
