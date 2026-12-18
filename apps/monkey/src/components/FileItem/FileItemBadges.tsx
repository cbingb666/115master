import type { PropType, SlotsType, VNodeChild } from 'vue'
import type { FileScore } from '@/utils/fileScore'
import { defineComponent } from 'vue'
import FileRating from '@/components/FileRating/FileRating'
import { FileTag } from '@/components/FileTag'
import { I, Icon } from '@/icons'

export interface FileBadgeTag {
  id: string
  name: string
  color?: string
}

const FileItemBadges = defineComponent({
  name: 'FileItemBadges',
  props: {
    viewType: {
      type: String as PropType<'card' | 'list'>,
      default: 'list',
    },
    search: {
      type: Boolean,
      default: false,
    },
    top: {
      type: Boolean,
      default: false,
    },
    starred: {
      type: Boolean,
      default: false,
    },
    score: {
      type: Number as PropType<FileScore>,
      default: 0,
    },
    tags: {
      type: Array as PropType<readonly FileBadgeTag[]>,
      default: () => [],
    },
    interactiveTags: {
      type: Boolean,
      default: true,
    },
    onTagClick: Function as PropType<(tag: FileBadgeTag, event: MouseEvent) => void>,
  },
  slots: Object as SlotsType<{
    status?: () => VNodeChild
  }>,
  setup(props, { slots }) {
    return () => {
      const card = props.viewType === 'card'
      const hasRating = props.score > 0
      const rating = hasRating && <FileRating score={props.score} size="xs" />
      const indicatorClass = [
        'inline-flex items-center',
        !props.search && 'py-0.5',
        !card && ['gap-1.5 text-xs font-normal', props.search ? 'ui-text-muted' : 'text-base-content/80'],
      ]
      const labelClass = card ? 'sr-only' : undefined

      return (
        <span class={['flex flex-wrap items-center gap-x-3 gap-y-0.5', !props.search && 'group-data-[view-type=card]:flex-col group-data-[view-type=card]:items-start']}>
          {(props.top || props.starred || (card && hasRating)) && (
            <span class={card
              ? `
                  *:not-last:after:bg-base-content/20 flex items-center gap-1.5
                  *:not-last:relative *:not-last:pe-1.5
                  *:not-last:after:absolute *:not-last:after:inset-y-0 *:not-last:after:end-0
                  *:not-last:after:my-auto *:not-last:after:h-2.5 *:not-last:after:w-px
                `
              : ['flex flex-wrap items-center gap-x-3 gap-y-0.5', !props.search && 'group-data-[view-type=list]:contents']}
            >
              {props.top && (
                <span class={indicatorClass} title={card ? '已置顶' : undefined}>
                  <Icon name={I.TOP_SOLID} size="xs" class="text-primary" aria-hidden="true" />
                  <span class={labelClass}>已置顶</span>
                </span>
              )}
              {props.starred && (
                <span class={indicatorClass} title={card ? '已收藏' : undefined}>
                  <Icon name={I.BOOKMARK_FILL} size="xs" class="text-primary" aria-hidden="true" />
                  <span class={labelClass}>已收藏</span>
                </span>
              )}
              {card && rating}
            </span>
          )}
          {!card && rating}
          {props.tags.length > 0 && (
            <span class={['flex flex-wrap items-center gap-x-3 gap-y-0.5', !props.search && 'group-data-[view-type=list]:contents']}>
              {props.tags.map(tag => !props.interactiveTags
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
                        props.onTagClick?.(tag, event)
                      }}
                    >
                      {tag.name}
                    </FileTag>
                  ))}
            </span>
          )}
          {slots.status?.()}
        </span>
      )
    }
  },
})

export default FileItemBadges
