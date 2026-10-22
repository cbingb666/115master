import type { Share } from '@115master/drive115'
import type { ActionMenuGroup, DndSourceBindings } from '@115master/ui'
import type { PropType } from 'vue'
import type { FileDndTargetBindings } from '../FileDnd'
import type { Tag } from '@/store/tagList'
import { Api } from '@115master/drive115'
import { ActionMenu, Button, DndMonitor, DndSource } from '@115master/ui'
import { format } from '@115master/utils'
import { useResizeObserver, useScroll } from '@vueuse/core'
import { computed, defineComponent, onBeforeMount, onBeforeUnmount, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { useAppModal } from '@/app/modal'
import LogoWordmark from '@/assets/logo-wordmark-inline.svg?component'
import { Menu } from '@/components/Menu'
import { useActressAvatars } from '@/hooks/useActressAvatar'
import { useDriveAction } from '@/hooks/useDriveAction'
import { useTagManagement } from '@/hooks/useTagManagement'
import { I, Icon } from '@/icons'
import { useDriveStore } from '@/store/driveList'
import { useDriveSpaceInfoStore } from '@/store/driveSpaceInfo'
import { useShortcutStore } from '@/store/shortcutList'
import { useTagStore } from '@/store/tagList'
import { actionIcon } from '@/utils/action'
import { FileDndTarget } from '../FileDnd'
import LocationIcon from '../LocationIcon/LocationIcon'

const { LabelColor } = Api.TagApi.Req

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
  },
  setup: (props) => {
    const action = useDriveAction()
    const modal = useAppModal()
    const commands = useTagManagement()
    const store = useDriveStore()
    const spaceInfo = useDriveSpaceInfoStore()
    const shortcuts = useShortcutStore()
    const avatars = useActressAvatars(() => shortcuts.items.map(item => item.name))
    const tags = useTagStore()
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
      return `linear-gradient(to bottom, ${scroll.arrivedState.top ? '#000' : 'transparent'}, #000 24px, #000 calc(100% - 24px), ${scroll.arrivedState.bottom ? '#000' : 'transparent'})`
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
      const allTotal = spaceInfo?.state?.data?.space_info?.all_total?.size ?? 1
      return (allUse / allTotal * 100).toFixed(2)
    })

    async function cloudDownload(defaultUrls = '') {
      const refresh = store.beginRefresh()
      if (await action.cloudDownload(store.nav.cid, store.path, defaultUrls))
        await refresh()
    }

    async function removeShortcut(id: string, name: string) {
      const confirmed = await modal.confirm({
        title: '删除快捷入口',
        content: `确定删除快捷入口“${name}”吗？文件夹本身不会被删除。`,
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
            'text-base-content/60 absolute top-1/2 right-1 -translate-y-1/2',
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
        <div class="flex flex-none items-center justify-between gap-3 pt-4 pr-1 pb-3 pl-4">
          <LogoWordmark role="img" aria-label="115Master" class="text-base-content h-8 w-auto" />
          <Button
            variant="ghost"
            size="sm"
            shape="circle"
            class="text-primary size-9 flex-none sm:size-8"
            aria-label="离线下载"
            title="离线下载"
            onClick={() => cloudDownload()}
          >
            <Icon size="sm" name={I.ADD_LINK} aria-hidden="true" />
          </Button>
        </div>
        <div class="flex-none">
          <Menu />
        </div>
        {(shortcuts.items.length > 0 || tags.tags.length > 0) && (
          <hr
            class="border-base-content/5 my-3 w-full flex-none border-t"
            aria-label="快捷入口和标签"
          />
        )}
        <div
          ref={viewport}
          class="-mr-2 min-h-0 flex-1 overflow-y-auto pr-2 [--sider-heading-height:2rem] [scrollbar-width:none] sm:[--sider-heading-height:1.5rem] [&::-webkit-scrollbar]:hidden"
          style={{ maskImage: mask.value }}
          role="region"
          aria-label="快捷入口和标签"
          tabindex={0}
        >
          <div ref={content}>
            {shortcuts.items.length > 0 && (
              <nav class="group/shortcuts" aria-label="快捷入口">
                <h2 class="text-base-content/50 mb-1 flex h-(--sider-heading-height) items-center justify-between gap-2 border border-transparent px-4 text-xs font-medium">
                  <span>快捷入口</span>
                  <span class="inline-flex shrink-0 items-center gap-1 text-[11px] leading-4 font-normal whitespace-nowrap opacity-0 transition-opacity duration-150 group-hover/shortcuts:opacity-100 group-has-[:focus-visible]/shortcuts:opacity-100 motion-reduce:transition-none [@media(hover:none)]:opacity-100">
                    <Icon name={I.DRAG_HANDLE} size="xs" aria-hidden="true" />
                    <span>拖动排序</span>
                  </span>
                </h2>
                <DndMonitor>
                  {{ default: ({ active }: { active: boolean }) => (
                    <div
                      ref={(value) => {
                        list.value = value as HTMLElement | undefined
                      }}
                    >
                      <ul class="flex w-full flex-col gap-0.5 rounded-xl p-1">
                        {shortcuts.items.map((item, index) => (
                          <li
                            key={item.id}
                            class={[
                              'group relative',
                              active && sorting.value && overList.value && index === targetIndex.value && index !== sourceIndex.value && [
                                'before:bg-primary before:pointer-events-none before:absolute before:inset-x-3 before:z-10 before:h-0.5 before:rounded-full',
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
                                      <div ref={fileTarget.ref} class={['relative h-9 sm:h-8', active && dragging.value === item.id && 'opacity-20']}>
                                        <RouterLink
                                          class={[
                                            'data-[drop-zone=true]:bg-primary/10 data-[drop-zone=true]:ring-primary hover:bg-base-content/5 flex h-9 w-full cursor-grab touch-pan-y items-center justify-start gap-2 rounded-lg border border-transparent pr-10 pl-3 text-sm font-normal select-none data-[drop-zone=true]:ring-2 data-[drop-zone=true]:ring-inset sm:h-8',
                                            shortcutContext.value?.id === item.id && 'bg-primary/10 ring-primary/40 ring-1 ring-inset',
                                          ]}
                                          activeClass="bg-primary/10 border-primary/10 font-medium"
                                          data-drop-zone={fileHovering}
                                          title={item.name}
                                          aria-description="拖动排序，或按 Alt 加上、下方向键调整位置"
                                          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                                          draggable={false}
                                          to={{ name: 'drive', params: { cid: item.id } }}
                                          onPointerdown={event => start(item.id, event, sourceProps)}
                                          onKeydown={event => reorder(item.id, event)}
                                        >
                                          <LocationIcon avatar={avatars.value[item.name.trim()]} />
                                          <span class="min-w-0 truncate">{item.name}</span>
                                        </RouterLink>
                                        {more(item.name, shortcutContext.value?.id === item.id, event => openShortcutMenu(item.id, item.name, event))}
                                      </div>
                                    ) }}
                                  </FileDndTarget>
                                ),
                                ghost: () => (
                                  <div
                                    class="bg-base-100 relative h-9 rounded-lg text-sm shadow-xl sm:h-8"
                                    style={`width:${dragWidth.value}px`}
                                  >
                                    <span class="flex h-full items-center gap-2 pr-10 pl-3">
                                      <LocationIcon avatar={avatars.value[item.name.trim()]} />
                                      <span class="min-w-0 truncate">{item.name}</span>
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
              </nav>
            )}
            {tags.tags.length > 0 && (
              <nav
                class={shortcuts.items.length > 0 ? 'border-base-content/5 mt-2 border-t pt-2' : ''}
                aria-label="标签"
              >
                <div class="mb-1 flex h-(--sider-heading-height) items-center gap-1 border border-transparent pr-1 pl-4">
                  <h2 class="text-base-content/50 flex-1 text-xs font-medium">
                    标签
                  </h2>
                  <Button
                    variant="ghost"
                    size="xs"
                    shape="circle"
                    class="text-base-content/40"
                    aria-label="新建标签"
                    title="新建标签"
                    onClick={() => commands.open()}
                  >
                    <Icon name={I.PLUS} size="sm" />
                  </Button>
                </div>
                <ul class="flex w-full flex-col gap-0.5 rounded-xl p-1">
                  {tags.tags.map(tag => (
                    <li key={tag.id} class="group relative" onContextmenu={event => openTagMenu(tag, event)}>
                      <RouterLink
                        class={[
                          'flex h-9 w-full items-center justify-start gap-2 rounded-lg border border-transparent pr-10 pl-3 text-sm font-normal sm:h-8',
                          store.query.tags === tag.id && 'bg-primary/10 border-primary/10 font-medium',
                          context.value?.tag.id === tag.id && 'bg-primary/10 ring-primary/40 ring-1 ring-inset',
                        ]}
                        activeClass=""
                        exactActiveClass=""
                        ariaCurrentValue={store.query.tags === tag.id ? 'page' : 'false'}
                        title={tag.name}
                        to={{ name: 'drive', query: { tags: tag.id } }}
                      >
                        <span
                          aria-hidden="true"
                          class="flex size-4.5 flex-none items-center"
                        >
                          <span
                            class={[
                              'size-2.5 rounded-full',
                              tag.color === LabelColor.Blank ? 'border-base-content/30 bg-base-content/5 border' : '',
                            ]}
                            style={tag.color === LabelColor.Blank ? undefined : { backgroundColor: tag.color }}
                          />
                        </span>
                        <span class="truncate">{tag.name}</span>
                      </RouterLink>
                      {more(tag.name, context.value?.tag.id === tag.id, event => openTagMenu(tag, event))}
                    </li>
                  ))}
                </ul>
              </nav>
            )}
          </div>
        </div>
        <div class="bg-base-content/5 my-3 h-px w-full" />
        <div class="mb-3 flex flex-none flex-col gap-1.5" v-show={spaceInfo.state?.state === true}>
          <div class="text-base-content/60 flex items-baseline gap-1.5 text-xs">
            <span class="text-base-content/85 font-medium">
              {format.fileSize(spaceInfo?.state?.data?.space_info?.all_use?.size ?? 0)}
            </span>
            <span>/</span>
            <span>{format.fileSize(spaceInfo?.state?.data?.space_info?.all_total?.size ?? 0)}</span>
          </div>
          <progress class="progress progress-primary h-1.5 w-full" max={100} value={percent.value} />
        </div>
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
