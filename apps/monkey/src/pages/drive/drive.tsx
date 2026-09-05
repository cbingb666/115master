import type { Share } from '@115master/drive115'
import type { ResponsivePanelActions, ResponsivePanelTrigger } from '@115master/ui'
import { ActionMenu, Button, DndMonitor, FloatingDock, Header, HeaderEnd, HeaderStart, Pagination, ResponsivePanel, SelectionHeader, Tooltip } from '@115master/ui'
import { breakpointsTailwind, useBreakpoints, useStorage, useTitle } from '@vueuse/core'
import { computed, defineComponent, onBeforeMount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useAppModal } from '@/app/modal'
import { router } from '@/app/router'
import {
  ActionBar,
  FileItem,
  FileList,
  FileNewFolderButton,
  FilePageSizeSelector,
  FileSortSelector,
  FileViewType,
  Layout,
  LocationTrail,
  Main,
  PageSizeOptions,
  Sider,
  SiderContent,
  SortFilterPanel,
  useFilePreview,
  useFileSelection,
} from '@/components'
import { PAGINATION_LABELS } from '@/constants'
import { useDriveAction } from '@/hooks/useDriveAction'
import { useGlobalSearch } from '@/hooks/useGlobalSearch'
import { I, Icon } from '@/icons'
import { useDriveStore } from '@/store/driveList'
import { getFilesItemId } from '@/utils/filesItem'
import { openFilesItem } from '@/utils/openFilesItem'
import { useDrivePageActions } from './useDrivePageActions'
import './drive.css'

const Drive = defineComponent({
  name: 'Drive',
  setup: () => {
    useTitle('115Master')

    const store = useDriveStore()
    const modal = useAppModal()
    const search = useGlobalSearch()
    const bp = useBreakpoints(breakpointsTailwind)
    const desktop = bp.greater('sm')
    const searchTooltip = computed(() => desktop.value ? '搜索 (⌘K)' : '搜索')
    const route = useRoute()
    const viewType = useStorage<'list' | 'card'>('115Master_drive_view_type', 'card')
    const more = ref<'menu' | 'sort'>('menu')
    const items = computed(() => store.items)
    const isSearch = computed(() => store.nav.area === 'search')
    const paginated = computed(() => store.mode === 'pagination')
    const path = computed(() => {
      if (store.query.tags || store.nav.area !== 'all')
        return store.path ?? []
      return (store.path ?? []).map((item, index) => index === 0 ? { ...item, name: '全部' } : item)
    })
    const icon = computed(() => {
      if (store.query.tags)
        return I.TAG
      if (store.nav.area === 'star')
        return I.STAR
      if (store.nav.area === 'all')
        return I.ALL_FILE
      return undefined
    })
    const actions = useDrivePageActions(store, useDriveAction())

    function handleClickPath(data: Share.Entity.PathItem) {
      if (isSearch.value)
        return
      router.push({ name: 'drive', params: { cid: data.cid === '0' ? '' : data.cid } })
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
      container: () => mainRef.value?.el,
    })

    /** 确认移动后退出多选，取消时保留当前选择 */
    function handleDragMove(cid: string, originItems: Share.Entity.FilesItem[]) {
      return actions.dragMove(cid, originItems, exitSelectMode)
    }

    const sorter = computed(() => ({
      asc: store.asc ?? 0,
      fc_mix: store.fc_mix ?? 0,
      order: store.order ?? 'user_ptime',
    }))
    const page = computed(() => ({
      currentPageSize: store.query.size,
      onChangePageSize: store.changeSize,
    }))

    function renderHeader(dragging: boolean) {
      // 拖拽期间冻结在多选头部之外：保住面包屑投放目标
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
            <LocationTrail
              icon={icon.value}
              path={path.value}
              onDragMove={handleDragMove}
              onPathClick={handleClickPath}
            />
          </HeaderStart>
          <HeaderEnd>
            <Tooltip content={searchTooltip.value}>
              <Button variant="glass-floating" shape="circle" onClick={() => search.open()}>
                <Icon class="text-xl" name={I.SEARCH} />
              </Button>
            </Tooltip>
            {isSearch.value
              ? paginated.value && <FilePageSizeSelector {...page.value} />
              : (
                  <>
                    <div class="hidden @[480px]:inline-flex">
                      <FileNewFolderButton onClick={actions.newFolder} />
                    </div>
                    {paginated.value && (
                      <div class="hidden @[480px]:inline-flex">
                        <FilePageSizeSelector {...page.value} />
                      </div>
                    )}
                    <div class="hidden @[480px]:inline-flex">
                      <FileSortSelector
                        {...sorter.value}
                        filter={store.query.type}
                        tags={store.tagIds}
                        onFilter={store.changeType}
                        onTags={store.changeTags}
                        onManageTags={() => router.push('/tags')}
                        onSort={store.changeSort}
                      />
                    </div>
                  </>
                )}
            <FileViewType
              value={viewType.value}
              onUpdateValue={(e: 'list' | 'card') => viewType.value = e}
            />
            {!isSearch.value && (
              <div class="@[480px]:hidden">
                <ResponsivePanel title="更多操作">
                  {{
                    target: (trigger: ResponsivePanelTrigger) => (
                      <Button
                        variant="glass-floating"
                        shape="circle"
                        {...{
                          ...trigger,
                          onClick: () => {
                            if (!trigger['aria-expanded'])
                              more.value = 'menu'
                            trigger.onClick()
                          },
                        }}
                      >
                        <Icon class="text-xl" name={I.MORE} />
                      </Button>
                    ),
                    default: ({ close }: ResponsivePanelActions) => {
                      const done = () => {
                        more.value = 'menu'
                        close()
                      }

                      if (more.value === 'sort') {
                        return (
                          <div class="w-full">
                            <header class="flex items-center gap-2 px-2 pt-2">
                              <Button variant="ghost" size="sm" onClick={() => more.value = 'menu'}>
                                返回
                              </Button>
                              <h3 class="text-base font-semibold">排序 / 筛选</h3>
                            </header>
                            <SortFilterPanel
                              {...sorter.value}
                              value={store.query.type}
                              tags={store.tagIds}
                              onFilter={(value) => {
                                store.changeType(value)
                                done()
                              }}
                              onTags={(ids) => {
                                store.changeTags(ids)
                                done()
                              }}
                              onCancelTags={done}
                              onManageTags={() => router.push('/tags')}
                              onSort={(order, asc, fc_mix) => {
                                store.changeSort(order, asc, fc_mix)
                                done()
                              }}
                            />
                          </div>
                        )
                      }

                      return (
                        <ul class="menu w-full p-2 sm:w-64" role="menu" aria-label="更多操作">
                          <li>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                actions.newFolder()
                                done()
                              }}
                            >
                              <Icon class="text-lg" name={I.NEW_FOLDER} />
                              <span class="ml-2">新建文件夹</span>
                            </button>
                          </li>
                          <li>
                            <button type="button" role="menuitem" onClick={() => more.value = 'sort'}>
                              <Icon class="text-lg" name={I.SORT} />
                              <span class="ml-2">排序 / 筛选</span>
                            </button>
                          </li>
                          {paginated.value && (
                            <li>
                              <details>
                                <summary>
                                  <Icon class="text-lg" name={I.DOCUMENT} />
                                  <span class="ml-2">每页</span>
                                </summary>
                                <ul>
                                  <PageSizeOptions
                                    currentPageSize={page.value.currentPageSize}
                                    onChangePageSize={(size) => {
                                      page.value.onChangePageSize(size)
                                      done()
                                    }}
                                  />
                                </ul>
                              </details>
                            </li>
                          )}
                        </ul>
                      )
                    },
                  }}
                </ResponsivePanel>
              </div>
            )}
          </HeaderEnd>
        </Header>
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
          onLoadMore={store.loadMore}
        >
          {{
            item: ({ item, index }: { item: Share.Entity.FilesItem, index: number }) => (
              <FileItem
                class="data-[view-type=list]:px-(--main-content-gutter)"
                key={getFilesItemId(item)}
                index={index}
                setsize={items.value.length}
                viewType={viewType.value}
                selectMode={selectMode.value}
                cid={store.nav.cid}
                order={store.order}
                asc={store.asc}
                {...itemProps(item, dragging)}
                onPreview={() => preview(item)}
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
      exitSelectMode()
    })

    onBeforeMount(() => {
      if (route.query.offline_url)
        actions.cloudDownload(route.query.offline_url as string)
    })

    return () => (
      <DndMonitor>
        {{ default: ({ active }: { active: boolean }) => (
          <div
            class="drive-page flex h-full flex-col [--main-content-gutter:calc(var(--spacing)*4)] [--ui-header-gutter:calc(var(--spacing)*2)]"
          >
            <Layout class="[--navbar-frosted-glass-height:var(--navbar-height)]">
              <Sider>
                <SiderContent />
              </Sider>
              <Main ref={mainRef} class="relative flex min-h-screen flex-col">
                {renderHeader(active)}
                {renderList(active)}
                {renderBottom()}
              </Main>
            </Layout>
          </div>
        ) }}
      </DndMonitor>
    )
  },
})

export default Drive
