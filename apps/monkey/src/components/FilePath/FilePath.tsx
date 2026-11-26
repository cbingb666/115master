import type { Share } from '@115master/drive115'
import type { ButtonProps } from '@115master/ui'
import type { PropType, SlotsType, VNodeChild } from 'vue'
import type { FileDndTargetBindings } from '../FileDnd'
import type { IconValue } from '@/icons'
import { Button, Popup, Skeleton, Tooltip } from '@115master/ui'
import { breakpointsTailwind, useBreakpoints, useElementSize, useEventListener } from '@vueuse/core'
import { computed, defineComponent, onBeforeUnmount, shallowRef, useId, watch } from 'vue'
import { useAppModal } from '@/app/modal'
import FileName from '@/components/FileName'
import { I, Icon } from '@/icons'
import { FileDndTarget } from '../FileDnd'
import LocationCapsule from '../LocationCapsule/LocationCapsule'
import LocationIcon from '../LocationIcon/LocationIcon'

/** Drive 与目录选择器共用的上级导航、当前位置和完整层级入口。 */
export default defineComponent({
  name: 'FilePath',
  props: {
    variant: {
      type: String as PropType<ButtonProps['variant']>,
      default: 'ghost',
    },
    path: {
      type: Array as PropType<Share.Entity.PathItem[]>,
      required: true,
    },
    fallback: String,
    avatar: String,
    icon: {
      type: String as PropType<IconValue>,
      default: I.FILE_FOLDER,
    },
    parent: String,
    showParent: { type: Boolean, default: true },
    capsule: Boolean,
    flushRoot: Boolean,
    dragging: Boolean,
    onDragMove: Function as PropType<(cid: string, items: Share.Entity.FilesItem[]) => void>,
    onNavigate: {
      type: Function as PropType<(cid: string) => void>,
      required: true,
    },
    onItemContextmenu: Function as PropType<(item: Share.Entity.PathItem, event: MouseEvent) => void>,
  },
  slots: Object as SlotsType<{
    default?: () => VNodeChild
    current?: (name: string) => VNodeChild
    actions?: () => VNodeChild
  }>,
  setup(props, { slots }) {
    const modal = useAppModal()
    const mobile = useBreakpoints(breakpointsTailwind).smaller('sm')
    const anchor = shallowRef<HTMLDivElement>()
    const size = useElementSize(anchor)
    const hasHierarchy = computed(() => props.path.length > 1)
    const loading = computed(() => !props.path.length && !props.fallback)
    const width = shallowRef<number>()
    watch(loading, (active) => {
      // 在 DOM 更新前保留目录胶囊的宽度，避免加载占位使头部突然收缩。
      width.value = active ? anchor.value?.getBoundingClientRect().width : undefined
    })
    const expanded = shallowRef(false)
    const id = `file-path-${useId()}`
    const sheet = shallowRef<ReturnType<typeof modal.open>>()
    watch(mobile, close)
    watch(hasHierarchy, (available) => {
      if (!available) {
        close()
        sheet.value?.close()
      }
    })
    watch(() => props.dragging, (active) => {
      if (!active)
        close()
    })
    /** 拖拽光标层覆盖页面，通过指针坐标检测目录入口，而非元素的 enter 事件。 */
    useEventListener(document, 'pointermove', (event) => {
      if (!props.dragging || !props.onDragMove || mobile.value || expanded.value || !hasHierarchy.value)
        return
      const rect = anchor.value?.getBoundingClientRect()
      if (rect && event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom)
        expanded.value = true
    })
    onBeforeUnmount(() => sheet.value?.close())
    const current = computed(() => props.path[props.path.length - 1]?.name ?? props.fallback ?? '正在加载目录…')
    const ancestors = computed(() => {
      const names = props.path.slice(0, -1).map(item => item.name)
      return names.length > 2
        ? `${names[0]} / … / ${names[names.length - 1]}`
        : names.join(' / ')
    })

    function entry(item: Share.Entity.PathItem, index: number, close: () => void, target?: FileDndTargetBindings, hovering = false) {
      return (
        <li
          key={item.cid}
          ref={target?.ref}
          onContextmenu={(event) => {
            props.onItemContextmenu?.(item, event)
            if (event.defaultPrevented)
              close()
          }}
        >
          {index === props.path.length - 1
            ? (
                <div
                  aria-current="location"
                  class="bg-base-content/5 flex min-h-11 items-center gap-3 rounded-lg px-3 py-2.5 text-sm sm:min-h-10 sm:py-2"
                >
                  <LocationIcon icon={props.icon} avatar={props.avatar} size="sm" />
                  <span dir="auto" class="app-file-name-wrap min-w-0 flex-1 text-start">{item.name}</span>
                  <span class="text-base-content/55 shrink-0 text-xs">当前</span>
                </div>
              )
            : (
                <button
                  type="button"
                  data-drop-zone={hovering}
                  class="hover:bg-base-content/5 focus-visible:ring-primary data-[drop-zone=true]:bg-primary/10 data-[drop-zone=true]:ring-primary flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm focus-visible:ring-2 data-[drop-zone=true]:ring-2 data-[drop-zone=true]:ring-inset sm:min-h-10 sm:py-2"
                  onClick={() => {
                    close()
                    props.onNavigate(item.cid)
                  }}
                >
                  <Icon name={index === 0 ? I.ALL_FILE : I.FILE_FOLDER} size="sm" class="shrink-0" />
                  <span dir="auto" class="app-file-name-wrap min-w-0 flex-1 text-start">{item.name}</span>
                </button>
              )}
        </li>
      )
    }

    function hierarchy(close: () => void) {
      return (
        <div class="w-full p-2">
          <h3 class="text-base-content/55 hidden px-3 py-2 text-xs font-medium sm:block">路径</h3>
          <nav aria-label="目录层级">
            <ol class="space-y-1">
              {props.path.map((item, index) => props.onDragMove && index < props.path.length - 1
                ? (
                    <FileDndTarget
                      key={item.cid}
                      cid={item.cid}
                      onDrop={(items: Share.Entity.FilesItem[]) => {
                        close()
                        props.onDragMove?.(item.cid, items)
                      }}
                    >
                      {{ default: ({ targetProps, hovering }: { targetProps: FileDndTargetBindings, hovering: boolean }) => entry(item, index, close, targetProps, hovering) }}
                    </FileDndTarget>
                  )
                : entry(item, index, close))}
            </ol>
          </nav>
        </div>
      )
    }

    function back(hovering = false) {
      return (
        <Tooltip content="返回上级目录">
          <Button
            aria-label="返回上级目录"
            variant={props.variant}
            shape="circle"
            class="data-[drop-zone=true]:bg-primary/10 data-[drop-zone=true]:ring-primary shrink-0 data-[drop-zone=true]:ring-2 data-[drop-zone=true]:ring-inset"
            data-drop-zone={hovering}
            disabled={props.parent === undefined}
            onClick={() => props.parent !== undefined && props.onNavigate(props.parent)}
          >
            <Icon class="text-xl" name={I.LEFT} />
          </Button>
        </Tooltip>
      )
    }

    function location() {
      return (
        <>
          {loading.value
            ? <Skeleton shape="block" class={['shrink-0 rounded-md', props.capsule ? 'size-5' : 'size-6']} />
            : (
                <span aria-hidden="true" class={['shrink-0', props.capsule ? 'size-5' : 'size-6']}>
                  <LocationIcon icon={props.icon} avatar={props.avatar} size={props.capsule ? 'md' : 'lg'} />
                </span>
              )}
          {loading.value
            ? (
                <span aria-hidden="true" class="min-w-0 flex-1">
                  <span class={['flex items-center', props.capsule ? 'h-4' : 'h-5']}>
                    <Skeleton shape="line" class="h-2.5 w-2/3" />
                  </span>
                  <span class={['flex items-center', props.capsule ? 'h-3.5' : 'h-4']}>
                    <Skeleton shape="line" class="h-1.5 w-full" />
                  </span>
                </span>
              )
            : (
                <span class="block min-w-0 flex-1">
                  <span class={['block min-w-0 text-sm font-medium', props.capsule && ancestors.value && 'leading-4']}>
                    {slots.current?.(current.value) ?? <FileName name={current.value} directory />}
                  </span>
                  {ancestors.value && (
                    <FileName class={['text-base-content/55 text-xs font-normal', props.capsule && 'leading-3.5']} name={ancestors.value} directory />
                  )}
                </span>
              )}
        </>
      )
    }

    function target() {
      if (props.path.length === 1) {
        return (
          <div role="group" aria-label={`当前位置：${current.value}`} aria-current="location" class={['flex w-full min-w-0 items-center gap-2 text-left', props.capsule ? 'h-8 pr-1.5 pl-2 pointer-coarse:pr-0' : 'h-10', !props.capsule && !props.flushRoot && 'px-4']}>
            {location()}
          </div>
        )
      }
      return (
        <Button
          aria-controls={id}
          aria-expanded={mobile.value ? !!sheet.value : expanded.value}
          aria-haspopup="dialog"
          aria-label={`查看路径，当前：${current.value}`}
          aria-busy={loading.value || undefined}
          variant={props.variant}
          size={props.capsule ? 'sm' : 'md'}
          disabled={!props.path.length}
          class={['w-full min-w-0 justify-start gap-2 rounded-full text-left', props.capsule && 'pr-1.5 pl-2']}
          onClick={open}
        >
          {location()}
          <Icon class={['text-base-content/50 shrink-0', loading.value && 'invisible']} name={I.EXPAND} size="sm" />
        </Button>
      )
    }

    function close() {
      expanded.value = false
    }

    function open() {
      if (!hasHierarchy.value)
        return
      if (!mobile.value) {
        expanded.value = !expanded.value
        return
      }
      if (sheet.value)
        return
      /** 服务将抽屉挂到共享 Host，避免继承被挂起的父 Dialog 的 inert 状态。 */
      const instance = modal.open({
        surface: 'drawer',
        label: '路径',
        keepPreviousVisible: true,
        placement: 'bottom',
        size: 'md',
        content: () => (
          <section id={id} class="flex min-h-0 flex-1 flex-col">
            <header class="flex items-center justify-between gap-3 px-5 py-2">
              <h2 class="text-lg font-semibold">路径</h2>
              <Button aria-label="关闭路径" variant="ghost" shape="circle" size="sm" onClick={instance.close}>
                <Icon name={I.CLOSE} />
              </Button>
            </header>
            <div class="min-h-0 flex-1 overflow-y-auto pb-[max(1rem,env(safe-area-inset-bottom))]">
              {hierarchy(instance.close)}
            </div>
          </section>
        ),
      })
      sheet.value = instance
      void instance.closed.then(() => {
        if (sheet.value === instance)
          sheet.value = undefined
      })
    }

    return () => {
      const locationTarget = (
        <div
          ref={anchor}
          class={['min-w-0 *:w-full *:max-w-full *:min-w-0', loading.value && 'w-48']}
          style={{ width: width.value === undefined ? undefined : `${width.value}px` }}
          onContextmenu={(event) => {
            close()
            const item = props.path[props.path.length - 1]
            if (item)
              props.onItemContextmenu?.(item, event)
          }}
        >
          {target()}
        </div>
      )
      return (
        <div role="group" aria-label="目录导航" class="ui-z-raised relative flex min-w-0 items-center gap-2">
          {props.showParent && (props.onDragMove && props.parent !== undefined
            ? (
                <FileDndTarget cid={props.parent} onDrop={(items: Share.Entity.FilesItem[]) => props.parent !== undefined && props.onDragMove?.(props.parent, items)}>
                  {{ default: ({ targetProps, hovering }: { targetProps: FileDndTargetBindings, hovering: boolean }) => <div ref={targetProps.ref} class="shrink-0">{back(hovering)}</div> }}
                </FileDndTarget>
              )
            : back())}
          {props.capsule
            ? <LocationCapsule v-slots={{ actions: slots.actions }}>{locationTarget}</LocationCapsule>
            : (
                <>
                  {locationTarget}
                  {slots.actions?.()}
                </>
              )}
          {slots.default?.()}
          <Popup
            open={expanded.value && !mobile.value}
            anchor={anchor.value}
            placement="bottom-start"
            aria-label="路径"
            class="max-h-[min(24rem,calc(100dvh-2rem))] w-max overflow-auto"
            style={{
              minWidth: `${size.width.value}px`,
              maxWidth: `min(max(24rem, ${size.width.value}px), calc(100dvw - 2rem))`,
            }}
            onUpdate:open={value => expanded.value = value}
          >
            <div id={id}>{hierarchy(close)}</div>
          </Popup>
        </div>
      )
    }
  },
})
