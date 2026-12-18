import type { ActionMenuGroup } from '@115master/ui'
import { ActionMenu, Button, Empty, errorFeedback, FloatingDock, Header, HeaderEnd, HeaderStart, Input, Pill, SelectionHeader, Skeleton, StatusFeedback } from '@115master/ui'
import { useTitle } from '@vueuse/core'
import { useRouteQuery } from '@vueuse/router'
import { computed, defineComponent, onBeforeMount, ref, watch } from 'vue'
import { useAppModal } from '@/app/modal'
import { router } from '@/app/router'
import { useSpaceReady } from '@/app/spaceReady'
import {
  ActionBar,
  Main,
  useToast,
} from '@/components'
import { useTagManagement } from '@/hooks/useTagManagement'
import { I, Icon } from '@/icons'
import { useTagStore } from '@/store/tagList'
import { actionIcon } from '@/utils/action'
import { encodeTagIds } from '@/utils/tagFilter'
import TagItem from './TagItem'
import { useTagSelection } from './useTagSelection'

const TAG_SKELETON_WIDTHS = ['w-28', 'w-40', 'w-24', 'w-36', 'w-32', 'w-44'] as const

const Tags = defineComponent({
  name: 'Tags',
  setup: () => {
    useTitle('标签 · 115Master')

    const store = useTagStore()
    useSpaceReady(() => !store.loading && !store.error)
    const modal = useAppModal()
    const commands = useTagManagement()
    const toast = useToast()

    /** URL ↔ 搜索词桥接（store 自身不依赖 router，便于 node 环境测试） */
    const keyword = useRouteQuery<string>('keyword', '', { mode: 'push' })
    watch(keyword, v => store.setKeyword(v), { immediate: true })

    onBeforeMount(() => {
      if (!store.loading)
        void store.load()
    })

    /** 框选 / 点空白容器：列表可视区（不含 SelectionHeader，避免点头部按钮被误判为点空白） */
    const listRef = ref<HTMLElement>()
    const multi = useTagSelection(
      store,
      () => listRef.value,
      tag => router.push({ name: 'drive', query: { tags: tag.id } }),
    )

    async function deleteBatch() {
      const ids = store.selectedIds
      if (ids.length === 0)
        return
      // 单选走单个删除的文案（标题/内容带标签名）
      if (ids.length === 1) {
        const tag = store.tags.find(t => t.id === ids[0])
        if (tag)
          return commands.remove(tag)
      }
      const confirmed = await modal.confirm({
        title: '批量删除标签',
        content: `将删除 ${ids.length} 个标签，并从所有关联文件移除，且不可恢复。`,
        confirmText: '删除',
        confirmColor: 'error',
        cancelText: '取消',
      })
      if (!confirmed)
        return
      const failed = await store.removeBatch(ids)
      if (failed.length === 0)
        return
      const names = failed
        .map(f => store.tags.find(t => t.id === f.id)?.name ?? f.id)
        .join('、')
      toast.error(`${failed.length} 个删除失败：${names}`)
    }

    async function filterSelected() {
      await router.push({
        name: 'drive',
        query: { tags: encodeTagIds(store.selectedIds) },
      })
      store.clearSelection()
    }

    /** 右键菜单：编辑（仅单选）/ 删除（批量，作用于全部选中） */
    const contextActions = computed<ActionMenuGroup[]>(() => [
      [{
        id: 'edit',
        label: '编辑',
        leading: actionIcon(I.RENAME),
        visible: () => store.selectedCount === 1,
        onSelect: () => {
          const tag = store.filtered.find(t => store.isSelected(t.id))
          if (tag)
            commands.open(tag)
        },
      }],
      [{
        id: 'delete',
        label: '删除',
        leading: actionIcon(I.DELETE),
        tone: 'destructive',
        onSelect: () => deleteBatch(),
      }],
    ])

    /** 底部操作栏：筛选文件 / 编辑（仅单选）/ 批量删除 */
    const batchActions = computed<ActionMenuGroup[]>(() => [[
      {
        id: 'filter',
        label: '筛选文件',
        leading: actionIcon(I.TAG),
        onSelect: filterSelected,
      },
      {
        id: 'edit',
        label: '编辑',
        leading: actionIcon(I.RENAME),
        visible: () => store.selectedCount === 1,
        onSelect: () => {
          const tag = store.filtered.find(t => store.isSelected(t.id))
          if (tag)
            commands.open(tag)
        },
      },
      {
        id: 'delete',
        label: '批量删除',
        leading: actionIcon(I.DELETE),
        tone: 'destructive',
        onSelect: () => deleteBatch(),
      },
    ]])

    function SearchInput() {
      return (
        <Input
          shape="pill"
          class="w-40 sm:w-64"
          value={keyword.value}
          placeholder="搜索标签"
          aria-label="搜索标签"
          onInput={e => keyword.value = (e.target as HTMLInputElement).value}
        >
          {{
            prefix: () => <Icon name={I.SEARCH} class="text-base-content/50 text-lg" />,
            suffix: () => keyword.value && (
              <Button
                variant="ghost"
                size="xs"
                shape="circle"
                title="清除"
                onClick={() => keyword.value = ''}
              >
                <Icon name={I.CLOSE} size="xs" />
              </Button>
            ),
          }}
        </Input>
      )
    }

    function renderHeaderStart() {
      return (
        <Pill
          variant="soft"
          class="ui-text-muted cursor-default"
        >
          <Icon name={I.TAG} size="sm" />
          <span class="truncate">标签</span>
          <span class="text-base-content/50 flex-none text-xs font-normal">{store.tags.length}</span>
        </Pill>
      )
    }

    function ListHeader() {
      if (multi.selectMode.value) {
        return (
          <SelectionHeader
            count={store.selectedCount}
            countLabel="项"
            exitLabel="退出多选"
            onExit={multi.exit}
            allSelected={multi.allSelected.value}
            selectAllLabel="全选"
            onSelectAll={multi.selectAll}
            v-slots={{
              start: renderHeaderStart,
              exitIcon: () => <Icon class="text-xl" name={I.CLOSE} />,
              selectAllIcon: () => <Icon class="text-xl" name={I.SELECT_ALL} />,
            }}
          />
        )
      }
      return (
        <Header>
          <HeaderStart>
            {renderHeaderStart()}
          </HeaderStart>
          <HeaderEnd>
            <SearchInput />
            <Button
              variant="ghost"
              color="primary"
              class="gap-1"
              onClick={() => commands.open()}
            >
              <Icon name={I.PLUS} />
              <span class="hidden sm:inline">新建标签</span>
            </Button>
          </HeaderEnd>
        </Header>
      )
    }

    function ListArea() {
      if (store.error) {
        const feedback = errorFeedback(store.error)
        return (
          <div class="flex flex-1 items-center justify-center pt-2 pb-20">
            <StatusFeedback
              status="error"
              layout="page"
              message="暂时无法加载标签，请稍后重试"
              retryLabel="重试"
              onRetry={() => store.load()}
              detailLabel="技术详情"
              onDetail={() => modal.alert({ title: '错误详情', content: feedback.message })}
            />
          </div>
        )
      }
      const list = store.filtered
      return (
        <div ref={listRef} class="relative flex flex-1 flex-col pb-20">
          {store.loading && (
            <div role="status" class="w-full pt-2">
              <span class="sr-only">正在加载标签…</span>
              <div aria-hidden="true" class="grid w-full grid-cols-1 gap-1">
                {TAG_SKELETON_WIDTHS.map((width, index) => (
                  <div
                    key={index}
                    class={[
                      'flex min-h-14 min-w-0 items-center rounded-xs px-(--main-content-gutter)',
                      index % 2 === 1 && 'bg-base-content/[0.03] dark:bg-base-content/5',
                    ]}
                  >
                    <Skeleton shape="circle" class="mr-3 size-4 flex-none" />
                    <Skeleton shape="line" class={['h-4', width]} />
                  </div>
                ))}
              </div>
            </div>
          )}
          {!store.loading && list.length === 0 && (
            <div class="flex flex-1 flex-col items-center justify-center pt-2">
              <Empty
                layout="page"
                title={store.keyword ? '无匹配标签' : '暂无标签'}
                description={store.keyword ? undefined : '点击右上角「新建标签」'}
                v-slots={{ icon: () => <Icon name={I.TAG} size="custom" /> }}
              />
            </div>
          )}
          {!store.loading && list.length > 0 && (
            <ul class="grid w-full grid-cols-1 gap-1 pt-2">
              {list.map(tag => (
                <TagItem
                  key={tag.id}
                  tag={tag}
                  selected={store.isSelected(tag.id)}
                  selectMode={multi.selectMode.value}
                  {...multi.itemProps(tag)}
                  onToggle={on => multi.set(tag, on)}
                  onMore={e => multi.openContextmenu(tag, e)}
                />
              ))}
            </ul>
          )}
        </div>
      )
    }

    return () => (
      <Main class="relative flex min-h-dvh flex-col">
        <ListHeader />
        <ListArea />
        <div class="ui-z-elevated pointer-events-none fixed right-0 bottom-16 left-(--sider-width) flex items-center justify-center">
          <FloatingDock contentKey={multi.selectMode.value && store.selectedCount > 0 ? 'actions' : null}>
            <ActionBar groups={batchActions.value} />
          </FloatingDock>
        </div>
        <ActionMenu
          aria-label="标签操作"
          groups={contextActions.value}
          open={multi.contextmenuShow.value}
          position={multi.contextmenuPosition.value}
          onUpdate:open={(open) => {
            if (!open)
              multi.closeContextmenu()
          }}
        />
      </Main>
    )
  },
})

export default Tags
