import type { Share } from '@115master/drive115'
import type { ActionMenuGroup, DndSourceBindings } from '@115master/ui'
import type { PropType } from 'vue'
import type { FileDndTargetBindings } from '../FileDnd'
import type { Tag } from '@/store/tagList'
import { Api } from '@115master/drive115'
import { ActionMenu, Button, DndMonitor, DndSource, FileName, Skeleton } from '@115master/ui'
import { format } from '@115master/utils'
import { useResizeObserver, useScroll, useStorage } from '@vueuse/core'
import { computed, defineComponent, inject, onBeforeMount, onBeforeUnmount, ref, useId } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useAppModal } from '@/app/modal'
import LogoWordmark from '@/assets/logo-wordmark-inline.svg?component'
import { Menu } from '@/components/Menu'
import { usePreferencesDialog } from '@/components/Preferences/dialog'
import { useActressAvatars } from '@/hooks/useActressAvatar'
import { useDriveAction } from '@/hooks/useDriveAction'
import { usePathNav } from '@/hooks/useDriveNav'
import { useTagManagement } from '@/hooks/useTagManagement'
import { I, Icon } from '@/icons'
import { useDriveStore } from '@/store/driveList'
import { useDriveSpaceInfoStore } from '@/store/driveSpaceInfo'
import { useShortcutStore } from '@/store/shortcutList'
import { useTagStore } from '@/store/tagList'
import { actionIcon } from '@/utils/action'
import { FileDndTarget } from '../FileDnd'
import LocationIcon from '../LocationIcon/LocationIcon'
import { siderDrawerCloseKey } from './drawerClose'

const { LabelColor } = Api.TagApi.Req
const rowClass = 'flex h-(--sider-row-height) w-full items-center gap-2.5 rounded-lg pr-10 pl-3 text-sm font-normal [@media(pointer:coarse)]:pr-12'
const groupToggleClass = 'hover:bg-base-content/5 flex h-11 w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm font-medium sm:h-9 [@media(pointer:coarse)]:h-11'
const spaceCardClass = 'bg-base-300 mt-4 mb-2 flex flex-none flex-col gap-2 rounded-xl p-3 [@media(height<=44rem)]:mt-2'
const tagSkeletonWidths = ['w-16', 'w-24', 'w-20', 'w-14'] as const

interface ShortcutDrag {
  id: string
  type: 'shortcut'
}

interface ShortcutMenu {
  id: string
  name: string
  x: number
  y: number
}

interface TagMenu {
  tag: Tag
  x: number
  y: number
}

const SiderContent = defineComponent({
  name: 'SiderContent',
  props: {
    onDragMove: {
      type: Function as PropType<(cid: string, items: Share.Entity.FilesItem[]) => void>,
      default: () => {},
    },
    onDragTag: {
      type: Function as PropType<(tagId: string, items: Share.Entity.FilesItem[]) => void>,
      default: () => {},
    },
  },
  setup: (props) => {
    const action = useDriveAction()
    const modal = useAppModal()
    const openPreferences = usePreferencesDialog()
    const closeDrawer = inject(siderDrawerCloseKey, undefined)
    const commands = useTagManagement()
    const store = useDriveStore()
    const spaceInfo = useDriveSpaceInfoStore()
    const shortcuts = useShortcutStore()
    const avatars = useActressAvatars(() => shortcuts.items.map(item => item.name))
    const tags = useTagStore()
    const route = useRoute()
    const nav = usePathNav(useRouter())
    const shortcutsExpanded = useStorage('115Master_sider_shortcuts_expanded', true)
    const tagsExpanded = useStorage('115Master_sider_tags_expanded', true)
    const shortcutsId = useId()
    const tagsId = useId()
    const spaceDescriptionId = useId()
    const activeTag = computed(() => route.name === 'drive' && nav.area.value === 'all' && typeof route.query.tags === 'string'
      ? tags.tags.find(tag => tag.id === route.query.tags)?.id
      : undefined)
    const activeShortcut = computed(() => route.name === 'drive' && !route.query.tags && nav.area.value === 'all'
      ? shortcuts.items.find(item => item.id === nav.cid.value)?.id
      : undefined)
    onBeforeMount(() => {
      if (shortcuts.items.length === 0 && !shortcuts.loading)
        void shortcuts.load()
      if (tags.tags.length === 0 && !tags.loading)
        void tags.load()
    })
    const viewport = ref<HTMLElement>()
    const content = ref<HTMLElement>()
    const scroll = useScroll(viewport)
    // 列表异步加载、增删以及侧栏尺寸变化后，重新判断可滚动方向。
    useResizeObserver([viewport, content], scroll.measure)
    const mask = computed(() => {
      if (scroll.arrivedState.top && scroll.arrivedState.bottom)
        return 'none'
      const top = scroll.arrivedState.top
        ? '#000 0%'
        : 'transparent 0%, #0002 calc(var(--sider-mask-size) * 0.25), #0008 calc(var(--sider-mask-size) * 0.5), #000e calc(var(--sider-mask-size) * 0.75)'
      const bottom = scroll.arrivedState.bottom
        ? '#000 100%'
        : '#000e calc(100% - var(--sider-mask-size) * 0.75), #0008 calc(100% - var(--sider-mask-size) * 0.5), #0002 calc(100% - var(--sider-mask-size) * 0.25), transparent 100%'
      return `linear-gradient(to bottom, ${top}, #000 var(--sider-mask-size), #000 calc(100% - var(--sider-mask-size)), ${bottom})`
    })
    const context = ref<TagMenu>()
    const shortcutContext = ref<ShortcutMenu>()
    const dragging = ref('')
    const sorting = ref(false)
    const overList = ref(false)
    const sourceIndex = computed(() => shortcuts.items.findIndex(item => item.id === dragging.value))
    const targetIndex = ref(-1)
    const list = ref<HTMLElement>()
    const dragOffset = { x: 16, y: 16 }
    const dragWidth = ref(192)
    let cleanup: (() => void) | undefined
    onBeforeUnmount(() => cleanup?.())

    const percent = computed(() => {
      const allUse = spaceInfo?.state?.data?.space_info?.all_use?.size ?? 0
      const allTotal = spaceInfo?.state?.data?.space_info?.all_total?.size ?? 0
      return allTotal > 0 ? Math.min(100, Math.max(0, allUse / allTotal * 100)) : 0
    })

    async function openAccountPreferences() {
      await closeDrawer?.()
      openPreferences(['account'])
    }

    async function cloudDownload(defaultUrls = '') {
      const refresh = store.beginRefresh()
      if (await action.cloudDownload(store.nav.cid, store.path, defaultUrls))
        await refresh()
    }

    async function removeShortcut(id: string, name: string) {
      const confirmed = await modal.confirm({
        title: '删除快捷入口',
        keepPreviousVisible: true,
        content: () => (
          <div class="max-h-32 overflow-y-auto">
            <p>
              确定删除快捷入口“
              <bdi class="app-file-name-wrap">{name}</bdi>
              ”吗？文件夹本身不会被删除。
            </p>
          </div>
        ),
        confirmText: '删除',
        confirmColor: 'error',
        cancelText: '取消',
      })
      if (confirmed)
        await action.setShortcut(id, false)
    }

    const shortcutActions: ActionMenuGroup[] = [[{
      id: 'delete',
      label: '删除',
      leading: actionIcon(I.DELETE),
      tone: 'destructive',
      onSelect: () => {
        if (shortcutContext.value)
          return removeShortcut(shortcutContext.value.id, shortcutContext.value.name)
      },
    }]]

    function position(event: MouseEvent) {
      event.preventDefault()
      const target = event.currentTarget as HTMLElement
      if (event.type === 'click')
        target.focus({ preventScroll: true })
      const bounds = target.getBoundingClientRect()
      return event.type === 'contextmenu'
        ? { x: event.clientX, y: event.clientY }
        : { x: bounds.left, y: bounds.bottom }
    }

    function more(name: string, open: boolean, onClick: (event: MouseEvent) => void) {
      return (
        <Button
          variant="ghost"
          size="xs"
          shape="circle"
          class={[
            'ui-text-muted absolute top-1/2 right-1 -translate-y-1/2 [@media(pointer:coarse)]:size-11',
            !open && '[@media(hover:hover)]:pointer-events-none [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:pointer-events-auto [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-has-[:focus-visible]:pointer-events-auto [@media(hover:hover)]:group-has-[:focus-visible]:opacity-100',
          ]}
          aria-label={`更多操作：${name}`}
          aria-haspopup="menu"
          aria-expanded={open}
          title="更多"
          onClick={onClick}
        >
          <Icon name={I.MORE} size="sm" aria-hidden="true" />
        </Button>
      )
    }

    function openShortcutMenu(id: string, name: string, event: MouseEvent) {
      const point = position(event)
      context.value = undefined
      shortcutContext.value = { id, name, ...point }
    }

    const tagActions: ActionMenuGroup[] = [
      [{
        id: 'edit',
        label: '编辑',
        leading: actionIcon(I.RENAME),
        onSelect: () => {
          if (context.value)
            commands.open(context.value.tag)
        },
      }],
      [{
        id: 'delete',
        label: '删除',
        leading: actionIcon(I.DELETE),
        tone: 'destructive',
        onSelect: () => {
          if (context.value)
            return commands.remove(context.value.tag)
        },
      }],
    ]

    function openTagMenu(tag: Tag, event: MouseEvent) {
      const point = position(event)
      shortcutContext.value = undefined
      context.value = { tag, ...point }
    }

    function start(id: string, event: PointerEvent, source: DndSourceBindings) {
      if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
        return
      cleanup?.()
      const row = (event.currentTarget as HTMLElement).closest<HTMLElement>('[data-app-shortcut-id]')
      if (row) {
        const bounds = row.getBoundingClientRect()
        dragOffset.x = event.clientX - bounds.left
        dragOffset.y = event.clientY - bounds.top
        dragWidth.value = bounds.width
      }
      dragging.value = id
      targetIndex.value = sourceIndex.value
      overList.value = true
      const move = (pointer: PointerEvent) => {
        const ul = list.value?.querySelector('ul')
        const row = ul?.firstElementChild as HTMLElement | null
        if (!ul || !row)
          return
        const bounds = ul.getBoundingClientRect()
        overList.value = pointer.clientX >= bounds.left
          && pointer.clientX <= bounds.right
          && pointer.clientY >= bounds.top
          && pointer.clientY <= bounds.bottom
        if (!overList.value)
          return
        const style = getComputedStyle(ul)
        const height = row.offsetHeight
        const gap = Number.parseFloat(style.rowGap) || 0
        const y = pointer.clientY - bounds.top - (Number.parseFloat(style.paddingTop) || 0)
        targetIndex.value = Math.max(0, Math.min(shortcuts.items.length - 1, Math.floor((y + height / 2) / (height + gap))))
      }
      function clear() {
        document.removeEventListener('pointermove', move)
        document.removeEventListener('pointerup', drop, true)
        document.removeEventListener('pointercancel', cancel, true)
        dragging.value = ''
        sorting.value = false
        overList.value = false
        targetIndex.value = -1
        cleanup = undefined
      }
      function drop() {
        if (sorting.value && overList.value) {
          const target = shortcuts.items[targetIndex.value]
          if (target)
            void shortcuts.move(id, target.id)
        }
        clear()
      }
      function cancel() {
        clear()
      }
      document.addEventListener('pointermove', move)
      document.addEventListener('pointerup', drop, true)
      document.addEventListener('pointercancel', cancel, true)
      cleanup = clear
      source.onPointerdown(event)
    }

    function reorder(id: string, event: KeyboardEvent) {
      if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key))
        return
      event.preventDefault()
      const index = shortcuts.items.findIndex(item => item.id === id)
      const target = shortcuts.items[index + (event.key === 'ArrowUp' ? -1 : 1)]
      if (target)
        void shortcuts.move(id, target.id)
    }

    return () => (
      <>
        <div class="flex flex-none items-center justify-center px-3 py-5 [@media(height<=44rem)]:py-3">
          <LogoWordmark role="img" aria-label="115Master" class="text-base-content h-9 w-auto max-w-full" />
        </div>
        <div class="flex-none px-1 pb-5 [@media(height<=44rem)]:pb-3">
          <Button
            color="primary"
            variant="solid"
            size="sm"
            class="h-10 w-full gap-2 rounded-lg [@media(pointer:coarse)]:h-11"
            aria-label="离线下载"
            title="离线下载"
            onClick={() => cloudDownload()}
          >
            <Icon size="sm" name={I.ADD_LINK} aria-hidden="true" />
            <span>离线下载</span>
          </Button>
        </div>
        <div class="border-base-content/10 mb-3 flex-none border-b pb-3">
          <Menu personalLocationActive={!!activeShortcut.value || !!activeTag.value} />
        </div>
        <div
          ref={viewport}
          class="-mr-2 min-h-0 flex-1 [scrollbar-width:none] overflow-y-auto overscroll-y-none pr-2 [--sider-mask-size:min(var(--sider-row-height),50%)] [--sider-row-height:2.75rem] sm:[--sider-row-height:2.125rem] [&::-webkit-scrollbar]:hidden [@media(pointer:coarse)]:[--sider-row-height:2.75rem]"
          style={{ maskImage: mask.value }}
          data-ui-scrollbar-hidden=""
          role="region"
          aria-label="快捷入口和标签"
          tabindex={0}
        >
          <div ref={content} class="flex flex-col gap-0.5">
            {shortcuts.items.length > 0 && (
              <nav class="group/shortcuts" aria-label="快捷入口">
                <div class="flex h-11 items-center sm:h-9 [@media(pointer:coarse)]:h-11">
                  <h2 class="min-w-0 flex-1">
                    <button
                      type="button"
                      class={groupToggleClass}
                      aria-label="快捷入口"
                      aria-expanded={shortcutsExpanded.value}
                      aria-controls={shortcutsId}
                      onClick={() => shortcutsExpanded.value = !shortcutsExpanded.value}
                    >
                      <span class="ui-text-muted flex size-5 shrink-0 items-center justify-center">
                        <Icon name={I.SHORTCUT} size="md" aria-hidden="true" />
                      </span>
                      <span class="min-w-0 flex-1">快捷入口</span>
                      <Icon name={I.RIGHT} size="xs" class={['ui-text-muted shrink-0', shortcutsExpanded.value && 'rotate-90']} aria-hidden="true" />
                    </button>
                  </h2>
                </div>
                <div id={shortcutsId} hidden={!shortcutsExpanded.value} class="pt-1 pb-3 pl-4">
                  <DndMonitor>
                    {{ default: ({ active }: { active: boolean }) => (
                      <div
                        ref={(value) => {
                          list.value = value as HTMLElement | undefined
                        }}
                      >
                        <ul class="flex w-full flex-col gap-0.5">
                          {shortcuts.items.map((item, index) => (
                            <li
                              key={item.id}
                              class={[
                                'app-sider-shortcut group relative',
                                active && sorting.value && overList.value && index === targetIndex.value && index !== sourceIndex.value && [
                                  'before:bg-primary before:ui-z-raised before:pointer-events-none before:absolute before:inset-x-3 before:h-0.5 before:rounded-full',
                                  index < sourceIndex.value ? 'before:-top-px' : 'before:-bottom-px',
                                ],
                              ]}
                              data-app-shortcut-id={item.id}
                              data-app-shortcut-sort-source={active && dragging.value === item.id}
                              onContextmenu={event => openShortcutMenu(item.id, item.name, event)}
                            >
                              <DndSource
                                payload={() => {
                                  sorting.value = true
                                  return { id: item.id, type: 'shortcut' } satisfies ShortcutDrag
                                }}
                                offset={dragOffset}
                              >
                                {{
                                  default: ({ sourceProps }: { sourceProps: DndSourceBindings }) => (
                                    <FileDndTarget
                                      cid={item.id}
                                      onDrop={files => props.onDragMove(item.id, files)}
                                    >
                                      {{ default: ({ targetProps: fileTarget, hovering: fileHovering }: { targetProps: FileDndTargetBindings, hovering: boolean }) => (
                                        <div ref={fileTarget.ref} class={['relative h-(--sider-row-height)', active && dragging.value === item.id && 'opacity-20']}>
                                          <button
                                            type="button"
                                            class="app-sider-shortcut-handle ui-text-muted ui-z-raised absolute inset-y-0 left-3 flex w-5 cursor-grab touch-none items-center justify-center rounded-lg active:cursor-grabbing"
                                            aria-label={`拖动排序：${item.name}`}
                                            aria-description="按住拖动，或按 Alt 加上、下方向键调整位置"
                                            aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                                            onPointerdown={event => start(item.id, event, sourceProps)}
                                            onKeydown={event => reorder(item.id, event)}
                                          >
                                            <Icon name={I.DRAG_HANDLE} size="sm" aria-hidden="true" />
                                          </button>
                                          <RouterLink
                                            class={[
                                              rowClass,
                                              'data-[drop-zone=true]:bg-primary/10 data-[drop-zone=true]:ring-primary select-none data-[drop-zone=true]:ring-2 data-[drop-zone=true]:ring-inset',
                                              activeShortcut.value === item.id ? 'bg-primary/10 group-hover:bg-primary/15 text-primary font-medium' : 'group-hover:bg-base-content/5',
                                              activeShortcut.value !== item.id && shortcutContext.value?.id === item.id && 'bg-base-content/5',
                                            ]}
                                            activeClass=""
                                            exactActiveClass=""
                                            ariaCurrentValue="false"
                                            aria-current={activeShortcut.value === item.id ? 'page' : undefined}
                                            data-drop-zone={fileHovering}
                                            title={item.name}
                                            aria-description="按 Alt 加上、下方向键调整位置"
                                            aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                                            draggable={false}
                                            to={{ name: 'drive', params: { cid: item.id } }}
                                            onKeydown={event => reorder(item.id, event)}
                                          >
                                            <LocationIcon class="app-sider-shortcut-icon" avatar={avatars.value[item.name.trim()]} />
                                            <FileName class="flex-1" name={item.name} directory title={false} />
                                          </RouterLink>
                                          {more(item.name, shortcutContext.value?.id === item.id, event => openShortcutMenu(item.id, item.name, event))}
                                        </div>
                                      ) }}
                                    </FileDndTarget>
                                  ),
                                  ghost: () => (
                                    <div
                                      class="bg-base-200 relative h-11 rounded-lg text-sm shadow-xl sm:h-8.5 [@media(pointer:coarse)]:h-11"
                                      style={`width:${dragWidth.value}px`}
                                    >
                                      <span class="flex h-full items-center gap-2.5 pr-10 pl-3">
                                        <LocationIcon avatar={avatars.value[item.name.trim()]} />
                                        <FileName name={item.name} directory />
                                      </span>
                                    </div>
                                  ),
                                }}
                              </DndSource>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) }}
                  </DndMonitor>
                </div>
              </nav>
            )}
            <nav aria-label="标签">
              <div class="flex h-11 items-center sm:h-9 [@media(pointer:coarse)]:h-11">
                <h2 class="min-w-0 flex-1">
                  <button
                    type="button"
                    class={groupToggleClass}
                    aria-label="标签"
                    aria-expanded={tagsExpanded.value}
                    aria-controls={tagsId}
                    onClick={() => tagsExpanded.value = !tagsExpanded.value}
                  >
                    <span class="ui-text-muted flex size-5 shrink-0 items-center justify-center">
                      <Icon name={I.TAG} size="md" aria-hidden="true" />
                    </span>
                    <span class="min-w-0 flex-1">标签</span>
                    <Icon name={I.RIGHT} size="xs" class={['ui-text-muted shrink-0', tagsExpanded.value && 'rotate-90']} aria-hidden="true" />
                  </button>
                </h2>
              </div>
              <div id={tagsId} hidden={!tagsExpanded.value} class="pt-1 pb-3 pl-4">
                {tags.loading && tags.tags.length === 0
                  ? (
                      <div role="status" class="flex w-full flex-col gap-0.5">
                        <span class="sr-only">正在加载标签…</span>
                        {tagSkeletonWidths.map((width, index) => (
                          <div key={index} aria-hidden="true" class={rowClass}>
                            <span class="flex size-5 flex-none items-center justify-center">
                              <Skeleton shape="circle" class="size-2.5" />
                            </span>
                            <Skeleton shape="line" class={['h-3.5', width]} />
                          </div>
                        ))}
                      </div>
                    )
                  : (
                      <ul class="flex w-full flex-col gap-0.5">
                        {tags.tags.map(tag => (
                          <li key={tag.id} class="group relative" onContextmenu={event => openTagMenu(tag, event)}>
                            <FileDndTarget onDrop={files => props.onDragTag(tag.id, files)}>
                              {{ default: ({ targetProps, hovering }: { targetProps: FileDndTargetBindings, hovering: boolean }) => (
                                <div ref={targetProps.ref}>
                                  <RouterLink
                                    class={[
                                      rowClass,
                                      'data-[drop-zone=true]:bg-primary/10 data-[drop-zone=true]:ring-primary data-[drop-zone=true]:ring-2 data-[drop-zone=true]:ring-inset',
                                      activeTag.value === tag.id ? 'bg-primary/10 group-hover:bg-primary/15 text-primary font-medium' : 'group-hover:bg-base-content/5',
                                      activeTag.value !== tag.id && context.value?.tag.id === tag.id && 'bg-base-content/5',
                                    ]}
                                    activeClass=""
                                    exactActiveClass=""
                                    ariaCurrentValue="false"
                                    aria-current={activeTag.value === tag.id ? 'page' : undefined}
                                    data-drop-zone={hovering}
                                    title={tag.name}
                                    to={{ name: 'drive', query: { tags: tag.id } }}
                                  >
                                    <span aria-hidden="true" class="flex size-5 flex-none items-center justify-center">
                                      <span
                                        class={[
                                          'size-2.5 rounded-full',
                                          tag.color === LabelColor.Blank ? 'border-base-content/30 bg-base-content/5 border' : '',
                                        ]}
                                        style={tag.color === LabelColor.Blank ? undefined : { backgroundColor: tag.color }}
                                      />
                                    </span>
                                    <span class="min-w-0 truncate">{tag.name}</span>
                                  </RouterLink>
                                  {more(tag.name, context.value?.tag.id === tag.id, event => openTagMenu(tag, event))}
                                </div>
                              ) }}
                            </FileDndTarget>
                          </li>
                        ))}
                      </ul>
                    )}
                <Button
                  variant="ghost"
                  size="sm"
                  class="mt-1 h-(--sider-row-height) w-full justify-start gap-2.5 rounded-lg px-3 text-sm font-normal"
                  aria-label="新建标签"
                  onClick={() => commands.open()}
                >
                  <Icon name={I.PLUS} size="md" class="ui-text-muted" aria-hidden="true" />
                  <span>新建标签</span>
                </Button>
              </div>
            </nav>
          </div>
        </div>
        {spaceInfo.state?.state === true
          ? (
              <button
                type="button"
                class={[
                  spaceCardClass,
                  'focus-visible:outline-primary cursor-pointer text-left hover:bg-[color-mix(in_oklab,var(--color-base-300),var(--color-base-content)_5%)] focus-visible:outline-2 focus-visible:-outline-offset-2',
                ]}
                aria-label="查看账号存储空间"
                aria-haspopup="dialog"
                aria-describedby={spaceDescriptionId}
                onClick={openAccountPreferences}
              >
                <span id={spaceDescriptionId} class="ui-text-muted flex items-baseline justify-between gap-2 text-xs">
                  <span>
                    已用
                    {' '}
                    <span class="text-base-content">{format.fileSize(spaceInfo?.state?.data?.space_info?.all_use?.size ?? 0)}</span>
                  </span>
                  <span>
                    共
                    {' '}
                    {format.fileSize(spaceInfo?.state?.data?.space_info?.all_total?.size ?? 0)}
                  </span>
                </span>
                <progress class="progress text-base-content/40 h-1 w-full" aria-hidden="true" max={100} value={percent.value} />
              </button>
            )
          : spaceInfo.isLoading && (
            <div class={spaceCardClass} role="status">
              <span class="sr-only">正在加载存储空间…</span>
              <div aria-hidden="true" class="flex h-4 items-center justify-between gap-2">
                <Skeleton shape="line" class="h-3 w-20" />
                <Skeleton shape="line" class="h-3 w-14" />
              </div>
              <Skeleton shape="line" class="h-1 w-full" />
            </div>
          )}
        <ActionMenu
          aria-label="快捷入口操作"
          groups={shortcutActions}
          open={shortcutContext.value !== undefined}
          position={shortcutContext.value ?? { x: 0, y: 0 }}
          onUpdate:open={(open) => {
            if (!open)
              shortcutContext.value = undefined
          }}
        />
        <ActionMenu
          aria-label="标签操作"
          groups={tagActions}
          open={context.value !== undefined}
          position={context.value ?? { x: 0, y: 0 }}
          onUpdate:open={(open) => {
            if (!open)
              context.value = undefined
          }}
        />
      </>
    )
  },
})

export default SiderContent
