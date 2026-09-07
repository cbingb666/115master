import type { Share } from '@115master/drive115'
import type { ActionMenuGroup } from '@115master/ui'
import type { PropType, Ref } from 'vue'
import type { LocationCatalog } from './locations/locationCatalog'
import type { NavSource } from '@/hooks/useDriveNav/types'
import { ActionMenu, Button, DialogHeader, scrollbar, Tooltip } from '@115master/ui'
import { breakpointsTailwind, useBreakpoints, useStorage, watchDebounced } from '@vueuse/core'
import { computed, defineComponent, nextTick, ref, shallowRef, watch } from 'vue'
import { useAppModal } from '@/app/modal'
import {
  FileItem,
  FileItemThumbnail,
  FileList,
  FileMenu,
  FileNewFolderButton,
  FilePageSizeSelector,
  FileSortSelector,
  FileViewType,
  LocationTrail,
  PageSizeOptions,
  SORT_OPTIONS,
  SortOptions,
} from '@/components'
import { useDeleteAction } from '@/hooks/useDriveAction/useDeleteAction'
import { useFileAction } from '@/hooks/useDriveAction/useFileAction'
import { useDriveList } from '@/hooks/useDriveList'
import { useStackNav } from '@/hooks/useDriveNav'
import { I, Icon } from '@/icons'
import { actionIcon } from '@/utils/action'
import { getFilesItemId } from '@/utils/filesItem'
import FileBrowserLocations from './locations/FileBrowserLocations'

type ThumbnailProps = InstanceType<typeof FileItemThumbnail>['$props']

/** 文件浏览器内容组件 */
const FileBroswer = defineComponent({
  name: 'FileBroswer',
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
      type: Object as () => NavSource & { push: (cid: string) => void },
      required: false,
    },
    locations: {
      type: Object as PropType<LocationCatalog>,
      required: true,
    },
  },
  setup(props) {
    const modal = useAppModal()
    const nav = props.nav ?? useStackNav(props.defaultCid ?? '0')
    const keywordInput = ref(props.keyword?.value ?? '')
    const keyword = ref(props.keyword?.value ?? '')
    const scrollRef = ref<HTMLDivElement>()
    const getScrollElement = () => scrollRef.value
    const viewType = useStorage<'list' | 'card'>('115Master_file_browser_view_type', 'list')

    /** 移动端搜索展开交互：默认仅搜索图标，点击后展开搜索框并 focus，同时隐藏操作按钮 */
    const breakpoints = useBreakpoints(breakpointsTailwind)
    const isMobile = breakpoints.smaller('sm')
    const searchExpanded = ref(false)
    const searchInputRef = ref<HTMLInputElement>()
    const source = {
      cid: computed(() => keyword.value.trim() ? '0' : nav.cid.value),
      area: computed(() => keyword.value.trim() ? 'search' : nav.area.value),
    }
    const page = props.page ?? shallowRef(1)
    const size = props.size ?? shallowRef(20)
    const explorer = useDriveList({
      source: {
        cid: source.cid,
        area: source.area,
        search: computed(() => !!keyword.value.trim()),
      },
      page,
      size,
      filter: { keyword, fc: 1, nf: '1' },
    })
    const { newFolder, renameItem } = useFileAction()
    const { deleteBatch } = useDeleteAction()
    const contextmenuShow = shallowRef(false)
    const contextmenuPosition = shallowRef({ x: 0, y: 0 })
    const contextmenuItem = shallowRef<Share.Entity.FilesItem | null>(null)

    function handleContextmenu(item: Share.Entity.FilesItem, e: MouseEvent) {
      e.preventDefault()
      contextmenuItem.value = item
      contextmenuPosition.value = { x: e.clientX, y: e.clientY }
      contextmenuShow.value = true
    }

    async function handleNewFolder() {
      if (await newFolder(nav.cid.value || '0'))
        await explorer.refresh()
    }

    async function handleRename() {
      if (!contextmenuItem.value)
        return
      const item = contextmenuItem.value
      const newName = await renameItem(item)
      if (newName)
        await explorer.refresh()
    }

    async function handleDelete() {
      if (!contextmenuItem.value)
        return
      if (await deleteBatch(nav.cid.value || '0', [contextmenuItem.value]))
        await explorer.refresh()
    }

    const contextmenuActions = computed<ActionMenuGroup[]>(() => [
      [
        { id: 'rename', label: '重命名', leading: actionIcon(I.RENAME), onSelect: handleRename },
        { id: 'delete', label: '删除', leading: actionIcon(I.DELETE), onSelect: handleDelete },
      ],
    ])

    // 同步 cid 到外部
    watch(nav.cid, (cid) => {
      props.cid.value = cid
    })

    watch(() => props.keyword?.value, (value) => {
      if (value === undefined)
        return
      if (value !== keyword.value)
        keyword.value = value
      if (value !== keywordInput.value)
        keywordInput.value = value
    }, { immediate: true })

    watchDebounced(keywordInput, (value) => {
      keyword.value = value
      if (props.keyword)
        props.keyword.value = value
    }, { debounce: 300, maxWait: 1000 })

    function clearKeyword() {
      keywordInput.value = ''
      keyword.value = ''
      if (props.keyword)
        props.keyword.value = ''
    }

    /** 搜索默认收起为纯 icon 按钮，点击展开；移动端展开时隐藏操作按钮 */
    const showSearchBox = computed(() => searchExpanded.value)
    const showActions = computed(() => !isMobile.value || !searchExpanded.value)
    const parent = computed(() => {
      const path = explorer.path.value
      if (keyword.value.trim() || nav.cid.value === '0' || path[path.length - 1]?.cid !== nav.cid.value)
        return
      return path[path.length - 2]
    })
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
      searchExpanded.value = true
      nextTick(() => searchInputRef.value?.focus())
    }
    function collapseSearch() {
      searchExpanded.value = false
      clearKeyword()
    }

    // 同步路径到外部
    watch(explorer.path, (p) => {
      if (props.currentPathRef)
        props.currentPathRef.value = p
    }, { immediate: true })

    watch(explorer.total, (total) => {
      if (props.total)
        props.total.value = total
    }, { immediate: true })

    function handleClickPath(data: Share.Entity.PathItem) {
      nav.push(data.cid)
    }

    function handleClickLocation(cid: string) {
      const searching = !!keywordInput.value.trim() || !!keyword.value.trim()
      if (searching)
        clearKeyword()
      if (cid !== nav.cid.value)
        nav.push(cid)
    }

    function openLocations() {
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
    }

    function openTools() {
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
                              instance.close()
                              void instance.closed.then(handleNewFolder)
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
    }

    function handleClickItem(data: Share.Entity.FilesItem) {
      if (keyword.value) {
        clearKeyword()
      }
      if (data.fc === 0) {
        nav.push(data.cid)
      }
    }

    async function handleSort(
      order: Share.Base.Sorter['o'],
      asc: Share.Base.Sorter['asc'],
      fc_mix: Share.Base.Sorter['fc_mix'],
    ) {
      await explorer.changeSort(order, asc, fc_mix)
    }

    function parentButton() {
      return (
        <Tooltip content="返回上级目录">
          <Button
            aria-label="返回上级目录"
            variant="glass-floating"
            shape="circle"
            class="shrink-0"
            disabled={!parent.value}
            onClick={() => parent.value && handleClickLocation(parent.value.cid)}
          >
            <Icon class="text-xl" name={I.BACK_DIR} />
          </Button>
        </Tooltip>
      )
    }

    function trail(desktop = false) {
      return (
        <div
          class={[
            'ui-z-raised relative min-w-0',
            desktop ? '-ml-6 flex-1 pl-6' : 'px-6 py-2',
          ]}
          data-file-browser-path
        >
          <div class="flex min-w-0 items-center gap-3">
            {parentButton()}
            <div class="min-w-0 flex-1 overflow-x-clip overflow-y-visible">
              <LocationTrail
                floating
                path={explorer.path.value ?? []}
                size="sm"
                onPathClick={handleClickPath}
              />
            </div>
          </div>
        </div>
      )
    }

    return () => (
      <div
        ref={scrollRef}
        class={[
          ...scrollbar(),
          'relative grid h-full min-h-0 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] overflow-y-auto sm:grid-cols-[13rem_minmax(0,1fr)]',
        ]}
        data-file-browser-scroll
      >
        <DialogHeader class="file-browser__header sm:col-span-2">
          <span
            aria-hidden="true"
            class="bg-base-200 pointer-events-none absolute inset-y-0 left-0 z-0 hidden w-52 sm:block"
            data-app-file-browser-location-backdrop
          />
          <div
            class="relative flex min-h-15 items-center sm:grid sm:grid-cols-[13rem_minmax(0,1fr)]"
            data-file-browser-header-row
          >
            <h2
              class={[
                'ui-z-raised flex h-15 min-w-0 flex-1 items-center truncate px-6 text-lg leading-[1.4] font-semibold sm:col-start-1 sm:w-full',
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
              {!isMobile.value && trail(true)}

              <div
                class={[
                  'ml-auto flex min-w-0 items-center gap-2',
                  isMobile.value && searchExpanded.value ? 'flex-1' : 'shrink-0',
                ]}
              >
                {showSearchBox.value && (
                  <label
                    class={[
                      'input input-ghost bg-base-content/10 focus-within:bg-base-content/15 h-9 rounded-full',
                      isMobile.value ? 'flex-1' : 'w-sm max-w-[60vw]',
                    ]}
                  >
                    <Icon class="text-base-content/55 shrink-0 text-2xl" name={I.SEARCH} />
                    <input
                      ref={searchInputRef}
                      class="grow bg-transparent text-sm"
                      value={keywordInput.value}
                      type="text"
                      placeholder="搜索目录"
                      onInput={e => keywordInput.value = (e.target as HTMLInputElement).value}
                      onKeyup={(e: KeyboardEvent) => {
                        if (e.key !== 'Enter')
                          return
                        keyword.value = keywordInput.value
                        if (props.keyword)
                          props.keyword.value = keywordInput.value
                      }}
                    />
                    {keywordInput.value && (
                      <Button
                        variant="ghost"
                        size="xs"
                        shape="circle"
                        title="清空搜索"
                        onClick={clearKeyword}
                      >
                        <Icon class="text-base-content/65 text-base" name={I.CLOSE} />
                      </Button>
                    )}
                  </label>
                )}

                {searchExpanded.value && (
                  <Button
                    variant="ghost"
                    size="sm"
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
                      variant="glass-floating"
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
                            variant="glass-floating"
                            shape="circle"
                            class="shrink-0"
                            onClick={openTools}
                          >
                            <Icon class="text-xl" name={I.MORE} />
                          </Button>
                        </Tooltip>
                      )
                    : (
                        <FileMenu class="ui-z-elevated relative shrink-0">
                          <FileNewFolderButton onClick={handleNewFolder}></FileNewFolderButton>
                          <FilePageSizeSelector
                            currentPageSize={size.value}
                            onChangePageSize={explorer.changeSize}
                          />
                          <FileSortSelector
                            asc={explorer.asc.value || 0}
                            fc_mix={explorer.fcMix.value || 0}
                            order={explorer.order.value || 'user_ptime'}
                            onSort={handleSort}
                          />
                          <FileViewType
                            value={viewType.value}
                            onUpdateValue={(e: 'list' | 'card') => viewType.value = e}
                          />
                        </FileMenu>
                      )
                )}
              </div>
            </div>
          </div>

          {isMobile.value && (
            <div class="flex items-center gap-3 px-4 pb-2" data-file-browser-path>
              {parentButton()}
              <Button
                aria-haspopup="dialog"
                aria-label={`切换保存位置，当前：${currentLocation.value}`}
                variant="ghost"
                class="bg-base-content/5 hover:bg-base-content/10 h-10 min-w-0 flex-1 justify-between rounded-xl px-3"
                data-file-browser-location-trigger
                onClick={openLocations}
              >
                <span class="flex min-w-0 items-center gap-2">
                  <Icon class="text-base-content/60 shrink-0" name={I.ALL_FILE} size="sm" />
                  <span class="truncate text-sm font-medium">{currentLocation.value}</span>
                </span>
                <Icon class="text-base-content/50 shrink-0" name={I.CHEVRON_DOWN} size="sm" />
              </Button>
            </div>
          )}
        </DialogHeader>

        <FileBrowserLocations
          class="ui-z-raised hidden overflow-y-auto sm:sticky sm:top-[calc(var(--ui-dialog-handle-size)+3.75rem)] sm:col-start-1 sm:row-start-2 sm:block sm:h-full"
          activeCid={keyword.value ? '' : nav.cid.value}
          groups={props.locations.groups.value}
          variant="rail"
          onOpen={handleClickLocation}
          onRetry={key => void props.locations.retry(key)}
        />
        <FileList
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
            sm:[&>[role=list]]:pb-36
          "
          loading={explorer.loading.value}
          refreshing={explorer.refreshing.value}
          error={explorer.error.value ?? null}
          empty={!explorer.loading.value && explorer.items.value.length === 0}
        >
          {{
            item: ({ item, index }: { item: Share.Entity.FilesItem, index: number }) => (
              <FileItem
                class="data-[view-type=list]:px-6"
                key={getFilesItemId(item)}
                data={item}
                index={index}
                setsize={explorer.items.value.length}
                pathSelect={true}
                viewType={viewType.value}
                cid={source.cid.value}
                order={explorer.order.value}
                asc={explorer.asc.value}
                onClick={() => handleClickItem(item)}
                onContextmenu={(e: MouseEvent) => handleContextmenu(item, e)}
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

export default FileBroswer
