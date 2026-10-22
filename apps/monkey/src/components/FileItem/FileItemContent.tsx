import type { Share } from '@115master/drive115'
import type { PropType } from 'vue'
import { format } from '@115master/utils'
import { escapeRegExp } from 'lodash'
import { computed, defineComponent } from 'vue'
import { router } from '@/app/router'
import { FileTag } from '@/components/FileTag'
import { I, Icon } from '@/icons'

function segments(node: Node, matched = false): { text: string, matched: boolean }[] {
  if (node.nodeType === Node.TEXT_NODE)
    return [{ text: node.textContent ?? '', matched }]
  if (!(node instanceof HTMLElement) || ['SCRIPT', 'STYLE', 'TEMPLATE'].includes(node.tagName))
    return []

  const highlight = matched || ['EM', 'FONT', 'MARK'].includes(node.tagName)
    || (node.tagName === 'SPAN' && Boolean(node.style.color || node.style.background || node.style.backgroundColor))
  return Array.from(node.childNodes).flatMap(child => segments(child, highlight))
}

const FileItemContent = defineComponent({
  name: 'FileItemContent',
  props: {
    data: {
      type: Object as PropType<Share.Entity.FilesItem>,
      required: true,
    },
    keyword: {
      type: String,
      default: '',
    },
    pathSelect: {
      type: Boolean,
      required: true,
    },
  },
  setup(props) {
    const name = computed(() => {
      /** 优先按当前搜索词匹配原文，避免 ns 缺少高亮标记时丢失命中反馈。 */
      if (props.keyword.trim()) {
        return props.data.n.split(new RegExp(`(${escapeRegExp(props.keyword.trim())})`, 'gi'))
          .map((text, index) => ({ text, matched: index % 2 === 1 }))
      }
      if (!props.data.ns)
        return [{ text: props.data.n, matched: false }]

      /** ns 是服务端展示 HTML；只保留文字和命中范围，不沿用标签样式或属性。 */
      const template = document.createElement('template')
      template.innerHTML = props.data.ns
      return Array.from(template.content.childNodes).flatMap(node => segments(node))
    })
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
          group-data-[view-type=card]:gap-x-1 group-data-[view-type=card]:gap-y-0.5 group-data-[view-type=card]:p-3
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
                title={props.data.n || name.value.map(part => part.text).join('')}
              >
                {name.value.map(part => part.matched
                  ? <mark class="bg-primary/30 rounded-xs font-semibold text-[color-mix(in_oklab,var(--color-primary)_60%,var(--color-base-content))]">{part.text}</mark>
                  : part.text)}
              </span>
            </span>
          </span>

          {(isTop.value || isStarred.value || (props.data.fl?.length ?? 0) > 0) && (
            <span class="flex flex-wrap items-center gap-x-3 gap-y-0.5 group-data-[view-type=card]:col-span-2 group-data-[view-type=card]:row-start-2 group-data-[view-type=card]:mt-1.5 group-data-[view-type=card]:flex-col group-data-[view-type=card]:items-start group-data-[view-type=card]:self-start group-data-[view-type=list]:mt-2">
              {(isTop.value || isStarred.value) && (
                <span class="flex flex-wrap items-center gap-x-3 gap-y-0.5 group-data-[view-type=list]:contents">
                  {isTop.value && (
                    <span class="text-base-content/80 inline-flex items-center gap-1.5 py-0.5 text-xs font-normal">
                      <Icon name={I.TOP_SOLID} size="xs" class="text-primary" aria-hidden="true" />
                      已置顶
                    </span>
                  )}
                  {isStarred.value && (
                    <span class="text-base-content/80 inline-flex items-center gap-1.5 py-0.5 text-xs font-normal">
                      <Icon name={I.STAR_FILL} size="xs" class="text-yellow-400" aria-hidden="true" />
                      已星标
                    </span>
                  )}
                </span>
              )}
              {/* 标签 */}
              <span
                class="
              flex flex-wrap items-center gap-x-3 gap-y-0.5
              group-data-[view-type=list]:contents
            "
                v-show={(props.data.fl?.length ?? 0) > 0}
              >
                {
                  props.data.fl?.map(tag => props.pathSelect
                    ? (
                        <FileTag key={tag.id} color={tag.color}>
                          { tag.name }
                        </FileTag>
                      )
                    : (
                        <FileTag
                          key={tag.id}
                          as="button"
                          data-file-tag
                          color={tag.color}
                          aria-label={`筛选标签：${tag.name}`}
                          onClick={(event: MouseEvent) => {
                            event.stopPropagation()
                            router.push({ name: 'drive', query: { tags: tag.id } })
                          }}
                        >
                          { tag.name }
                        </FileTag>
                      ))
                }
              </span>
            </span>
          )}
        </div>

        <div
          class="
            contents
            group-data-[view-type=list]:flex group-data-[view-type=list]:flex-wrap
            group-data-[view-type=list]:gap-x-3 group-data-[view-type=list]:gap-y-0.5
            sm:group-data-[view-type=list]:contents
          "
        >
          {/* 文件大小 */}
          {
            props.data.s
              ? (
                  <span
                    class="
                      app-font-file-size
                      ui-text-muted shrink-0 whitespace-nowrap
                      group-data-[view-type=card]:col-start-2
                      group-data-[view-type=card]:row-start-3
                      group-data-[view-type=card]:hidden
                      group-data-[view-type=card]:text-xs
                      group-data-[view-type=list]:text-xs
                      sm:group-data-[view-type=list]:w-24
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
              ui-text-muted
              app-font-time whitespace-nowrap
              group-data-[view-type=card]:col-start-1
              group-data-[view-type=card]:row-start-3
              group-data-[view-type=card]:hidden
              group-data-[view-type=card]:text-xs
              group-data-[view-type=list]:text-xs
              sm:group-data-[view-type=list]:w-36
              sm:group-data-[view-type=list]:text-right
              sm:group-data-[view-type=list]:text-sm
            "
            data-tip="修改时间"
          >
            { format.recentDateTime(props.data.t) }
          </span>
        </div>
      </div>
    )
  },
})

export default FileItemContent
