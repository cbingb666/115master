import type { ActionMenuGroup, ContextMenuPosition } from '@115master/ui'
import type { PropType, SlotsType, VNodeChild } from 'vue'
import { Api } from '@115master/drive115'
import { ActionMenu, Button, Empty, Input, scrollbar, StatusFeedback } from '@115master/ui'
import { useResizeObserver } from '@vueuse/core'
import { computed, defineComponent, onMounted, ref, shallowRef, watch } from 'vue'
import { useTagManagement } from '@/hooks/useTagManagement'
import { I, Icon } from '@/icons'
import { useTagStore } from '@/store/tagList'
import { actionIcon } from '@/utils/action'
import { errorFeedback } from '@/utils/errorFeedback'
import { sameSet } from '@/utils/fileTag'
import './TagFilterOptions.css'

const { LabelColor } = Api.TagApi.Req

type TagRowMenu = {
  tagId: string
  to?: HTMLElement
} & (
  | { anchor: HTMLElement, position?: never }
  | { anchor?: never, position: ContextMenuPosition }
)

function modalRoot(element: HTMLElement | null) {
  return element?.closest<HTMLElement>('[data-ui-modal-root]') ?? undefined
}

function stopEnter(event: KeyboardEvent) {
  if (event.key === 'Enter')
    event.stopPropagation()
}

const menuKeyEvents = { onKeydown: stopEnter }

const TagFilterOptions = defineComponent({
  name: 'TagFilterOptions',
  slots: Object as SlotsType<{
    headerActions?: () => VNodeChild
  }>,
  props: {
    value: {
      type: Array as PropType<readonly string[]>,
      required: true,
    },
    onApply: {
      type: Function as PropType<(ids: string[]) => void>,
      default: undefined,
    },
    onCancel: {
      type: Function as PropType<() => void>,
      default: undefined,
    },
    onManage: {
      type: Function as PropType<() => void>,
      default: undefined,
    },
    actions: {
      type: Boolean,
      default: true,
    },
    scrollable: {
      type: Boolean,
      default: true,
    },
    clearableSearch: Boolean,
    onUpdateValue: {
      type: Function as PropType<(ids: string[]) => void>,
      default: undefined,
    },
  },
  setup(props, { slots }) {
    const store = useTagStore()
    const commands = useTagManagement()
    const keyword = ref('')
    const menu = shallowRef<TagRowMenu>()
    const menuTag = computed(() => store.tags.find(tag => tag.id === menu.value?.tagId))

    function prune(values: Iterable<string>) {
      const next = new Set<string>()
      for (const id of values) {
        if (!store.deletedIds.has(id))
          next.add(id)
      }
      return next
    }

    const selected = shallowRef(prune(props.value))
    const header = shallowRef<HTMLElement>()
    const actions = shallowRef<HTMLElement>()
    const height = ref({ header: 0, actions: 0 })
    useResizeObserver([header, actions], () => {
      height.value = {
        header: header.value?.offsetHeight ?? 0,
        actions: actions.value?.offsetHeight ?? 0,
      }
    })
    const list = computed(() => {
      const value = keyword.value.trim().toLowerCase()
      if (!value)
        return store.tags
      return store.tags.filter(tag => tag.name.toLowerCase().includes(value))
    })
    function order(value: Set<string>) {
      const known = store.tags.filter(tag => value.has(tag.id)).map(tag => tag.id)
      const found = new Set(known)
      return [...known, ...[...value].filter(id => !found.has(id)).sort()]
    }
    const ids = computed(() => order(selected.value))

    function update(value: Set<string>) {
      selected.value = value
      props.onUpdateValue?.(order(value))
    }

    function toggle(id: string, on: boolean) {
      const next = new Set(selected.value)
      if (on)
        next.add(id)
      else
        next.delete(id)
      update(next)
    }

    const tagActions: ActionMenuGroup[] = [
      [{
        id: 'edit',
        label: '编辑',
        leading: actionIcon(I.RENAME),
        onSelect: () => {
          if (menuTag.value)
            commands.open(menuTag.value)
        },
      }],
      [{
        id: 'delete',
        label: '删除',
        leading: actionIcon(I.DELETE),
        tone: 'destructive',
        onSelect: () => {
          if (menuTag.value)
            return commands.remove(menuTag.value)
        },
      }],
    ]

    function openMoreMenu(tagId: string, event: MouseEvent) {
      event.stopPropagation()
      const target = event.currentTarget as HTMLElement
      if (menu.value?.tagId === tagId && menu.value.anchor === target) {
        menu.value = undefined
        return
      }
      menu.value = {
        tagId,
        anchor: target,
        to: modalRoot(target),
      }
    }

    function openContextMenu(tagId: string, event: MouseEvent) {
      event.preventDefault()
      event.stopPropagation()
      const target = event.currentTarget as HTMLElement
      menu.value = {
        tagId,
        position: { x: event.clientX, y: event.clientY },
        to: modalRoot(target),
      }
    }

    onMounted(() => {
      if (store.tags.length === 0 && !store.loading)
        void store.load()
    })
    watch(() => props.value, (value, previous) => {
      const next = prune(value)
      if (previous && sameSet(prune(previous), next))
        return
      selected.value = next
    })
    watch(() => store.deletedIds, (deleted) => {
      if (menu.value && deleted.has(menu.value.tagId))
        menu.value = undefined
      if (![...selected.value].some(id => deleted.has(id)))
        return
      update(prune(selected.value))
    })

    const renderClear = () => selected.value.size > 0 && (
      <Button class="shrink-0 sm:rounded-lg" variant="soft" size={props.actions ? 'sm' : 'xs'} onClick={() => update(new Set())}>
        清除
      </Button>
    )

    return () => (
      <section
        class={[
          'tag-filter w-full sm:w-96',
          props.scrollable && 'tag-filter--immersive',
        ]}
        style={{
          '--tag-filter-header-height': `${height.value.header}px`,
          '--tag-filter-actions-height': props.actions ? `${height.value.actions}px` : '0px',
        }}
        aria-label="标签"
      >
        <div ref={header} class="tag-filter__header flex items-center justify-end gap-2 px-4 pt-3 pb-2">
          {store.tags.length > 0 && (
            <Input
              size="sm"
              class="app-field-soft min-w-0 flex-1"
              value={keyword.value}
              placeholder="搜索标签"
              aria-label="搜索标签"
              onInput={(event) => {
                if (event.target instanceof HTMLInputElement)
                  keyword.value = event.target.value
              }}
            >
              {{
                prefix: () => <Icon name={I.SEARCH} size="sm" class="ui-text-muted" aria-hidden="true" />,
                suffix: props.clearableSearch && keyword.value
                  ? () => (
                      <Button
                        variant="ghost"
                        size="xs"
                        shape="circle"
                        aria-label="清除搜索"
                        title="清除搜索"
                        onClick={() => keyword.value = ''}
                      >
                        <Icon name={I.CLOSE} size="xs" />
                      </Button>
                    )
                  : undefined,
              }}
            </Input>
          )}
          {slots.headerActions ? slots.headerActions() : !props.actions && renderClear()}
        </div>

        <div class={['tag-filter__list flex min-h-20 flex-col px-4 pb-3', props.scrollable && scrollbar()]}>
          {store.error
            ? (
                <div class="flex items-center justify-center py-6">
                  <StatusFeedback
                    status="error"
                    {...errorFeedback(store.error)}
                    retryLabel="重试"
                    onRetry={() => store.load()}
                  />
                </div>
              )
            : store.loading
              ? (
                  <div class="flex items-center justify-center py-6" role="status" aria-label="正在加载标签">
                    <span class="loading loading-spinner loading-md text-base-content/40" aria-hidden="true" />
                  </div>
                )
              : store.tags.length === 0
                ? (
                    <Empty description="暂无标签">
                      {{
                        icon: () => <Icon name={I.TAG} size="custom" />,
                        default: () => props.onManage && (
                          <Button class="sm:rounded-lg" variant="ghost" size="sm" onClick={() => props.onManage?.()}>
                            去标签管理
                          </Button>
                        ),
                      }}
                    </Empty>
                  )
                : list.value.length === 0
                  ? <p class="ui-text-muted py-6 text-center text-sm">无匹配标签</p>
                  : (
                      <ul class="-mx-4 flex flex-col gap-0.5">
                        {list.value.map((tag, index) => {
                          const blank = tag.color === LabelColor.Blank
                          const checked = selected.value.has(tag.id)
                          const menuOpen = menu.value?.tagId === tag.id
                          return (
                            <li
                              key={tag.id}
                              class={[
                                'group relative flex min-h-10 items-center pr-4 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:pr-1.5',
                                checked
                                  ? [
                                      'text-primary',
                                      menuOpen ? 'bg-primary/15' : 'bg-primary/10 hover:bg-primary/15',
                                    ]
                                  : menuOpen
                                    ? 'bg-base-content/5 dark:bg-base-content/10'
                                    : [index % 2 === 1 && 'not-hover:bg-base-content/[0.03]', 'hover:bg-base-content/5 dark:hover:bg-base-content/10'],
                              ]}
                              onContextmenu={event => openContextMenu(tag.id, event)}
                            >
                              <label class="flex min-h-10 min-w-0 flex-1 cursor-pointer items-center gap-3 py-1.5 pr-2 pl-6 [@media(pointer:coarse)]:min-h-11">
                                <input
                                  type="checkbox"
                                  class="checkbox checkbox-sm checkbox-primary flex-none"
                                  checked={checked}
                                  onChange={event => toggle(tag.id, (event.target as HTMLInputElement).checked)}
                                />
                                <span
                                  class={[
                                    'size-4 flex-none rounded-full',
                                    blank ? 'border-base-content/30 bg-base-content/5 border' : '',
                                  ]}
                                  style={blank ? undefined : { backgroundColor: tag.color }}
                                />
                                <span class="min-w-0 flex-1 truncate text-sm" title={tag.name}>{tag.name}</span>
                              </label>
                              <Button
                                variant="ghost"
                                size="xs"
                                shape="circle"
                                class={[
                                  'ui-text-muted shrink-0 [@media(pointer:coarse)]:size-11',
                                  !menuOpen && '[@media(hover:hover)]:pointer-events-none [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:pointer-events-auto [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-has-[:focus-visible]:pointer-events-auto [@media(hover:hover)]:group-has-[:focus-visible]:opacity-100',
                                ]}
                                aria-label={`更多操作：${tag.name}`}
                                aria-haspopup="menu"
                                aria-expanded={menuOpen}
                                title="更多"
                                onClick={event => openMoreMenu(tag.id, event)}
                                {...menuKeyEvents}
                              >
                                <Icon name={I.MORE} size="sm" aria-hidden="true" />
                              </Button>
                            </li>
                          )
                        })}
                      </ul>
                    )}
        </div>

        {props.actions && (
          <div ref={actions} class="tag-filter__actions flex items-center justify-between gap-3 px-4 py-3">
            <div class="flex items-center gap-2">
              {renderClear()}
              <span class="ui-text-muted text-xs whitespace-nowrap">{`已选 ${selected.value.size} 个`}</span>
            </div>
            <div class="flex items-center gap-2">
              {props.onCancel && (
                <Button data-cancel-tags="" class="sm:rounded-lg" variant="ghost" size="sm" onClick={() => props.onCancel?.()}>
                  取消
                </Button>
              )}
              {props.onApply && (
                <Button
                  data-apply-tags=""
                  class="sm:rounded-lg"
                  variant="solid"
                  color="primary"
                  size="sm"
                  onClick={() => props.onApply?.(ids.value)}
                >
                  应用筛选
                </Button>
              )}
            </div>
          </div>
        )}

        <ActionMenu
          aria-label="标签操作"
          groups={tagActions}
          open={menu.value !== undefined}
          anchor={menu.value?.anchor}
          position={menu.value?.position}
          placement={menu.value?.anchor ? 'bottom-end' : 'bottom-start'}
          to={menu.value?.to}
          {...menuKeyEvents}
          onUpdate:open={(open) => {
            if (!open)
              menu.value = undefined
          }}
        />
      </section>
    )
  },
})

export default TagFilterOptions
