import type { Share } from '@115master/drive115'
import type { ButtonProps } from '@115master/ui'
import type { ComponentPublicInstance, PropType, SlotsType, VNodeChild } from 'vue'
import type { FileDndTargetBindings } from '../FileDnd'
import type { IconValue } from '@/icons'
import { Button, Popup, scrollbar, Skeleton, Tooltip } from '@115master/ui'
import { breakpointsTailwind, useBreakpoints, useEventListener } from '@vueuse/core'
import { computed, defineComponent, mergeProps, onBeforeUnmount, shallowRef, useId, watch } from 'vue'
import { useAppModal } from '@/app/modal'
import FileName from '@/components/FileName'
import { I, Icon } from '@/icons'
import { FileDndTarget } from '../FileDnd'
import LocationCapsule from '../LocationCapsule/LocationCapsule'
import LocationIcon from '../LocationIcon/LocationIcon'
import './FilePath.css'

type PanelPhase = 'closed' | 'open' | 'leaving'

interface PanelSnapshot {
  path: Share.Entity.PathItem[]
  collapsedWidth: number
  expandedWidth: number
  listMaxHeight: number
  chevronShift: number
}

const MIN_EXPANDED_WIDTH = 352
const MAX_LIST_HEIGHT = 352
const MIN_LIST_HEIGHT = 120
const VIEWPORT_MARGIN = 32
const VIEWPORT_BOTTOM_GUTTER = 24
const FALLBACK_HEADER_HEIGHT = 42
const CAPSULE_CHEVRON_RIGHT_INSET = 21

function formatAncestors(items: Share.Entity.PathItem[]) {
  const names = items.slice(0, -1).map(item => item.name)
  return names.length > 2
    ? `${names[0]} / … / ${names[names.length - 1]}`
    : names.join(' / ')
}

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
    const capsule = shallowRef<ComponentPublicInstance>()
    const restingChevron = shallowRef<HTMLSpanElement>()
    const panelAnchor = computed<HTMLElement | undefined>(() => {
      if (props.capsule)
        return capsule.value?.$el instanceof HTMLElement ? capsule.value.$el : anchor.value
      return anchor.value
    })
    const hasHierarchy = computed(() => props.path.length > 1)
    const loading = computed(() => !props.path.length && !props.fallback)
    const width = shallowRef<number>()
    watch(loading, (active) => {
      // 在 DOM 更新前保留目录胶囊的宽度，避免加载占位使头部突然收缩。
      width.value = active ? anchor.value?.getBoundingClientRect().width : undefined
    })
    const panelPhase = shallowRef<PanelPhase>('closed')
    const snapshot = shallowRef<PanelSnapshot>()
    let pendingNavigateCid: string | undefined
    const baseId = useId()
    const desktopId = `file-path-panel-${baseId}`
    const mobileId = `file-path-sheet-${baseId}`
    const sheet = shallowRef<ReturnType<typeof modal.open>>()
    const panelPath = computed(() => snapshot.value?.path ?? props.path)
    const panelStyle = computed(() => {
      const currentSnapshot = snapshot.value
      if (!currentSnapshot)
        return undefined
      return {
        '--app-file-path-collapsed-w': `${currentSnapshot.collapsedWidth}px`,
        '--app-file-path-expanded-w': `${currentSnapshot.expandedWidth}px`,
        '--app-file-path-list-max-h': `${currentSnapshot.listMaxHeight}px`,
        '--app-file-path-chevron-shift': `${currentSnapshot.chevronShift}px`,
      }
    })

    function measureChevronShift(anchorRect: DOMRect) {
      if (!props.capsule)
        return 0
      const chevronRect = restingChevron.value?.getBoundingClientRect()
      if (!chevronRect || chevronRect.width === 0)
        return 0
      const restingCenter = chevronRect.left + chevronRect.width / 2
      const expandedCenter = anchorRect.right - CAPSULE_CHEVRON_RIGHT_INSET
      return Math.min(0, Math.round(restingCenter - expandedCenter))
    }

    function measureSnapshot(): PanelSnapshot {
      const anchorRect = panelAnchor.value?.getBoundingClientRect()
      const collapsedWidth = Math.round(anchorRect?.width ?? 0)
      const viewportMax = Math.max(0, window.innerWidth - VIEWPORT_MARGIN)
      const expandedWidth = Math.min(Math.max(collapsedWidth, MIN_EXPANDED_WIDTH), viewportMax)
      const viewportHeight = window.visualViewport?.height ?? window.innerHeight
      const headerHeight = Math.round(anchorRect?.height || FALLBACK_HEADER_HEIGHT)
      const anchorTop = Math.max(0, anchorRect?.top ?? 0)
      const availableBelow = Math.floor(viewportHeight - anchorTop - headerHeight - VIEWPORT_BOTTOM_GUTTER)
      const listMaxHeight = Math.min(MAX_LIST_HEIGHT, Math.max(MIN_LIST_HEIGHT, availableBelow))
      const chevronShift = anchorRect ? measureChevronShift(anchorRect) : 0
      return {
        path: [...props.path],
        collapsedWidth,
        expandedWidth,
        listMaxHeight,
        chevronShift,
      }
    }

    function refreshLeaveGeometry() {
      if (!snapshot.value)
        return
      const anchorRect = panelAnchor.value?.getBoundingClientRect()
      if (!anchorRect || anchorRect.width === 0)
        return
      snapshot.value = {
        ...snapshot.value,
        collapsedWidth: Math.round(anchorRect.width),
        chevronShift: measureChevronShift(anchorRect),
      }
    }

    function openDesktop() {
      if (!hasHierarchy.value || mobile.value)
        return
      pendingNavigateCid = undefined
      snapshot.value = measureSnapshot()
      panelPhase.value = 'open'
    }

    function close() {
      if (panelPhase.value !== 'open')
        return
      panelPhase.value = 'leaving'
      refreshLeaveGeometry()
    }

    function navigateDesktop(cid: string) {
      if (panelPhase.value !== 'open') {
        props.onNavigate(cid)
        return
      }
      pendingNavigateCid = cid
      close()
    }

    function handleAfterLeave() {
      if (panelPhase.value !== 'leaving')
        return
      panelPhase.value = 'closed'
      snapshot.value = undefined
      const cid = pendingNavigateCid
      pendingNavigateCid = undefined
      if (cid !== undefined)
        props.onNavigate(cid)
    }

    function handlePanelKeydown(event: KeyboardEvent) {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End')
        return
      const container = event.currentTarget
      if (!(container instanceof HTMLElement))
        return
      const actions = [...container.querySelectorAll<HTMLButtonElement>('[data-file-path-action]:not(:disabled)')]
      if (!actions.length)
        return
      event.preventDefault()
      if (event.key === 'Home') {
        actions[0]!.focus()
        return
      }
      if (event.key === 'End') {
        actions[actions.length - 1]!.focus()
        return
      }
      const active = document.activeElement instanceof HTMLButtonElement
        ? actions.indexOf(document.activeElement)
        : -1
      const nextIndex = event.key === 'ArrowDown'
        ? (active === -1 ? 0 : (active + 1) % actions.length)
        : (active === -1 ? actions.length - 1 : (active - 1 + actions.length) % actions.length)
      actions[nextIndex]!.focus()
    }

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
    watch(() => props.path, (path) => {
      if (panelPhase.value === 'open' && snapshot.value)
        snapshot.value = { ...snapshot.value, path: [...path] }
    })
    watch(() => props.path, () => {
      if (panelPhase.value === 'leaving')
        refreshLeaveGeometry()
    }, { flush: 'post' })

    /** 拖拽光标层覆盖页面，通过指针坐标检测目录入口，而非元素的 enter 事件。 */
    useEventListener(document, 'pointermove', (event) => {
      if (!props.dragging || !props.onDragMove || mobile.value || panelPhase.value === 'open' || !hasHierarchy.value)
        return
      const rect = panelAnchor.value?.getBoundingClientRect()
      if (rect && event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom)
        openDesktop()
    })
    onBeforeUnmount(() => {
      pendingNavigateCid = undefined
      sheet.value?.close()
    })

    const current = computed(() => props.path[props.path.length - 1]?.name ?? props.fallback ?? '正在加载目录…')

    function entry(
      item: Share.Entity.PathItem,
      index: number,
      total: number,
      mode: 'desktop' | 'mobile',
      dismiss: () => void,
      target?: FileDndTargetBindings,
      hovering = false,
    ) {
      const isCurrent = index === total - 1
      const rowPadding = mode === 'mobile'
        ? 'pl-2 pr-3'
        : props.capsule
          ? 'pl-[7px] pr-2.5'
          : 'pl-[13px] pr-3'
      const railOffset = mode === 'mobile'
        ? 'left-[18px]'
        : props.capsule
          ? 'left-[17px]'
          : 'left-[23px]'

      return (
        <li
          key={item.cid}
          ref={target?.ref}
          class="app-file-path-item relative"
          style={{ '--app-file-path-item-index': String(index) }}
          onContextmenu={(event) => {
            props.onItemContextmenu?.(item, event)
            if (event.defaultPrevented)
              dismiss()
          }}
        >
          {index > 0 && (
            <span
              aria-hidden="true"
              class={['bg-base-content/14 pointer-events-none absolute -top-0.5 h-[11px] w-px -translate-x-1/2 sm:h-[9px]', railOffset]}
            />
          )}
          {!isCurrent && (
            <span
              aria-hidden="true"
              class={['bg-base-content/14 pointer-events-none absolute top-[35px] -bottom-0.5 w-px -translate-x-1/2 sm:top-[33px]', railOffset]}
            />
          )}
          {isCurrent
            ? (
                <div
                  aria-current="location"
                  class={['bg-base-content/6 flex min-h-11 items-start gap-2 rounded-2xl py-3 text-sm sm:min-h-10 sm:py-2.5', rowPadding]}
                >
                  <LocationIcon icon={props.icon} avatar={props.avatar} size="md" />
                  <span dir="auto" class="app-file-name-wrap min-w-0 flex-1 text-start leading-5 font-medium">{item.name}</span>
                  <span class="ui-text-muted bg-base-content/8 shrink-0 self-center rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium">当前</span>
                </div>
              )
            : (
                <button
                  type="button"
                  data-file-path-action=""
                  data-drop-zone={hovering}
                  class={[
                    'group hover:bg-base-content/6 active:bg-base-content/10 focus-visible:ring-primary data-[drop-zone=true]:bg-primary/12 data-[drop-zone=true]:text-primary data-[drop-zone=true]:ring-primary flex min-h-11 w-full items-start gap-2 rounded-2xl py-3 text-left text-sm focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset data-[drop-zone=true]:ring-2 data-[drop-zone=true]:ring-inset sm:min-h-10 sm:py-2.5',
                    rowPadding,
                  ]}
                  onClick={() => {
                    if (mode === 'desktop') {
                      navigateDesktop(item.cid)
                      return
                    }
                    pendingNavigateCid = undefined
                    dismiss()
                    props.onNavigate(item.cid)
                  }}
                >
                  <span aria-hidden="true" class="ui-text-muted group-data-[drop-zone=true]:text-primary flex size-5 shrink-0 items-center justify-center">
                    <Icon name={index === 0 ? I.ALL_FILE : I.FILE_FOLDER} size="sm" />
                  </span>
                  <span dir="auto" class="app-file-name-wrap min-w-0 flex-1 text-start leading-5">{item.name}</span>
                </button>
              )}
        </li>
      )
    }

    function hierarchy(items: Share.Entity.PathItem[], dismiss: () => void, mode: 'desktop' | 'mobile') {
      return (
        <div
          class={mode === 'desktop'
            ? ['max-h-[var(--app-file-path-list-max-h,min(22rem,calc(100dvh-6rem)))] overflow-y-auto overscroll-y-contain p-1.5', ...scrollbar('sm')]
            : 'w-full p-2'}
        >
          <nav aria-label="目录层级">
            <ol class="flex flex-col gap-1">
              {items.map((item, index) => props.onDragMove && index < items.length - 1
                ? (
                    <FileDndTarget
                      key={item.cid}
                      cid={item.cid}
                      onDrop={(dropped: Share.Entity.FilesItem[]) => {
                        dismiss()
                        props.onDragMove?.(item.cid, dropped)
                      }}
                    >
                      {{ default: ({ targetProps, hovering }: { targetProps: FileDndTargetBindings, hovering: boolean }) => entry(item, index, items.length, mode, dismiss, targetProps, hovering) }}
                    </FileDndTarget>
                  )
                : entry(item, index, items.length, mode, dismiss))}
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
            onClick={() => {
              if (props.parent === undefined)
                return
              pendingNavigateCid = undefined
              props.onNavigate(props.parent)
            }}
          >
            <Icon class="text-xl" name={I.LEFT} />
          </Button>
        </Tooltip>
      )
    }

    function location(items?: Share.Entity.PathItem[]) {
      const isLoading = !items && loading.value
      const source = items ?? props.path
      const currentName = source[source.length - 1]?.name ?? props.fallback ?? '正在加载目录…'
      const ancestorsText = formatAncestors(source)

      return (
        <>
          {isLoading
            ? <Skeleton shape="block" class={['shrink-0 rounded-md', props.capsule ? 'size-5' : 'size-6']} />
            : (
                <span aria-hidden="true" class={['shrink-0', props.capsule ? 'size-5' : 'size-6']}>
                  <LocationIcon icon={props.icon} avatar={props.avatar} size={props.capsule ? 'md' : 'lg'} />
                </span>
              )}
          {isLoading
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
                  <span class={['block min-w-0 text-sm font-medium', props.capsule && ancestorsText && 'leading-4']}>
                    {slots.current?.(currentName) ?? <FileName name={currentName} directory />}
                  </span>
                  {ancestorsText && (
                    <FileName class={['ui-text-muted text-xs font-normal', props.capsule && 'leading-3.5']} name={ancestorsText} directory />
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
          aria-controls={mobile.value ? mobileId : desktopId}
          aria-expanded={mobile.value ? !!sheet.value : panelPhase.value === 'open'}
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
          <span ref={restingChevron} aria-hidden="true" class={['ui-text-muted flex shrink-0 items-center justify-center', loading.value && 'invisible']}>
            <Icon name={I.EXPAND} size="sm" />
          </span>
        </Button>
      )
    }

    function open() {
      if (!hasHierarchy.value)
        return
      if (!mobile.value) {
        if (panelPhase.value === 'open') {
          close()
          return
        }
        openDesktop()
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
          <section id={mobileId} class="flex min-h-0 flex-1 flex-col">
            <header class="flex items-center justify-between gap-3 px-5 py-2">
              <h2 class="text-lg font-semibold">路径</h2>
              <Button aria-label="关闭路径" variant="ghost" shape="circle" size="sm" onClick={instance.close}>
                <Icon name={I.CLOSE} />
              </Button>
            </header>
            <div class="min-h-0 flex-1 overflow-y-auto pb-[max(1rem,env(safe-area-inset-bottom))]">
              {hierarchy(props.path, instance.close, 'mobile')}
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
      const originHidden = panelPhase.value === 'open' && !mobile.value
      const locationTarget = (
        <div
          ref={anchor}
          inert={(!props.capsule && originHidden) || undefined}
          aria-hidden={!props.capsule && originHidden ? 'true' : undefined}
          class={['min-w-0 *:w-full *:max-w-full *:min-w-0', loading.value && 'w-48', !props.capsule && originHidden && 'app-file-path-origin--hidden']}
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
            ? (
                <LocationCapsule
                  ref={capsule}
                  inert={originHidden}
                  class={originHidden ? 'app-file-path-origin--hidden' : undefined}
                  v-slots={{ actions: slots.actions }}
                >
                  {locationTarget}
                </LocationCapsule>
              )
            : (
                <>
                  {locationTarget}
                  {slots.actions?.()}
                </>
              )}
          {slots.default?.()}
          <Popup
            {...mergeProps({
              'open': originHidden,
              'anchor': panelAnchor.value,
              'placement': 'bottom-start' as const,
              'overlap': true,
              'material': 'none' as const,
              'transition': 'app-file-path-morph',
              'aria-label': '路径',
              'class': [
                'app-file-path-panel bg-base-200 border-base-content/15 overflow-hidden rounded-[1.375rem] border',
                !props.capsule && 'app-file-path-panel--plain',
              ],
              'style': panelStyle.value,
              'onUpdate:open': (value: boolean) => value ? openDesktop() : close(),
              'onAfterLeave': handleAfterLeave,
              'onKeydown': handlePanelKeydown,
            })}
          >
            <div id={desktopId} class="app-file-path-panel__frame">
              <div
                class={[
                  'app-file-path-panel__header',
                  props.capsule && 'p-1 pointer-coarse:py-0.5 pointer-coarse:[&_button]:min-h-11',
                ]}
                onContextmenu={(event) => {
                  const item = panelPath.value[panelPath.value.length - 1]
                  if (!item)
                    return
                  props.onItemContextmenu?.(item, event)
                  if (event.defaultPrevented)
                    close()
                }}
              >
                <Button
                  aria-label="收起路径"
                  data-file-path-action=""
                  variant={props.variant}
                  size={props.capsule ? 'sm' : 'md'}
                  class={[
                    'w-full min-w-0 justify-start gap-2 rounded-full text-left',
                    props.capsule ? 'pr-0 pl-2' : 'px-4',
                  ]}
                  onClick={close}
                >
                  {location(panelPath.value)}
                  <span
                    aria-hidden="true"
                    class={[
                      'app-file-path-panel__chevron ui-text-muted flex shrink-0 items-center justify-center',
                      props.capsule && 'size-8',
                    ]}
                  >
                    <Icon name={I.EXPAND} size="sm" />
                  </span>
                </Button>
              </div>
              <div aria-hidden="true" class="app-file-path-panel__divider border-base-content/8 mx-3 border-t" />
              <div class="app-file-path-panel__body">
                <div class="app-file-path-panel__body-inner min-h-0 overflow-hidden">
                  <div class="app-file-path-panel__content">
                    {hierarchy(panelPath.value, close, 'desktop')}
                  </div>
                </div>
              </div>
            </div>
          </Popup>
        </div>
      )
    }
  },
})
