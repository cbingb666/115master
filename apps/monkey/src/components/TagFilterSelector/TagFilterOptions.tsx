import type { PropType, SlotsType, VNodeChild } from 'vue'
import { Api } from '@115master/drive115'
import { Button, Empty, Input, scrollbar, StatusFeedback } from '@115master/ui'
import { useResizeObserver } from '@vueuse/core'
import { computed, defineComponent, onMounted, ref, shallowRef, watch } from 'vue'
import { I, Icon } from '@/icons'
import { useTagStore } from '@/store/tagList'
import { errorFeedback } from '@/utils/errorFeedback'
import './TagFilterOptions.css'

const { LabelColor } = Api.TagApi.Req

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
    const keyword = ref('')
    const selected = shallowRef(new Set(props.value))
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

    onMounted(() => {
      if (store.tags.length === 0 && !store.loading)
        void store.load()
    })
    watch(() => props.value, value => selected.value = new Set(value))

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
                          return (
                            <li key={tag.id}>
                              <label
                                class={[
                                  'flex min-h-10 cursor-pointer items-center gap-3 px-6 py-1.5',
                                  selected.value.has(tag.id)
                                    ? 'bg-primary/10 hover:bg-primary/15 text-primary'
                                    : [index % 2 === 1 && 'not-hover:bg-base-content/[0.03]', 'hover:bg-base-content/5 dark:hover:bg-base-content/10'],
                                ]}
                              >
                                <input
                                  type="checkbox"
                                  class="checkbox checkbox-sm checkbox-primary flex-none"
                                  checked={selected.value.has(tag.id)}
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
      </section>
    )
  },
})

export default TagFilterOptions
