import type { Share } from '@115master/drive115'
import type { PropType } from 'vue'
import type { IconValue } from '@/icons'
import { Button, Pill, ResponsiveMenu } from '@115master/ui'
import { breakpointsTailwind, useBreakpoints } from '@vueuse/core'
import { defineComponent, withModifiers } from 'vue'
import { I, Icon } from '@/icons'
import { Link } from '../Link'
import LocationTrailLink from './LocationTrailLink'

/**
 * 当前位置轨迹导航
 */
const LocationTrail = defineComponent({
  name: 'LocationTrail',
  props: {
    /**
     * 路径
     */
    path: {
      type: Array as PropType<Share.Entity.PathItem[]>,
      required: true,
    },
    /**
     * 点击路径
     */
    onPathClick: {
      type: Function as PropType<(path: Share.Entity.PathItem) => void>,
      default: () => {},
    },
    /**
     * 右键路径项
     */
    onItemContextmenu: {
      type: Function as PropType<(path: Share.Entity.PathItem, event: MouseEvent) => void>,
      default: () => {},
    },
    /**
     * 拖拽移动
     */
    onDragMove: {
      type: Function as PropType<(cid: string, items: Share.Entity.FilesItem[]) => void>,
      default: () => {},
    },
    /**
     * 路径选择模式（用于对话框，不导航）
     */
    pathSelect: {
      type: Boolean,
      default: false,
    },
    /**
     * 是否使用悬浮玻璃材质；关闭时使用 soft
     */
    floating: {
      type: Boolean,
      default: true,
    },
    /**
     * 路径项尺寸
     */
    size: {
      type: String as PropType<'sm' | 'md'>,
      default: 'md',
    },
    /**
     * 首个路径项的前置图标
     */
    icon: {
      type: String as PropType<IconValue>,
      default: undefined,
    },
  },
  setup: (props) => {
    const breakpoints = useBreakpoints(breakpointsTailwind)

    return () => {
      const { path } = props
      const last = (i: number) => i === path.length - 1
      const variant = props.floating ? 'glass-floating' : 'soft'

      if (path.length === 0)
        return <div class="breadcrumbs rounded-full py-0"><ul></ul></div>

      if (breakpoints.greater('sm').value || props.pathSelect || path.length <= 1) {
        return (
          <div
            class={[
              'breadcrumbs rounded-full',
              // breadcrumbs 的 overflow-x 会裁掉悬浮玻璃阴影，padding 给阴影留出渲染空间，负 margin 保持布局不变
              props.floating ? '-m-6 p-6' : 'py-0',
            ]}
          >
            <ul>
              {path.map((p, i) => (
                last(i)
                  ? (
                      <li
                        key={p.cid}
                        onContextmenu={(event: MouseEvent) => props.onItemContextmenu?.(p, event)}
                      >
                        <Pill
                          aria-current="page"
                          variant={variant}
                          size={props.size}
                          class={[
                            `
                              text-base-content/70
                              cursor-default
                              text-sm
                              no-underline!
                              text-shadow-2xs
                            `,
                            props.size === 'sm' && 'min-h-7 px-2.5',
                          ]}
                        >
                          {i === 0 && props.icon && <Icon name={props.icon} size="sm" />}
                          {p.name}
                        </Pill>
                      </li>
                    )
                  : (
                      <LocationTrailLink
                        key={p.cid}
                        item={p}
                        icon={i === 0 ? props.icon : undefined}
                        floating={props.floating}
                        size={props.size}
                        onDragMove={props.onDragMove}
                        onItemContextmenu={props.onItemContextmenu}
                        onPathClick={props.onPathClick}
                      />
                    )
              ))}
            </ul>
          </div>
        )
      }

      const lastPath = path[path.length - 1]
      return (
        <ResponsiveMenu title="文件路径">
          {{
            target: (trigger: object) => (
              <Button
                {...trigger}
                variant={variant}
                size="sm"
              >
                {path.length === 1 && props.icon && <Icon name={props.icon} size="sm" />}
                {lastPath.name}
                <Icon name={I.CHEVRON_DOWN} size="sm" />
              </Button>
            ),
            default: () => path.map((p, i) => (
              <li
                key={p.cid}
                onContextmenu={(event: MouseEvent) => props.onItemContextmenu?.(p, event)}
              >
                {last(i)
                  ? (
                      <span
                        aria-current="page"
                        class="flex items-center gap-2 px-3 py-2 text-left font-semibold"
                      >
                        <Icon name={i === 0 && props.icon ? props.icon : I.FILE_FOLDER} size="sm" />
                        <span class="flex-1 truncate">{p.name}</span>
                        <span class="text-base-content/50 text-xs font-normal">当前</span>
                      </span>
                    )
                  : (
                      <Link
                        class="flex items-center gap-2 text-left no-underline!"
                        href={p.cid === '0' ? '#/drive' : `#/drive/${p.cid}`}
                        onClick={withModifiers(() => props.onPathClick?.(p), ['prevent'])}
                      >
                        <Icon name={I.FILE_FOLDER} size="sm" />
                        <span class="flex-1 truncate">{p.name}</span>
                        <Icon class="text-base-content/40" name={I.RIGHT} size="sm" />
                      </Link>
                    )}
              </li>
            )),
          }}
        </ResponsiveMenu>
      )
    }
  },
})

export default LocationTrail
