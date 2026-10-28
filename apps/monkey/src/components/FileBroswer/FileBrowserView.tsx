import type { Share } from '@115master/drive115'
import type { ActionMenuGroup, InputHandle } from '@115master/ui'
import type { PropType, Ref } from 'vue'
import type { LocationCatalog } from './locations/locationCatalog'
import type { DriveListMode } from '@/hooks/useDriveListMode'
import type { HistoryNav, NavSource } from '@/hooks/useDriveNav/types'
import { ActionMenu, Button, DialogHeader, Input, scrollbar, StatusFeedback, Tooltip } from '@115master/ui'
import { breakpointsTailwind, useBreakpoints, useStorage, watchDebounced } from '@vueuse/core'
import { computed, defineComponent, nextTick, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { useAppModal } from '@/app/modal'
import {
  FileItem,
  FileItemThumbnail,
  FileList,
  FileNewFolderButton,
  FilePageSizeSelector,
  FilePath,
  FileSortSelector,
  FileViewType,
  PageSizeOptions,
  SORT_OPTIONS,
  SortOptions,
} from '@/components'
import { useActivePreference } from '@/hooks/useActivePreference'
import { useActressAvatar, useActressAvatars } from '@/hooks/useActressAvatar'
import { useDeleteAction } from '@/hooks/useDriveAction/useDeleteAction'
import { useFileAction } from '@/hooks/useDriveAction/useFileAction'
import { useFileInfoAction } from '@/hooks/useDriveAction/useFileInfoAction'
import { useDriveList } from '@/hooks/useDriveList'
import { useDriveListMode } from '@/hooks/useDriveListMode'
import { useFilePageSize } from '@/hooks/useFilePageSize'
import { I, Icon } from '@/icons'
import { actionIcon } from '@/utils/action'
import { formatError } from '@/utils/errorFeedback'
import { getFilesItemId } from '@/utils/filesItem'
import { canPickFile } from './fileSelection'
import FileBrowserLocations from './locations/FileBrowserLocations'

type ThumbnailProps = InstanceType<typeof FileItemThumbnail>['$props']
type Navigation = NavSource & Pick<HistoryNav, 'push'> & Partial<Pick<HistoryNav, 'back' | 'forward' | 'canBack' | 'canForward'>>

/** 单次目录访问：持有自己的列表、搜索、布局和滚动容器。 */
const FileBrowserView = defineComponent({
  name: 'FileBrowserView',
  props: {
    title: {
      type: String,
      required: true,
    },
    defaultCid: {
      type: String,
      default: '0',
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
      type: Object as () => Ref<string>,
      required: false,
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
    fileExtensions: Array as PropType<readonly string[]>,
    onPickFile: Function as PropType<(file: Share.Entity.FileItem) => void>,
  },
  setup(props) {
    const modal = useAppModal()
    const nav = props.nav
    const keywordInput = ref(props.keyword?.value ?? '')
    const keyword = ref(props.keyword?.value ?? '')
    const scrollRef = ref<HTMLDivElement>()
    const getScrollElement = () => scrollRef.value
    const viewType = useActivePreference<'list' | 'card'>(useStorage<'list' | 'card'>('115Master_file_browser_view_type', 'list'), () => props.active)
    const menus = shallowRef(0)
    const sheets = new Set<ReturnType<typeof modal.open>>()
    let activation = 0

    /** 移动端搜索展开交互：默认仅搜索图标，点击后展开搜索框并 focus，同时隐藏操作按钮 */
    const breakpoints = useBreakpoints(breakpointsTailwind)
    const isMobile = breakpoints.smaller('sm')
    const searchExpanded = ref(false)
    const searchInputRef = ref<InputHandle>()
    const source = {
      cid: computed(() => keyword.value.trim() ? '0' : nav.cid.value),
      area: computed(() => keyword.value.trim() ? 'search' : nav.area.value),
    }
    const page = props.page ?? shallowRef(1)
    const size = useActivePreference<number>(useFilePageSize(), () => props.active, props.size)
    const mode = useActivePreference<DriveListMode>(useDriveListMode(), () => props.active, props.mode)
    const paginated = computed(() => mode.value === 'pagination')
    const explorer = useDriveList({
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
    const { newFolder, renameItem } = useFileAction()
    const { deleteBatch } = useDeleteAction()
    const { showItemInfo } = useFileInfoAction(() => props.active)
    const contextmenuShow = shallowRef(false)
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

    async function handleRename() {
      if (!props.active || !contextmenuItem.value)
        return
      const item = contextmenuItem.value
      const commit = explorer.beginMutation()
      const n = await renameItem(item)
      if (n)
        await commit([{ id: getFilesItemId(item), patch: { n } }])
    }

    async function handleDelete() {
      if (!props.active || !contextmenuItem.value)
        return
      const item = contextmenuItem.value
      const commit = explorer.beginMutation()
      if (await deleteBatch(nav.cid.value || '0', [item]))
        await commit([{ id: getFilesItemId(item), remove: true }])
    }

    const contextmenuActions = computed<ActionMenuGroup[]>(() => [
      [
        {
          id: 'info',
          label: '查看信息',
          leading: actionIcon(I.FILE_INFO),
          onSelect: () => {
            if (props.active && contextmenuItem.value)
              showItemInfo(contextmenuItem.value)
          },
        },
      ],
      [
        { id: 'rename', label: '重命名', leading: actionIcon(I.RENAME), onSelect: handleRename },
        { id: 'delete', label: '删除', leading: actionIcon(I.DELETE), tone: 'destructive', onSelect: handleDelete },
      ],
    ])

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

    watch(() => props.keyword?.value, (value) => {
      if (!props.active || value === undefined)
        return
      if (value !== keyword.value)
        keyword.value = value
      if (value !== keywordInput.value)
        keywordInput.value = value
    }, { immediate: true })

    // 输入时捕获激活周期；离开再返回不会提交旧的延迟搜索。
    watchDebounced(() => ({ value: keywordInput.value, activation }), (pending) => {
      if (!props.active || pending.activation !== activation)
        return
      keyword.value = pending.value
      if (props.keyword)
        props.keyword.value = pending.value
    }, { debounce: 300, maxWait: 1000, flush: 'sync' })

    function clearKeyword() {
      if (!props.active)
        return
      keywordInput.value = ''
      keyword.value = ''
      if (props.keyword)
        props.keyword.value = ''
    }

    /** 搜索默认收起为纯 icon 按钮，点击展开；移动端展开时隐藏操作按钮 */
    const showSearchBox = computed(() => searchExpanded.value)
    const showActions = computed(() => !searchExpanded.value)
    const avatar = useActressAvatar(() => keyword.value.trim() || nav.cid.value === '0'
      ? undefined
      : explorer.path.value[explorer.path.value.length - 1]?.name)
    const avatars = useActressAvatars(() => props.locations.groups.value
      .filter(group => group.key === 'shortcuts')
      .flatMap(group => group.items.map(item => item.label)))
    const currentLocation = computed(() => {
      const path = explorer.path.value
      if (path?.length)
        return path[path.length - 1]?.name ?? '当前目录'
      const location = props.locations.groups.value
        .flatMap(group => group.items)
        .find(item => item.cid === nav.cid.value)
      return location?.label ?? '当前目录'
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

    watch([explorer.total, () => props.active], ([total, active]) => {
      if (active && props.total)
        props.total.value = total
    }, { immediate: true })

    function handleClickLocation(cid: string) {
      if (!props.active)
        return
      if (keywordInput.value.trim() || keyword.value.trim() || cid !== nav.cid.value)
        nav.push(cid)
    }

    function openLocations() {
      if (!props.active)
        return
      const instance: ReturnType<typeof modal.open> = modal.open({
        surface: 'drawer',
        label: '选择位置',
        placement: 'bottom',
        size: 'lg',
        initialFocus: '[data-file-browser-locations="sheet"] button[aria-current="location"]',
        content: () => (
          <section class="flex min-h-0 flex-1 flex-col">
            <h2 class="px-5 pt-2 pb-3 text-lg font-semibold">选择位置</h2>
            <div class="min-h-0 flex-1 overflow-y-auto">
              <FileBrowserLocations
                activeCid={keyword.value ? '' : nav.cid.value}
                groups={props.locations.groups.value}
                avatars={avatars.value}
                variant="sheet"
                onOpen={(cid) => {
                  handleClickLocation(cid)
                  instance.close()
                }}
                onRetry={key => void props.locations.retry(key)}
              />
            </div>
          </section>
        ),
      })
      track(instance)
    }

    function openTools() {
      if (!props.active)
        return
      const page = shallowRef<'menu' | 'page' | 'sort'>('menu')
      const title = computed(() => page.value === 'sort'
        ? '排序'
        : page.value === 'page' ? '每页数量' : '目录操作')
      const instance: ReturnType<typeof modal.open> = modal.open({
        surface: 'drawer',
        label: '目录操作',
        placement: 'bottom',
        size: 'md',
        content: () => (
          <section class="flex min-h-0 flex-1 flex-col">
            <header class="flex min-h-14 items-center gap-2 px-4">
              {page.value !== 'menu' && (
                <Button
                  aria-label="返回目录操作"
                  variant="ghost"
                  shape="circle"
                  size="sm"
                  onClick={() => page.value = 'menu'}
                >
                  <Icon name={I.LEFT} />
                </Button>
              )}
              <h2 class="min-w-0 flex-1 truncate text-lg font-semibold">{title.value}</h2>
              <Button
                aria-label="关闭目录操作"
                variant="ghost"
                shape="circle"
                size="sm"
                onClick={instance.close}
              >
                <Icon name={I.CLOSE} />
              </Button>
            </header>
            <div class="min-h-0 flex-1 overflow-y-auto px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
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
                : page.value === 'page'
                  ? (
                      <ul class="menu w-full p-0">
                        <PageSizeOptions
                          currentPageSize={size.value}
                          onChangePageSize={(value) => {
                            explorer.changeSize(value)
                            page.value = 'menu'
                          }}
                        />
                      </ul>
                    )
                  : (
                      <div class="space-y-3">
                        <div class="bg-base-content/5 overflow-hidden rounded-xl">
                          <button
                            type="button"
                            aria-label="新建文件夹"
                            class="hover:bg-base-content/5 flex min-h-12 w-full items-center gap-3 px-3 text-left"
                            onClick={() => {
                              const session = activation
                              instance.close()
                              void instance.closed.then(() => {
                                if (props.active && session === activation)
                                  return handleNewFolder()
                              })
                            }}
                          >
                            <Icon class="text-base-content/70 text-lg" name={I.NEW_FOLDER} />
                            <span class="flex-1 text-sm">新建文件夹</span>
                          </button>
                          <div class="border-base-content/10 mx-3 border-t" />
                          <button
                            type="button"
                            aria-label={`排序，当前${currentSort.value.name}`}
                            class="hover:bg-base-content/5 flex min-h-12 w-full items-center gap-3 px-3 text-left"
                            onClick={() => page.value = 'sort'}
                          >
                            <Icon class="text-base-content/70 text-lg" name={currentSort.value.icon} />
                            <span class="flex-1 text-sm">排序</span>
                            <span class="text-base-content/50 text-sm">{currentSort.value.name}</span>
                            <Icon class="text-base-content/40" name={I.RIGHT} />
                          </button>
                          {paginated.value && (
                            <>
                              <div class="border-base-content/10 mx-3 border-t" />
                              <button
                                type="button"
                                aria-label={`每页数量，当前${size.value}项`}
                                class="hover:bg-base-content/5 flex min-h-12 w-full items-center gap-3 px-3 text-left"
                                onClick={() => page.value = 'page'}
                              >
                                <Icon class="text-base-content/70 text-lg" name={I.DOCUMENT} />
                                <span class="flex-1 text-sm">每页数量</span>
                                <span class="text-base-content/50 text-sm">{`${size.value} 项`}</span>
                                <Icon class="text-base-content/40" name={I.RIGHT} />
                              </button>
                            </>
                          )}
                        </div>

                        <div class="bg-base-content/5 flex min-h-14 items-center gap-3 rounded-xl px-3">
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
                      </div>
                    )}
            </div>
          </section>
        ),
      })
      track(instance)
    }

    function handleClickItem(data: Share.Entity.FilesItem) {
      if (!props.active)
        return
      if (data.fc === 0)
        nav.push(data.cid)
      else if (canPickFile(data, props.fileExtensions))
        props.onPickFile?.(data)
    }

    const disabledFile = (item: Share.Entity.FilesItem) => !!props.onPickFile && item.fc === 1 && !canPickFile(item, props.fileExtensions)

    async function handleSort(
      order: Share.Base.Sorter['o'],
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
            isMobile.value ? 'px-4 pb-2' : 'flex-1',
          ]}
        >
          {(nav.back || nav.forward) && (
            <div class="flex shrink-0 items-center gap-2" role="group" aria-label="浏览历史">
              <Tooltip content="后退">
                <Button
                  aria-label="后退"
                  variant="ghost"
                  shape="circle"
                  disabled={!props.active || !nav.canBack?.value}
                  onClick={() => props.active && nav.back?.()}
                >
                  <Icon class="text-xl" name={I.LEFT} />
                </Button>
              </Tooltip>
              <Tooltip content="前进">
                <Button
                  aria-label="前进"
                  variant="ghost"
                  shape="circle"
                  disabled={!props.active || !nav.canForward?.value}
                  onClick={() => props.active && nav.forward?.()}
                >
                  <Icon class="text-xl" name={I.RIGHT} />
                </Button>
              </Tooltip>
            </div>
          )}
          <FilePath
            key={menus.value}
            class="min-w-0 flex-1"
            variant="ghost"
            path={explorer.path.value}
            icon={keyword.value.trim() ? I.SEARCH : nav.cid.value === '0' ? I.ALL_FILE : I.FILE_FOLDER}
            avatar={avatar.value}
            showParent={false}
            fallback={keyword.value.trim() ? '搜索结果' : currentLocation.value}
            onNavigate={handleClickLocation}
            data-file-browser-path
          >
            {isMobile.value && (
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
            )}
          </FilePath>
        </div>
      )
    }

    return () => (
      <div
        ref={scrollRef}
        class={[
          ...scrollbar('md', 'native'),
          'relative grid h-full min-h-0 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] overflow-y-auto sm:grid-cols-[13rem_minmax(0,1fr)]',
        ]}
        data-file-browser-scroll
      >
        <DialogHeader class="file-browser__header sm:col-span-2">
          <span
            aria-hidden="true"
            class="bg-base-200 border-base-content/10 pointer-events-none absolute inset-y-0 left-0 z-0 hidden w-52 border-r sm:block"
            data-app-file-browser-location-backdrop
          />
          <div
            class="relative flex min-h-15 items-center sm:grid sm:grid-cols-[13rem_minmax(0,1fr)]"
            data-file-browser-header-row
          >
            <h2
              class={[
                'ui-z-raised flex h-15 min-w-0 flex-1 items-center truncate px-6 text-base font-medium sm:col-start-1 sm:w-full',
                isMobile.value && searchExpanded.value && 'hidden',
              ]}
            >
              {props.title}
            </h2>

            <div
              class={[
                'ui-z-raised flex h-15 min-w-0 items-center gap-4 px-6 sm:col-start-2',
                isMobile.value && searchExpanded.value ? 'flex-1' : 'shrink-0',
              ]}
              data-file-browser-toolbar
            >
              {!isMobile.value && trail()}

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
                      isMobile.value ? 'flex-1' : 'w-sm max-w-[60vw]',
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
                      if (props.keyword)
                        props.keyword.value = keywordInput.value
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
                  <Tooltip content="刷新">
                    <Button
                      aria-label="刷新"
                      variant="ghost"
                      shape="circle"
                      class="shrink-0"
                      disabled={!props.active || explorer.loading.value || explorer.refreshing.value}
                      onClick={() => props.active && void explorer.refresh()}
                    >
                      <Icon class="text-xl" name={I.RESTART} aria-hidden="true" />
                    </Button>
                  </Tooltip>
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
                  isMobile.value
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
                          {paginated.value && (
                            <FilePageSizeSelector
                              variant="ghost"
                              currentPageSize={size.value}
                              onChangePageSize={explorer.changeSize}
                            />
                          )}
                          <FileSortSelector
                            variant="ghost"
                            asc={explorer.asc.value || 0}
                            fc_mix={explorer.fcMix.value || 0}
                            order={explorer.order.value || 'user_ptime'}
                            onSort={handleSort}
                          />
                          <FileViewType
                            variant="ghost"
                            value={viewType.value}
                            onUpdateValue={(e: 'list' | 'card') => viewType.value = e}
                          />
                        </div>
                      )
                )}
              </div>
            </div>
          </div>

          {isMobile.value && trail()}
        </DialogHeader>

        <FileBrowserLocations
          class="ui-z-raised hidden overflow-y-auto sm:sticky sm:top-[calc(var(--ui-dialog-handle-size)+3.75rem)] sm:col-start-1 sm:row-start-2 sm:block sm:h-full"
          activeCid={keyword.value ? '' : nav.cid.value}
          groups={props.locations.groups.value}
          avatars={avatars.value}
          variant="rail"
          onOpen={handleClickLocation}
          onRetry={key => void props.locations.retry(key)}
        />
        <FileList
          active={props.active}
          items={explorer.items.value}
          getScrollElement={getScrollElement}
          viewType={viewType.value}
          class="
            file-browser__list
            min-h-0! min-w-0
            data-[view-type=card]:gap-3!
            data-[view-type=card]:px-7
            sm:col-start-2
            sm:row-start-2
            [&>[data-file-list-empty]]:items-center
            [&>[data-file-list-empty]]:pt-0
            [&>[role=list]]:pt-4
            [&>[role=list]]:pb-48
            lg:[&>[role=list]]:pb-36
          "
          loading={explorer.loading.value}
          refreshing={explorer.refreshing.value}
          infinite={!paginated.value}
          hasMore={explorer.hasMore.value}
          loadingMore={explorer.loadingMore.value}
          loadMoreError={explorer.moreError.value}
          onLoadMore={explorer.loadMore}
          error={explorer.error.value ?? null}
          empty={!explorer.loading.value && explorer.items.value.length === 0}
        >
          {{
            error: props.onPickFile
              ? ({ error }: { error: Error | string }) => (
                  <div class="flex max-w-full flex-col items-center gap-3">
                    <StatusFeedback status="error" size="sm" message="文件列表加载失败，请重试。" />
                    <Button size="sm" color="primary" variant="solid" disabled={!props.active || explorer.loading.value || explorer.refreshing.value} onClick={() => props.active && void explorer.refresh()}>
                      重试
                    </Button>
                    <details class="ui-text-muted max-w-full text-xs">
                      <summary class="cursor-pointer text-center">技术详情</summary>
                      <pre class="bg-base-200 mt-2 max-h-40 overflow-auto rounded-lg p-3 break-all whitespace-pre-wrap select-text">{formatError(error)}</pre>
                    </details>
                  </div>
                )
              : undefined,
            item: ({ item, index }: { item: Share.Entity.FilesItem, index: number }) => (
              <FileItem
                class={['data-[view-type=list]:px-6', disabledFile(item) && 'opacity-45']}
                aria-disabled={disabledFile(item) || undefined}
                aria-label={disabledFile(item) ? `${item.n}，此文件格式不可选择` : undefined}
                key={getFilesItemId(item)}
                data={item}
                keyword={keyword.value}
                index={index}
                setsize={explorer.items.value.length}
                pathSelect={true}
                disabled={disabledFile(item)}
                viewType={viewType.value}
                cid={source.cid.value}
                order={explorer.order.value}
                asc={explorer.asc.value}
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
                onUpdate:open={open => contextmenuShow.value = open}
              />
            ),
          }}
        </FileList>
      </div>
    )
  },
})

export default FileBrowserView
