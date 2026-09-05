import type { Share } from '@115master/drive115'
import type { PropType } from 'vue'
import type { FileDndTargetBindings } from '../FileDnd'
import type { IconValue } from '@/icons'
import { Pill } from '@115master/ui'
import { defineComponent, withModifiers } from 'vue'
import { Icon } from '@/icons'
import { FileDndTarget } from '../FileDnd'

/**
 * 面包屑单项（含 li 包装，可点击 + 文件投放目标）。
 */
const LocationTrailLink = defineComponent({
  name: 'LocationTrailLink',
  props: {
    item: {
      type: Object as PropType<Share.Entity.PathItem>,
      required: true,
    },
    icon: {
      type: String as PropType<IconValue>,
      default: undefined,
    },
    onPathClick: {
      type: Function as PropType<(path: Share.Entity.PathItem) => void>,
      default: () => {},
    },
    onItemContextmenu: {
      type: Function as PropType<(path: Share.Entity.PathItem, event: MouseEvent) => void>,
      default: () => {},
    },
    onDragMove: {
      type: Function as PropType<(cid: string, items: Share.Entity.FilesItem[]) => void>,
      default: () => {},
    },
    floating: {
      type: Boolean,
      default: true,
    },
    size: {
      type: String as PropType<'sm' | 'md'>,
      default: 'md',
    },
  },
  setup: (props) => {
    return () => (
      <FileDndTarget
        cid={props.item.cid}
        onDrop={items => props.onDragMove?.(props.item.cid, items)}
      >
        {{ default: ({ targetProps, hovering }: { targetProps: FileDndTargetBindings, hovering: boolean }) => (
          <li
            ref={targetProps.ref}
            onContextmenu={(event: MouseEvent) => props.onItemContextmenu?.(props.item, event)}
          >
            <Pill
              as="a"
              variant={props.floating ? 'glass-floating' : 'soft'}
              size={props.size}
              class={[
                `
                  data-[drop-zone=true]:bg-primary/10
                  data-[drop-zone=true]:ring-primary
                  text-sm
                  no-underline! transition
                  ease-[var(--ui-ease-standard)]
                  text-shadow-2xs
                  data-[drop-zone=true]:ring-2
                  data-[drop-zone=true]:ring-inset
                `,
                props.size === 'sm' && 'min-h-7 px-2.5',
              ]}
              data-drop-zone={hovering}
              href={props.item.cid === '0' ? '#/drive' : `#/drive/${props.item.cid}`}
              onClick={withModifiers(() => props.onPathClick?.(props.item), ['prevent'])}
            >
              {props.icon && <Icon name={props.icon} size="sm" />}
              {props.item.name}
            </Pill>
          </li>
        ) }}
      </FileDndTarget>
    )
  },
})

export default LocationTrailLink
