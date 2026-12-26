import type { PropType } from 'vue'
import type { FileIconContext, FileIconData } from './resolveFileIcon'
import type { IconSize } from '@/icons'
import { Image } from '@115master/ui'
import { loadIcons } from '@iconify/vue'
import { defineComponent } from 'vue'
import { useFileBrowserRuntime } from '@/components/FileBroswer/runtime'
import { I, Icon } from '@/icons'
import FolderSvg from '@/icons/custom/folder.svg?component'
import ImageFileSvg from '@/icons/custom/image-file.svg?component'
import { icons } from './kinds'
import { resolveFileIcon } from './resolveFileIcon'

const cardHeight = 'group-data-[view-type=card]:h-[61%]'
const listSize = 'group-data-[view-type=list]:size-[var(--file-thumbnail-size,3.5rem)]'
const cardMove = 'group-data-[view-type=card]:transition-all group-data-[view-type=card]:ease-[var(--ui-ease-move)]'
const dragClass = 'text-primary size-8'
let dragIconsWarmed = false

export default defineComponent({
  name: 'FileIcon',
  props: {
    data: { type: Object as PropType<FileIconData>, required: true },
    context: { type: String as PropType<FileIconContext>, default: 'listing' },
    fill: Boolean,
    history: Boolean,
    grab: { type: Boolean, default: true },
    size: { type: String as PropType<IconSize>, default: 'lg' },
    muted: Boolean,
    onMouseDown: Function as PropType<(event: MouseEvent) => void>,
  },
  setup(props) {
    const offsite = useFileBrowserRuntime()?.offsite === true
    if (props.context === 'drag' && !dragIconsWarmed) {
      dragIconsWarmed = true
      // 仅在拖拽跟随层挂载时预热，避免站外页面加载时发出请求。
      loadIcons([I.FILE_VIDEO, I.AUDIO_TRACK, I.DOCUMENT])
    }

    return () => {
      const { data } = props
      const gallery = props.context === 'gallery'
      const offsiteGallery = gallery && offsite
      const context = offsiteGallery ? 'offsite-gallery' : props.context
      const fill = props.fill || offsiteGallery
      const icon = resolveFileIcon(data, context)
      const cursor = !offsiteGallery && props.grab && 'cursor-grab'
      const mousedown = { onMousedown: props.onMouseDown }

      if (icon.type === 'local') {
        return (
          <span
            aria-hidden="true"
            data-file-kind={icon.kind}
            class={[
              'block aspect-square bg-contain bg-center bg-no-repeat',
              cursor,
              gallery && (props.history || (data.fc === 1 && data.iv === 1)) && 'gallery-video-icon',
              fill ? 'size-full' : [cardHeight, listSize],
            ]}
            style={{ backgroundImage: `url("${icons[`./${icon.kind}.svg`]}")` }}
            {...mousedown}
          />
        )
      }

      if (context === 'extract') {
        const size = 'group-data-[view-type=card]:absolute group-data-[view-type=card]:h-3/5 group-data-[view-type=card]:w-3/5 group-data-[view-type=list]:size-12'
        return icon.type === 'image'
          ? <Image src={icon.src} class={['drop-shadow-md', size]} fit="contain" draggable={false} fallback={() => <Icon name={icon.fallback} size="custom" class="ui-text-muted size-full" />} />
          : <Icon name={icon.name} size="custom" class={['text-primary/80 drop-shadow-md', size]} />
      }

      if (icon.type === 'image') {
        return (
          <Image
            class={[
              'relative',
              cursor,
              fill ? 'h-full w-full' : ['group-data-[view-type=card]:aspect-square', cardHeight, cardMove, listSize],
            ]}
            src={icon.src}
            fit="contain"
            fallback={() => <Icon name={icon.fallback} class="ui-text-muted h-full w-full" />}
            draggable={false}
            {...mousedown}
          />
        )
      }

      const folder = icon.name === I.FILE_FOLDER
      if (context === 'drag') {
        if (folder)
          return <FolderSvg class={dragClass} />
        if (icon.name === I.FILE_IMAGE)
          return <ImageFileSvg class={dragClass} />
        return <Icon name={icon.name} size="custom" class={dragClass} />
      }
      if (context === 'location')
        return <Icon name={icon.name} size={props.size} class={folder && !props.muted && 'text-primary/80 drop-shadow-md'} />
      if (context === 'torrent-source')
        return <Icon name={icon.name} size="custom" class="text-primary/80 size-8 shrink-0 drop-shadow-md" />
      if (context === 'upload') {
        return (
          <Icon
            name={icon.name}
            size={props.size}
            class={['shrink-0 drop-shadow-md', folder && !props.muted ? 'text-primary/80' : 'ui-text-muted']}
          />
        )
      }

      return (
        <div
          class={[
            'relative',
            cursor,
            !folder && 'object-contain',
            fill ? 'h-full w-full' : [cardHeight, listSize, !folder && cardMove],
          ]}
          {...mousedown}
        >
          <Icon class={folder ? 'text-primary/80 h-full w-auto' : 'ui-text-muted h-full w-full'} name={icon.name} />
        </div>
      )
    }
  },
})
