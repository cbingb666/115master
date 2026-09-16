import type { Share } from '@115master/drive115'
import type { PropType } from 'vue'
import { format } from '@115master/utils'
import { computed, defineComponent } from 'vue'
import { router } from '@/app/router'
import { I, Icon } from '@/icons'

const FileItemContent = defineComponent({
  name: 'FileItemContent',
  props: {
    data: {
      type: Object as PropType<Share.Entity.FilesItem>,
      required: true,
    },
    pathSelect: {
      type: Boolean,
      required: true,
    },
  },
  setup(props) {
    const isStarred = computed(() =>
      props.data.m === 1 || props.data.m === '1',
    )
    const isTop = computed(() => props.data.is_top === 1)

    return () => (
      <div
        class="
          flex-1
          group-data-[view-type=card]:grid
          group-data-[view-type=card]:min-w-0
          group-data-[view-type=card]:grid-cols-[1fr_auto]
          group-data-[view-type=card]:grid-rows-[auto_1fr_auto]
          group-data-[view-type=card]:gap-1 group-data-[view-type=card]:p-3
          group-data-[view-type=list]:min-w-0 group-data-[view-type=list]:flex-col
          group-data-[view-type=list]:items-center group-data-[view-type=list]:gap-4
          sm:group-data-[view-type=list]:flex sm:group-data-[view-type=list]:flex-row
        "
      >
        <div class="contents group-data-[view-type=list]:flex group-data-[view-type=list]:min-w-0 group-data-[view-type=list]:flex-1 group-data-[view-type=list]:flex-col">
          {/* 文件名区域 */}
          <span
            class="
              relative min-w-0 text-left
              group-data-[view-type=card]:col-span-2 group-data-[view-type=card]:row-start-1
              group-data-[view-type=list]:flex group-data-[view-type=list]:flex-col
            "
          >
            {/* 文件名 */}
            <span
              class="
                text-base-content min-w-0 wrap-anywhere
                group-data-[view-type=card]:line-clamp-4
                group-data-[view-type=card]:text-sm
                group-data-[view-type=card]:font-medium
                group-data-[view-type=list]:shrink
                group-data-[view-type=list]:truncate
                group-data-[view-type=list]:text-sm
              "
            >
              <span
                title={props.data.ns || props.data.n}
                v-html={props.data.ns || props.data.n}
              >
              </span>
            </span>
            {(isTop.value || isStarred.value) && (
              <span class="mt-2 flex flex-wrap items-center gap-1.5">
                {isTop.value && (
                  <span class="bg-primary/10 text-primary inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs">
                    <Icon name={I.TOP_SOLID} size="xs" aria-hidden="true" />
                    已置顶
                  </span>
                )}
                {isStarred.value && (
                  <span class="text-base-content/65 inline-flex items-center gap-1 rounded-full bg-yellow-400/10 px-2 py-1 text-xs">
                    <Icon name={I.STAR_FILL} size="xs" class="text-yellow-400" aria-hidden="true" />
                    已星标
                  </span>
                )}
              </span>
            )}
          </span>

          {/* 标签 */}
          <span
            class="
              flex flex-wrap items-center gap-1
              group-data-[view-type=card]:col-span-2
              group-data-[view-type=card]:row-start-2
              group-data-[view-type=card]:self-start
              group-data-[view-type=list]:mt-2
              group-data-[view-type=list]:justify-start
            "
            v-show={(props.data.fl?.length ?? 0) > 0}
          >
            {
              props.data.fl?.map(tag => props.pathSelect
                ? (
                    <span
                      key={tag.id}
                      class="badge bg-base-content/5 text-base-content/80 badge-sm rounded-full border-none text-xs font-normal"
                      style={{ backgroundColor: tag.color ? `color-mix(in srgb, ${tag.color} 24%, transparent)` : undefined }}
                    >
                      { tag.name }
                    </span>
                  )
                : (
                    <button
                      key={tag.id}
                      data-file-tag
                      class="badge bg-base-content/5 text-base-content/80 badge-sm hover:text-base-content/85 cursor-pointer rounded-full border-none text-xs font-normal"
                      style={{ backgroundColor: tag.color ? `color-mix(in srgb, ${tag.color} 24%, transparent)` : undefined }}
                      type="button"
                      aria-label={`筛选标签：${tag.name}`}
                      onClick={(event) => {
                        event.stopPropagation()
                        router.push({ name: 'drive', query: { tags: tag.id } })
                      }}
                    >
                      { tag.name }
                    </button>
                  ))
            }
          </span>
        </div>

        {/* 文件大小 */}
        {
          props.data.s
            ? (
                <span
                  class="
                    app-font-file-size
                    text-base-content/50
                    group-data-[view-type=card]:col-start-2
                    group-data-[view-type=card]:row-start-3
                    group-data-[view-type=card]:hidden
                    group-data-[view-type=card]:text-xs
                    group-data-[view-type=list]:w-20
                    group-data-[view-type=list]:text-xs
                    sm:group-data-[view-type=list]:text-sm
                  "
                >
                  { format.fileSize(Number(props.data.s)) }
                </span>
              )
            : null
        }

        {/* 修改时间 */}
        <span
          class="
            text-base-content/50
            app-font-time
            group-data-[view-type=card]:col-start-1
            group-data-[view-type=card]:row-start-3
            group-data-[view-type=card]:hidden
            group-data-[view-type=card]:text-xs
            group-data-[view-type=list]:w-36
            group-data-[view-type=list]:text-right
            group-data-[view-type=list]:text-xs
            sm:group-data-[view-type=list]:text-sm
          "
          data-tip="修改时间"
        >
          { format.recentDateTime(props.data.t) }
        </span>
      </div>
    )
  },
})

export default FileItemContent
