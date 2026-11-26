import type { PropType } from 'vue'
import type { IconUrl, FileIcon as IconValue } from '@/utils/utils115'
import { Image } from '@115master/ui'
import { defineComponent } from 'vue'
import { I, Icon } from '@/icons'
import { Utils115 } from '@/utils/utils115'

/** Drive 与回收站共用文件类型图标的来源、尺寸、颜色和加载回退。 */
export default defineComponent({
  name: 'FileIcon',
  props: {
    data: { type: Object as PropType<Parameters<typeof Utils115.getFileIcon>[0]>, required: true },
    fill: Boolean,
    grab: { type: Boolean, default: true },
    onMouseDown: { type: Function as PropType<(event: MouseEvent) => void>, default: undefined },
  },
  setup(props) {
    function isUrl(icon: IconValue): icon is IconUrl {
      return icon.startsWith('https://')
    }

    return () => {
      const icon = Utils115.getFileIcon(props.data)
      if (isUrl(icon)) {
        return (
          <Image
            class={[
              'relative',
              props.grab && 'cursor-grab',
              props.fill ? 'h-full w-full' : 'group-data-[view-type=card]:aspect-square group-data-[view-type=card]:h-[61%] group-data-[view-type=card]:transition-all group-data-[view-type=card]:ease-[var(--ui-ease-move)] group-data-[view-type=list]:size-[var(--file-thumbnail-size,3.5rem)]',
            ]}
            src={icon}
            fit="contain"
            fallback={<Icon name={I.DOCUMENT} class="ui-text-muted h-full w-full" />}
            draggable={false}
            {...{ onMousedown: props.onMouseDown }}
          />
        )
      }
      const folder = props.data.fc === 0
      return (
        <div
          class={[
            'relative',
            props.grab && 'cursor-grab',
            !folder && 'object-contain',
            props.fill ? 'h-full w-full' : 'group-data-[view-type=card]:h-[61%] group-data-[view-type=list]:size-[var(--file-thumbnail-size,3.5rem)]',
            !folder && !props.fill && 'group-data-[view-type=card]:transition-all group-data-[view-type=card]:ease-[var(--ui-ease-move)]',
          ]}
          onMousedown={props.onMouseDown}
        >
          <Icon class={folder ? 'text-primary/80 h-full w-auto' : 'ui-text-muted h-full w-full'} name={icon} />
        </div>
      )
    }
  },
})
