import type { ResponsivePanelActions, ResponsivePanelTrigger } from '@115master/ui'
import type { PropType } from 'vue'
import type { useRecent } from './useRecent'
import type { DriveView } from '@/gallery/useDriveView'
import { ActionRow, Button, Dialog, FieldGroup, FieldRow, Header, HeaderEnd, HeaderStart, Loading, NavigationStack, ResponsivePanel, SegmentedControl, Tooltip } from '@115master/ui'
import { computed, defineComponent, inject, ref, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { driveHistoryKey } from '@/app/driveHistory'
import FilePageSizeField from '@/components/FilePageSizeField'
import { FileFilterSelector, FilterOptions } from '@/components/FileSortSelector'
import { FAVORITE_ONLY_LABEL, getFileFilterPresentation } from '@/components/FileSortSelector/config'
import { SortChoices } from '@/components/FileSortSelector/SortOptions'
import DriveLayoutMenu from '@/components/FileViewType/DriveLayoutMenu'
import SearchPalette from '@/components/GlobalSearch/SearchPalette'
import LocationCapsule from '@/components/LocationCapsule/LocationCapsule'
import LocationRefresh from '@/components/LocationCapsule/LocationRefresh'
import { TagFilterOptions, TagFilterSelector } from '@/components/TagFilterSelector'
import { DRIVE_VIEWS } from '@/gallery/useDriveView'
import { useAppCompact } from '@/hooks/useAppCompact'
import { createSearch } from '@/hooks/useGlobalSearch'
import { I, Icon } from '@/icons'
import { searchFilters } from '@/utils/searchFilters'

type Recent = ReturnType<typeof useRecent>
const titles = { menu: '更多操作', tags: '标签筛选', sort: '排序', filter: '筛选' }

function playbackStatus(type: string) {
  return type === 'finished' || type === 'unfinished' ? type : 'all'
}

function useRecentSearch(recent: Recent, back?: () => boolean) {
  const editor = createSearch(useRouter())
  const local = ref(true)
  const searching = ref(recent.searchVisit || !!recent.keyword.value)
  const { status, tags, keyword, starred } = recent

  function reset() {
    local.value = true
    editor.reset()
    editor.word.value = keyword.value
    editor.filters.value = {
      ...searchFilters(),
      type: status.value === 'all' ? '' : status.value,
      tags: [...tags.value],
      star: starred.value,
    }
  }

  function open(command?: string) {
    reset()
    editor.command.value = command
    editor.show.value = true
  }

  async function submit(input = editor.word.value) {
    if (!local.value)
      return editor.submit(input)
    const term = input.trim()
    if (!term && !editor.filtered.value)
      return false
    const filters = editor.filters.value
    if (back && !recent.searchVisit) {
      editor.close()
      return recent.search({
        keyword: term,
        status: playbackStatus(filters.type),
        starred: filters.star,
        tags: [...filters.tags],
        ascending: recent.ascending.value,
      })
    }
    status.value = playbackStatus(filters.type)
    tags.value = [...filters.tags]
    starred.value = filters.star
    keyword.value = term
    searching.value = true
    editor.close()
    return true
  }

  watch([keyword, status, tags, starred, editor.show], () => {
    if (!editor.show.value) {
      reset()
      if (!keyword.value && !editor.filtered.value)
        searching.value = false
    }
  }, { immediate: true })

  function leave() {
    if (recent.searchVisit && back?.())
      return
    searching.value = false
    editor.close()
    recent.clearFilters()
  }

  return { search: { ...editor, submit, open: () => open() }, local, searching, open, leave }
}

export default defineComponent({
  name: 'RecentToolbar',
  props: {
    recent: { type: Object as PropType<Recent>, required: true },
    active: Boolean,
  },
  setup(props) {
    const router = useRouter()
    const history = inject(driveHistoryKey, undefined)
    const compact = useAppCompact()
    const recent = props.recent
    const { view, ascending, status, tags, starred, page, size, total, loading, refreshing, error } = recent
    const { search, local, searching, open, leave } = useRecentSearch(recent, history?.back)
    const moreOpen = ref(false)
    const panel = ref<keyof typeof titles>('menu')
    const draft = shallowRef<string[]>([])
    const sortName = computed(() => ascending.value ? '最早观看' : '最近观看')
    const filterProps = computed(() => ({
      recent: true,
      value: status.value === 'all' ? '' : status.value,
      showStar: true,
      star: starred.value,
      onStar: (value: boolean) => starred.value = value,
    }))
    const filter = computed(() => getFileFilterPresentation({ recent: true, type: filterProps.value.value, favoriteOnly: starred.value }))
    const updateView = (value: DriveView) => view.value = value
    const changeStatus = (value: string) => status.value = playbackStatus(value)
    const changeTags = (ids: string[]) => tags.value = ids
    const back = () => panel.value = 'menu'
    const close = () => moreOpen.value = false
    const manage = () => {
      close()
      void router.push('/tags')
    }

    watch(() => props.active, (active) => {
      if (!active) {
        search.close()
        close()
      }
    })
    watch(error, (message) => {
      if (message) {
        searching.value = false
        search.close()
        close()
        draft.value = []
      }
    })

    function sortOptions(done: () => void) {
      const options = [true, false].map(asc => ({
        name: asc ? '最早观看' : '最近观看',
        value: asc ? 'asc' : 'desc',
        typeIcon: I.SORT_OPENED,
        checked: asc === ascending.value,
        select: () => {
          ascending.value = asc
          done()
        },
      }))
      return <SortChoices options={options} />
    }

    function tools() {
      if (panel.value === 'tags') {
        return (
          <div class="drive-tag-filter -mx-5 -mt-4 pb-24">
            <TagFilterOptions actions={false} scrollable={false} value={draft.value} onUpdateValue={ids => draft.value = ids} onManage={manage} />
          </div>
        )
      }
      if (panel.value === 'sort')
        return <div class="-mx-5">{sortOptions(back)}</div>
      if (panel.value === 'filter') {
        return (
          <div class="-mx-5">
            <FilterOptions
              {...filterProps.value}
              onFilter={(value) => {
                changeStatus(value)
                back()
              }}
            />
          </div>
        )
      }

      const rows = [
        { key: 'tags', icon: I.TAG, text: tags.value.length ? `已选 ${tags.value.length} 个` : '未选择' },
        { key: 'sort', icon: I.SORT, text: sortName.value },
        { key: 'filter', icon: filter.value.icon, text: filter.value.summary },
      ] as const
      return (
        <section class="w-full space-y-3" role="group" aria-label="更多操作设置">
          <FieldGroup>
            {rows.filter(row => !searching.value || row.key === 'sort').map(row => (
              <ActionRow
                key={row.key}
                label={titles[row.key]}
                aria-label={`${titles[row.key]}，${row.key === 'tags' ? '' : '当前'}${row.text}`}
                onClick={() => {
                  if (row.key === 'tags')
                    draft.value = [...tags.value]
                  panel.value = row.key
                }}
              >
                {{
                  leading: () => <Icon class="ui-text-muted text-lg" name={row.icon} aria-hidden="true" />,
                  trailing: () => row.text,
                }}
              </ActionRow>
            ))}
          </FieldGroup>
          {!searching.value && (
            <FieldGroup>
              <FieldRow label="布局" htmlFor={false}>
                <SegmentedControl<DriveView, (typeof DRIVE_VIEWS)[number]>
                  aria-label="布局"
                  class="shrink-0"
                  options={DRIVE_VIEWS}
                  modelValue={view.value}
                  onUpdate:modelValue={updateView}
                  v-slots={{
                    option: ({ option }) => (
                      <span class="flex min-w-14 items-center justify-center gap-1.5">
                        <Icon name={option.icon} aria-hidden="true" />
                        {option.label}
                      </span>
                    ),
                  }}
                />
              </FieldRow>
            </FieldGroup>
          )}
          {recent.paginated.value && (compact.value || !searching.value) && <FilePageSizeField value={size.value} onChange={value => size.value = value} />}
        </section>
      )
    }

    function more() {
      return (
        <Button
          aria-label="更多操作"
          aria-expanded={moreOpen.value}
          aria-haspopup="dialog"
          variant="ghost"
          shape="circle"
          class="app-compact:size-11 size-10 pointer-coarse:size-11"
          onClick={() => {
            back()
            moreOpen.value = true
          }}
        >
          <Icon class="text-xl" name={I.MORE} />
        </Button>
      )
    }

    function moreDialog() {
      const full = !searching.value
      return (
        <Dialog open={moreOpen.value} label="更多操作" inset={false} size={full ? 'lg' : 'md'} onUpdate:open={value => moreOpen.value = value} onClosed={back}>
          {{
            default: () => (
              <NavigationStack
                fill={full}
                immersive={full}
                edgeFade={panel.value === 'tags' || undefined}
                class={full ? 'h-[min(32rem,calc(100dvh-1rem))] w-full' : 'max-h-[calc(100dvh-1rem)] w-full'}
                title={titles[panel.value]}
                pageKey={panel.value}
                depth={panel.value === 'menu' ? 0 : 1}
                canGoBack={panel.value !== 'menu'}
                backLabel="返回更多操作"
                closeLabel="关闭更多操作"
                onBack={back}
                onDismiss={close}
              >
                {tools()}
              </NavigationStack>
            ),
            actions: panel.value === 'tags'
              ? () => (
                  <>
                    <span class="ui-text-muted w-full basis-full text-xs max-sm:[&~.ui-button]:basis-0">{`已选 ${draft.value.length} 个`}</span>
                    <Button variant="ghost" size="sm" onClick={back}>取消</Button>
                    <Button
                      color="primary"
                      size="sm"
                      onClick={() => {
                        changeTags(draft.value)
                        close()
                      }}
                    >
                      应用筛选
                    </Button>
                  </>
                )
              : undefined,
          }}
        </Dialog>
      )
    }

    function chips() {
      const chips = [
        { key: 'tags', label: '标签', text: `标签 ${tags.value.length}`, icon: I.TAG, show: tags.value.length, clear: () => changeTags([]) },
        { key: 'star', label: '收藏', text: FAVORITE_ONLY_LABEL, icon: I.BOOKMARK_FILL, show: starred.value, clear: () => starred.value = false },
        { key: 'filter', label: '播放状态', text: filter.value.option.name, icon: filter.value.option.icon, show: status.value !== 'all', clear: () => changeStatus('') },
      ] as const
      if (!chips.some(chip => chip.show))
        return
      return (
        <div aria-label="已应用筛选" class={['flex gap-2 overflow-x-auto px-(--main-content-gutter) pb-2 whitespace-nowrap', !searching.value && 'not-app-compact:min-[480px]:hidden']}>
          {chips.map(chip => !!chip.show && (
            <span class="bg-primary/10 text-primary inline-flex h-8 shrink-0 items-center rounded-full" key={chip.key}>
              <button
                type="button"
                aria-label={`编辑${chip.label}筛选，当前${chip.text}`}
                class="flex h-8 items-center gap-1.5 rounded-l-full pl-3 text-sm font-medium"
                onClick={() => {
                  if (searching.value && chip.key !== 'star') {
                    open(chip.key === 'tags' ? '#' : '@type:')
                    return
                  }
                  draft.value = [...tags.value]
                  panel.value = chip.key === 'tags' ? 'tags' : 'filter'
                  moreOpen.value = true
                }}
              >
                <Icon name={chip.icon} aria-hidden="true" />
                {chip.text}
              </button>
              <button type="button" aria-label={`清除${chip.label}筛选`} class="hover:bg-primary/10 flex size-8 items-center justify-center rounded-r-full" onClick={chip.clear}>
                <Icon name={I.CLOSE} aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      )
    }

    function searchHeader() {
      const offset = (page.value - 1) * size.value
      return (
        <Header class="drive-header">
          <div class="flex w-full min-w-0 flex-col gap-2">
            <div class="drive-search-bar">
              <div class="drive-search-title flex min-w-0 items-center gap-2">
                <Button aria-label="返回上一页" variant="ghost" shape="circle" class="size-10 shrink-0" onClick={leave}>
                  <Icon name={I.LEFT} size="sm" aria-hidden="true" />
                </Button>
                <h1 class="text-base font-medium whitespace-nowrap">搜索</h1>
              </div>
              <div class="drive-search-input min-w-0">
                <SearchPalette inline active={props.active} search={search} recentScope={local} />
              </div>
              <div class="drive-search-actions flex items-center justify-end gap-2">
                <DriveLayoutMenu active={props.active} value={view.value} onUpdateValue={updateView} />
                {more()}
              </div>
            </div>
            <div class="drive-search-conditions flex flex-wrap items-center gap-x-2 gap-y-1" aria-label="搜索条件">
              <Button aria-label="筛选" variant="ghost" size="sm" class="gap-1.5 px-3 text-xs font-normal" onClick={() => open('@')}>
                <Icon name={I.FILTER} size="xs" aria-hidden="true" />
                筛选
              </Button>
              <Button aria-label="修改搜索范围：最近播放" variant="ghost" size="sm" class="gap-1.5 px-2 text-xs font-normal" onClick={() => open('@scope:')}>
                <Icon name={I.HISTORY} size="xs" class="ui-text-muted" aria-hidden="true" />
                最近播放
                <Icon name={I.EXPAND} size="xs" class="ui-text-muted" aria-hidden="true" />
              </Button>
              <span role="status" aria-label="搜索状态" class="ui-text-muted ml-auto text-xs whitespace-nowrap tabular-nums">
                {loading.value || refreshing.value
                  ? <Loading variant="spinner" size="xs" tone="neutral" label="搜索中" />
                  : recent.paginated.value && total.value ? `${offset + 1}–${Math.min(offset + size.value, total.value)} / 共 ${total.value} 项` : `${total.value} 项结果`}
              </span>
            </div>
          </div>
        </Header>
      )
    }

    function header() {
      return (
        <Header class="drive-header">
          <HeaderStart>
            {history?.canBack.value && (
              <Button aria-label="返回上一页" variant="ghost" shape="circle" class="size-10 shrink-0" onClick={() => history.back()}>
                <Icon name={I.LEFT} size="sm" aria-hidden="true" />
              </Button>
            )}
            <LocationCapsule
              v-slots={{
                actions: () => (
                  <LocationRefresh
                    disabled={loading.value || refreshing.value || !recent.retryable.value}
                    onRefresh={() => void recent.refresh()}
                  />
                ),
              }}
            >
              <div class="flex min-h-8 min-w-0 items-center gap-2 pr-1.5 pl-2 pointer-coarse:pr-0">
                <Icon name={I.HISTORY} size="md" class="ui-text-muted shrink-0 max-[360px]:hidden" aria-hidden="true" />
                <h1 class="truncate text-sm font-medium">最近播放</h1>
              </div>
            </LocationCapsule>
          </HeaderStart>
          {props.active && !error.value && !loading.value && (
            <HeaderEnd class="ml-auto">
              <Tooltip content="搜索">
                <Button aria-label="搜索" variant="ghost" shape="circle" class="app-compact:size-11 pointer-coarse:size-11" onClick={search.open}>
                  <Icon class="text-xl" name={I.SEARCH} />
                </Button>
              </Tooltip>
              {compact.value
                ? more()
                : (
                    <>
                      <div class="hidden @[480px]:inline-flex">
                        <TagFilterSelector value={tags.value} onApply={changeTags} onManage={manage} />
                      </div>
                      <div class="hidden @[480px]:inline-flex">
                        <FileFilterSelector {...filterProps.value} onFilter={changeStatus} />
                      </div>
                      <div class="hidden @[480px]:inline-flex">
                        <ResponsivePanel title="排序">
                          {{
                            target: (trigger: ResponsivePanelTrigger) => (
                              <Tooltip content="排序">
                                <Button {...trigger} variant="ghost" shape="circle" aria-label={`当前排序：${sortName.value}`}>
                                  <span class="relative inline-flex items-center">
                                    <span class="bg-primary absolute top-0 -left-1 size-1.5 -translate-y-1/2 rounded-full" />
                                    <Icon class="text-xl" name={I.SORT} />
                                  </span>
                                </Button>
                              </Tooltip>
                            ),
                            default: ({ close }: ResponsivePanelActions) => sortOptions(close),
                          }}
                        </ResponsivePanel>
                      </div>
                      <div class="hidden @[480px]:inline-flex"><DriveLayoutMenu active={props.active} value={view.value} onUpdateValue={updateView} /></div>
                      <div class="@[480px]:hidden">{more()}</div>
                    </>
                  )}
            </HeaderEnd>
          )}
        </Header>
      )
    }

    return () => (
      <>
        {searching.value && !error.value ? searchHeader() : header()}
        {!error.value && !loading.value && chips()}
        {props.active && !error.value && !loading.value && !searching.value && <SearchPalette search={search} recentScope={local} />}
        {props.active && !error.value && moreDialog()}
      </>
    )
  },
})
