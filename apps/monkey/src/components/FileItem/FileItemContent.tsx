import type { Share } from '@115master/drive115'
import type { PropType, VNodeChild } from 'vue'
import type { FileNamePart } from '@/components/FileName'
import { format } from '@115master/utils'
import { escapeRegExp } from 'lodash'
import { computed, defineComponent, inject } from 'vue'
import { routerKey } from 'vue-router'
import { router as applicationRouter } from '@/app/router'
import FileName from '@/components/FileName'
import FileRating from '@/components/FileRating/FileRating'
import { FileTag } from '@/components/FileTag'
import { I, Icon } from '@/icons'
import { normalizeFileScore } from '@/utils/fileScore'
import { decodeTagIds, encodeTagIds } from '@/utils/tagFilter'
import AvNumberDebug from './AvNumberDebug'

let htmlParser: HTMLTemplateElement | undefined

function segments(node: Node, matched = false): { text: string, matched: boolean }[] {
  if (node.nodeType === Node.TEXT_NODE)
    return [{ text: node.textContent ?? '', matched }]
  if (!(node instanceof HTMLElement) || ['SCRIPT', 'STYLE', 'TEMPLATE'].includes(node.tagName))
    return []

  const highlight = matched || ['EM', 'FONT', 'MARK'].includes(node.tagName)
    || (node.tagName === 'SPAN' && Boolean(node.style.color || node.style.background || node.style.backgroundColor))
  return Array.from(node.childNodes).flatMap(child => segments(child, highlight))
}

function parseHtmlSegments(html: string) {
  if (!htmlParser || htmlParser.ownerDocument !== document)
    htmlParser = document.createElement('template')
  htmlParser.innerHTML = html
  const parts = Array.from(htmlParser.content.childNodes).flatMap(node => segments(node))
  htmlParser.content.replaceChildren()
  return parts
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
      const ns = props.data.ns
      if (!ns)
        return [{ text: props.data.n, matched: false }]
      if (props.data.n && !ns.includes('<'))
        return [{ text: props.data.n, matched: false }]
      if (!props.data.n && !ns.includes('<') && !ns.includes('&'))
        return [{ text: ns, matched: false }]

      /** ns 是服务端展示 HTML；只保留文字和命中范围，不沿用标签样式或属性。 */
      return parseHtmlSegments(ns)
    })
    const firstMatchRange = computed(() => {
      if (!props.search)
        return null
      let offset = 0
      for (const part of name.value) {
        if (part.matched && part.text.length > 0)
          return { start: offset, end: offset + part.text.length }
        offset += part.text.length
      }
      return null
    })
    const isStarred = computed(() =>
      props.data.m === 1 || props.data.m === '1',
    )
    const isTop = computed(() => props.data.is_top === 1)
    const score = computed(() => normalizeFileScore(props.data.score))
    const created = computed(() => format.dateTime(props.data.t))

    function tags(status?: VNodeChild) {
      const card = props.viewType === 'card'
      const hasRating = score.value > 0
      const rating = hasRating && <FileRating score={score.value} size="xs" />
      const indicatorClass = [
        'inline-flex items-center',
        !props.search && 'py-0.5',
        !card && ['gap-1.5 text-xs font-normal', props.search ? 'ui-text-muted' : 'text-base-content/80'],
      ]
      const labelClass = card ? 'sr-only' : undefined

      return (
        <span class={['flex flex-wrap items-center gap-x-3 gap-y-0.5', !props.search && 'group-data-[view-type=card]:flex-col group-data-[view-type=card]:items-start']}>
          {(isTop.value || isStarred.value || (card && hasRating)) && (
            <span class={card
              ? `
                  *:not-last:after:bg-base-content/20 flex items-center gap-1.5
                  *:not-last:relative *:not-last:pe-1.5
                  *:not-last:after:absolute *:not-last:after:inset-y-0 *:not-last:after:end-0
                  *:not-last:after:my-auto *:not-last:after:h-2.5 *:not-last:after:w-px
                `
              : ['flex flex-wrap items-center gap-x-3 gap-y-0.5', !props.search && 'group-data-[view-type=list]:contents']}
            >
              {isTop.value && (
                <span class={indicatorClass} title={card ? '已置顶' : undefined}>
                  <Icon name={I.TOP_SOLID} size="xs" class="text-primary" aria-hidden="true" />
                  <span class={labelClass}>已置顶</span>
                </span>
              )}
              {isStarred.value && (
                <span class={indicatorClass} title={card ? '已收藏' : undefined}>
                  <Icon name={I.BOOKMARK_FILL} size="xs" class="text-primary" aria-hidden="true" />
                  <span class={labelClass}>已收藏</span>
                </span>
              )}
              {card && rating}
            </span>
          )}
          {!card && rating}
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
          {status}
        </span>
      )
    }

    function filename() {
      return (
        <FileName
          name={props.data.n || name.value.map(part => part.text).join('')}
          directory={props.data.fc !== 1}
          lines={props.viewType === 'card' ? (props.search ? 2 : 4) : 1}
          matchRange={firstMatchRange.value}
          class={['text-base-content text-sm', props.search ? 'file-search-name font-medium' : props.viewType === 'card' && 'font-medium']}
        >
          {({ start, end }: FileNamePart) => highlight(portion(name.value, start, end))}
        </FileName>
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

    return () => {
      const statusContent = slots.status?.()
      const hasStatus = Array.isArray(statusContent) ? statusContent.some(Boolean) : Boolean(statusContent)
      const hasTags = isTop.value || isStarred.value || (props.data.fl?.length ?? 0) > 0
      const hasMetadata = hasTags || hasStatus || score.value > 0

      if (props.search) {
        return props.viewType === 'list'
          ? (
              <>
                <div class="file-search-content min-w-0">
                  {slots.name?.({ content: filename() }) ?? filename()}
                  {!props.pathSelect && <AvNumberDebug class="block" filename={props.data.n} />}
                  {slots.location?.()}
                  {hasMetadata && <span class="file-search-tags text-xs">{tags(statusContent)}</span>}
                </div>
                <div class="file-search-meta">
                  {filesize('file-search-size text-xs')}
                  {timestamp('file-search-time text-xs')}
                </div>
              </>
            )
          : (
              <div class="file-search-content min-w-0">
                {slots.name?.({ content: filename() }) ?? filename()}
                {!props.pathSelect && <AvNumberDebug class="block" filename={props.data.n} />}
                {slots.location?.()}
                <div class="file-search-summary flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                  <span class="ui-text-muted flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                    {timestamp('whitespace-nowrap')}
                    {props.data.s ? filesize('ml-auto') : null}
                  </span>
                  {hasMetadata && <span class="file-search-tags">{tags(statusContent)}</span>}
                </div>
              </div>
            )
      }

      return (
        <div
          class="
          flex-1
          group-data-[view-type=card]:grid
          group-data-[view-type=card]:min-w-0
          group-data-[view-type=card]:grid-cols-[1fr_auto]
          group-data-[view-type=card]:grid-rows-[auto_1fr_auto]
          group-data-[view-type=card]:gap-x-1 group-data-[view-type=card]:gap-y-0.5 group-data-[view-type=card]:p-3
          group-data-[view-type=list]:flex group-data-[view-type=list]:min-w-0 group-data-[view-type=list]:flex-col
          @min-[42rem]/files:group-data-[view-type=list]:flex-row @min-[42rem]/files:group-data-[view-type=list]:items-center @min-[42rem]/files:group-data-[view-type=list]:gap-4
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
              {slots.name?.({ content: filename() }) ?? filename()}
              {!props.pathSelect && <AvNumberDebug class="block" filename={props.data.n} />}
            </span>

            {hasMetadata && (
              <span class="group-data-[view-type=card]:col-span-2 group-data-[view-type=card]:row-start-2 group-data-[view-type=card]:mt-1.5 group-data-[view-type=card]:self-start group-data-[view-type=list]:mt-1.5">{tags(statusContent)}</span>
            )}
          </div>

          <div
            class="
            hidden
            group-data-[view-type=list]:flex group-data-[view-type=list]:flex-wrap
            group-data-[view-type=list]:items-center
            group-data-[view-type=list]:gap-x-3 group-data-[view-type=list]:gap-y-0.5
            @min-[42rem]/files:group-data-[view-type=list]:grid @min-[42rem]/files:group-data-[view-type=list]:shrink-0
            @min-[42rem]/files:group-data-[view-type=list]:grid-cols-[6rem_9rem] @min-[42rem]/files:group-data-[view-type=list]:gap-x-4
          "
          >
            {props.data.s ? filesize('shrink-0 group-data-[view-type=list]:text-xs @min-[42rem]/files:group-data-[view-type=list]:col-start-1 @min-[42rem]/files:group-data-[view-type=list]:text-sm') : null}
            {timestamp('truncate whitespace-nowrap group-data-[view-type=list]:text-xs @min-[42rem]/files:group-data-[view-type=list]:col-start-2 @min-[42rem]/files:group-data-[view-type=list]:w-full @min-[42rem]/files:group-data-[view-type=list]:text-right @min-[42rem]/files:group-data-[view-type=list]:text-sm')}
          </div>
        </div>
      )
    }
  },
})

export default FileItemContent
