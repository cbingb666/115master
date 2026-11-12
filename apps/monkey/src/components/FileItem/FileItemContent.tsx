import type { Share } from '@115master/drive115'
import type { PropType } from 'vue'
import { format } from '@115master/utils'
import { escapeRegExp } from 'lodash'
import { computed, defineComponent, inject } from 'vue'
import { routerKey } from 'vue-router'
import { router as applicationRouter } from '@/app/router'
import { FileTag } from '@/components/FileTag'
import { I, Icon } from '@/icons'
import { decodeTagIds, encodeTagIds } from '@/utils/tagFilter'

function segments(node: Node, matched = false): { text: string, matched: boolean }[] {
  if (node.nodeType === Node.TEXT_NODE)
    return [{ text: node.textContent ?? '', matched }]
  if (!(node instanceof HTMLElement) || ['SCRIPT', 'STYLE', 'TEMPLATE'].includes(node.tagName))
    return []

  const highlight = matched || ['EM', 'FONT', 'MARK'].includes(node.tagName)
    || (node.tagName === 'SPAN' && Boolean(node.style.color || node.style.background || node.style.backgroundColor))
  return Array.from(node.childNodes).flatMap(child => segments(child, highlight))
}

function matches(text: string, keyword: string) {
  return (keyword ? text.split(new RegExp(`(${escapeRegExp(keyword)})`, 'gi')) : [text])
    .map((text, index) => ({ text, matched: index % 2 === 1 }))
}

function highlight(parts: ReturnType<typeof segments>) {
  return parts.map(part => part.matched
    ? <mark class="bg-primary/30 rounded-xs font-semibold text-[color-mix(in_oklab,var(--color-primary)_60%,var(--color-base-content))]">{part.text}</mark>
    : part.text)
}

function portion(parts: ReturnType<typeof segments>, start: number, end: number) {
  let offset = 0
  return parts.flatMap((part) => {
    const text = part.text.slice(Math.max(0, start - offset), Math.max(0, end - offset))
    offset += part.text.length
    return text ? [{ text, matched: part.matched }] : []
  })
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
    search: {
      type: Boolean,
      default: false,
    },
    viewType: {
      type: String as PropType<'card' | 'list'>,
      default: 'list',
    },
    pathSelect: {
      type: Boolean,
      required: true,
    },
  },
  setup(props, { slots }) {
    const router = inject(routerKey, applicationRouter)
    const name = computed(() => {
      /** 优先按当前搜索词匹配原文，避免 ns 缺少高亮标记时丢失命中反馈。 */
      if (props.keyword.trim()) {
        return matches(props.data.n, props.keyword.trim())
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
    const created = computed(() => format.dateTime(props.data.t))
    const extension = computed(() => props.search && props.data.fc === 1 && props.data.n.lastIndexOf('.') > 0
      ? props.data.n.slice(props.data.n.lastIndexOf('.'))
      : '')

    function tags() {
      return (
        <span class={['flex flex-wrap items-center gap-x-3 gap-y-0.5', !props.search && 'group-data-[view-type=card]:flex-col group-data-[view-type=card]:items-start']}>
          {(isTop.value || isStarred.value) && (
            <span class={['flex flex-wrap items-center gap-x-3 gap-y-0.5', !props.search && 'group-data-[view-type=list]:contents']}>
              {isTop.value && (
                <span class={['inline-flex items-center gap-1.5 text-xs font-normal', props.search ? 'ui-text-muted' : 'text-base-content/80 py-0.5']}>
                  <Icon name={I.TOP_SOLID} size="xs" class="text-primary" aria-hidden="true" />
                  已置顶
                </span>
              )}
              {isStarred.value && (
                <span class={['inline-flex items-center gap-1.5 text-xs font-normal', props.search ? 'ui-text-muted' : 'text-base-content/80 py-0.5']}>
                  <Icon name={I.STAR_FILL} size="xs" class="text-yellow-400" aria-hidden="true" />
                  已星标
                </span>
              )}
            </span>
          )}
          <span class={['flex flex-wrap items-center gap-x-3 gap-y-0.5', !props.search && 'group-data-[view-type=list]:contents']} v-show={(props.data.fl?.length ?? 0) > 0}>
            {props.data.fl?.map(tag => props.pathSelect
              ? <FileTag key={tag.id} color={tag.color}>{tag.name}</FileTag>
              : (
                  <FileTag
                    key={tag.id}
                    as="button"
                    data-file-tag
                    color={tag.color}
                    aria-label={`筛选标签：${tag.name}`}
                    onClick={(event: MouseEvent) => {
                      event.stopPropagation()
                      const route = props.search ? router.currentRoute.value : undefined
                      if (route?.name === 'drive' && route.params.area === 'search') {
                        void router.push({
                          path: route.path,
                          query: {
                            ...route.query,
                            tags: encodeTagIds([...decodeTagIds(typeof route.query.tags === 'string' ? route.query.tags : ''), tag.id]),
                            page: '1',
                          },
                        })
                        return
                      }
                      router.push({ name: 'drive', query: { tags: tag.id } })
                    }}
                  >
                    {tag.name}
                  </FileTag>
                ))}
          </span>
        </span>
      )
    }

    function filename() {
      return (
        <span class="file-search-name text-base-content flex min-w-0 items-center text-sm font-medium" title={props.data.n}>
          <span class="min-w-0 truncate">{highlight(portion(name.value, 0, props.data.n.length - extension.value.length))}</span>
          {extension.value && <span class="max-w-[40%] shrink-0 truncate">{highlight(portion(name.value, props.data.n.length - extension.value.length, Number.POSITIVE_INFINITY))}</span>}
        </span>
      )
    }

    function timestamp(className: string) {
      return (
        <span
          class={['app-font-time ui-text-muted min-w-0', className]}
          data-tip="创建时间"
          title={created.value ? `创建时间：${created.value}` : undefined}
          aria-label={created.value ? `创建时间：${created.value}` : undefined}
        >
          {format.recentDateTime(props.data.t)}
        </span>
      )
    }

    function filesize(className: string) {
      return (
        <span class={['app-font-file-size ui-text-muted text-right whitespace-nowrap', className]}>
          {props.data.s ? format.fileSize(Number(props.data.s)) : null}
        </span>
      )
    }

    return () => props.search
      ? props.viewType === 'list'
        ? (
            <>
              <div class="file-search-content min-w-0">
                {slots.name?.({ content: filename() }) ?? filename()}
                {slots.location?.()}
                {(isTop.value || isStarred.value || (props.data.fl?.length ?? 0) > 0) && <span class="file-search-tags text-xs">{tags()}</span>}
              </div>
              {filesize('file-search-size text-xs')}
              {timestamp('file-search-time text-right text-xs')}
            </>
          )
        : (
            <div class="file-search-content min-w-0">
              {slots.name?.({ content: filename() }) ?? filename()}
              {slots.location?.()}
              <div class="file-search-summary flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <span class="ui-text-muted flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  {timestamp('whitespace-nowrap')}
                  {props.data.s ? filesize('ml-auto') : null}
                </span>
                {(isTop.value || isStarred.value || (props.data.fl?.length ?? 0) > 0) && <span class="file-search-tags">{tags()}</span>}
              </div>
            </div>
          )
      : (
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
                {slots.name?.({
                  content: (
                    <span class="text-base-content block min-w-0 wrap-anywhere group-data-[view-type=card]:line-clamp-4 group-data-[view-type=card]:text-sm group-data-[view-type=card]:font-medium group-data-[view-type=list]:shrink group-data-[view-type=list]:truncate group-data-[view-type=list]:text-sm">
                      <span title={props.data.n || name.value.map(part => part.text).join('')}>{highlight(name.value)}</span>
                    </span>
                  ),
                }) ?? (
                  <span class="text-base-content block min-w-0 wrap-anywhere group-data-[view-type=card]:line-clamp-4 group-data-[view-type=card]:text-sm group-data-[view-type=card]:font-medium group-data-[view-type=list]:shrink group-data-[view-type=list]:truncate group-data-[view-type=list]:text-sm">
                    <span title={props.data.n || name.value.map(part => part.text).join('')}>{highlight(name.value)}</span>
                  </span>
                )}
              </span>

              {(isTop.value || isStarred.value || (props.data.fl?.length ?? 0) > 0) && (
                <span class="group-data-[view-type=card]:col-span-2 group-data-[view-type=card]:row-start-2 group-data-[view-type=card]:mt-1.5 group-data-[view-type=card]:self-start group-data-[view-type=list]:mt-2">{tags()}</span>
              )}
            </div>

            <div
              class="
            hidden
            group-data-[view-type=list]:flex group-data-[view-type=list]:flex-wrap
            group-data-[view-type=list]:items-center group-data-[view-type=list]:justify-between
            group-data-[view-type=list]:gap-x-3 group-data-[view-type=list]:gap-y-0.5
            sm:group-data-[view-type=list]:grid sm:group-data-[view-type=list]:shrink-0
            sm:group-data-[view-type=list]:grid-cols-[6rem_9rem] sm:group-data-[view-type=list]:gap-x-4
          "
            >
              {filesize('shrink-0 group-data-[view-type=list]:text-xs sm:group-data-[view-type=list]:text-sm')}
              {timestamp('ml-auto truncate text-right whitespace-nowrap group-data-[view-type=list]:text-xs sm:group-data-[view-type=list]:w-full sm:group-data-[view-type=list]:text-sm')}
            </div>
          </div>
        )
  },
})

export default FileItemContent
