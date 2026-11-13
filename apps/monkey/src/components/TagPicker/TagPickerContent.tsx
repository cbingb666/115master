import type { PropType } from 'vue'
import { Api } from '@115master/drive115'
import { Button, Empty, Input, scrollbar, StatusFeedback } from '@115master/ui'
import { defineComponent } from 'vue'
import { I, Icon } from '@/icons'
import { useTagStore } from '@/store/tagList'
import { errorFeedback } from '@/utils/errorFeedback'

const { LabelColor } = Api.TagApi.Req

/** 打标签弹窗的勾选 / 提交态（由调用方持有 reactive 对象，组件直接 mutate） */
export interface TagPickerState {
  /** dialog 内独立勾选态（不复用 useTagStore.selected） */
  checked: Set<string>
  /** 提交中（供 onConfirm 防重复触发；不再用于渲染按钮态） */
  submitting: boolean
}

/**
 * 打标签弹窗内容（作为 Modal service `open` 的 content）。
 *
 * 复用 `useTagStore` 作为标签目录数据源（`tags` / `filtered` / `keyword`），
 * 但勾选态用独立的 `state.checked`，**不复用** `useTagStore.selected`
 *（后者服务标签管理页批量删除，复用会跨页污染）。
 *
 * 搜索词经 `useTagStore.keyword` 透传到 `filtered`；其为 dialog 内临时态，
 * 由调用方在打开时重置，不进 URL（区别于标签管理页的 URL 搜索词）。
 *
 * 取消 / 应用按钮由通用 dialog action 提供（`confirmText` / `cancelText` +
 * `onConfirm`），内容区渲染搜索、新建入口与列表。
 */
const TagPickerContent = defineComponent({
  name: 'TagPickerContent',
  props: {
    /** dialog 内独立勾选态 + 提交态（由调用方持有，组件直接 mutate） */
    state: {
      type: Object as PropType<TagPickerState>,
      required: true,
    },
    /** 选中文件标签交集（初始勾选） */
    intersection: {
      type: Object as PropType<Set<string>>,
      required: true,
    },
    onGotoTags: {
      type: Function as PropType<() => void>,
      required: true,
    },
    /** 在当前 modal stack 顶部打开新建标签表单 */
    onCreateTag: {
      type: Function as PropType<() => void>,
      required: true,
    },
  },
  setup(props) {
    const store = useTagStore()

    function toggle(id: string, on: boolean) {
      const next = new Set(props.state.checked)
      if (on)
        next.add(id)
      else
        next.delete(id)
      props.state.checked = next
    }

    return () => {
      const list = store.filtered

      return (
        <div class="flex h-[min(40rem,calc(100dvh-1rem))] min-h-0 flex-col pt-20 sm:h-[min(40rem,calc(100dvh-3rem))] sm:pt-18">
          <div class="mb-3 flex items-center justify-end gap-2 px-5">
            {/* 搜索框：标签库非空时才展示 */}
            {store.tags.length > 0 && (
              <Input
                size="md"
                shape="pill"
                class="app-field-soft min-w-0 flex-1"
                value={store.keyword}
                placeholder="搜索标签"
                aria-label="搜索标签"
                onInput={e => store.setKeyword((e.target as HTMLInputElement).value)}
              >
                {{
                  prefix: () => <Icon name={I.SEARCH} size="sm" class="text-base-content/50" />,
                  suffix: () => store.keyword && (
                    <Button
                      variant="ghost"
                      size="xs"
                      shape="circle"
                      title="清除"
                      onClick={() => store.setKeyword('')}
                    >
                      <Icon name={I.CLOSE} size="xs" />
                    </Button>
                  ),
                }}
              </Input>
            )}
            <Button
              variant="soft"
              color="primary"
              size="md"
              shape="circle"
              class="flex-none"
              aria-label="新建标签"
              title="新建标签"
              onClick={() => props.onCreateTag()}
            >
              <Icon name={I.PLUS} size="sm" />
            </Button>
          </div>

          {/* 列表区：加载 / 错误 / 空目录 / 无匹配 / 列表 */}
          <div class={[...scrollbar(), 'flex min-h-0 flex-1 flex-col overflow-y-auto px-5 pb-24']}>
            {store.error
              ? (
                  <div class="flex items-center justify-center py-10">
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
                    <div class="flex items-center justify-center py-10" role="status" aria-label="正在加载标签">
                      <span class="loading loading-spinner loading-md text-base-content/40" aria-hidden="true" />
                    </div>
                  )
                : store.tags.length === 0
                  ? (
                      <div class="py-6">
                        <Empty description="暂无标签，请先在标签管理页创建">
                          {{
                            icon: () => <Icon name={I.TAG} size="custom" />,
                            default: () => (
                              <Button
                                color="primary"
                                size="sm"
                                class="gap-1"
                                onClick={() => props.onGotoTags()}
                              >
                                <Icon name={I.RIGHT} size="sm" />
                                去创建标签
                              </Button>
                            ),
                          }}
                        </Empty>
                      </div>
                    )
                  : list.length === 0
                    ? (
                        <div class="text-base-content/60 py-10 text-center text-sm">
                          无匹配标签
                        </div>
                      )
                    : (
                        <ul class="flex flex-col gap-1">
                          {list.map((tag) => {
                            const blank = tag.color === LabelColor.Blank
                            const checked = props.state.checked.has(tag.id)
                            return (
                              <li key={tag.id}>
                                <label
                                  class={[
                                    'flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 transition-colors ease-[var(--ui-ease-standard)]',
                                    'hover:bg-base-content/5',
                                  ]}
                                >
                                  <input
                                    type="checkbox"
                                    class="checkbox checkbox-sm checkbox-primary flex-none"
                                    checked={checked}
                                    onChange={e => toggle(tag.id, (e.target as HTMLInputElement).checked)}
                                  />
                                  <span
                                    class={[
                                      'size-4 flex-none rounded-full',
                                      blank ? 'border-base-content/30 bg-base-content/5 border' : '',
                                    ]}
                                    style={blank ? undefined : { backgroundColor: tag.color }}
                                  />
                                  <span class="min-w-0 flex-1 truncate font-medium" title={tag.name}>
                                    {tag.name}
                                  </span>
                                </label>
                              </li>
                            )
                          })}
                        </ul>
                      )}
          </div>
        </div>
      )
    }
  },
})

export default TagPickerContent
