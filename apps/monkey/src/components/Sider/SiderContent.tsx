import type { Share } from '@115master/drive115'
import type { ActionMenuGroup, DndSourceBindings } from '@115master/ui'
import type { PropType } from 'vue'
import type { FileDndTargetBindings } from '../FileDnd'
import type { Tag } from '@/store/tagList'
import { Api } from '@115master/drive115'
import { ActionMenu, Button, DndMonitor, DndSource } from '@115master/ui'
import { format } from '@115master/utils'
import { useResizeObserver, useScroll } from '@vueuse/core'
import { computed, defineComponent, onBeforeMount, ref, TransitionGroup } from 'vue'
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
    const sourceIndex = computed(() => shortcuts.items.findIndex(item => item.id === dragging.value))
    const targetIndex = ref(-1)
    const list = ref<HTMLElement>()
    const dragOffset = { x: 16, y: 16 }
    const dragWidth = ref(192)
    const projected = computed(() => {
      if (sourceIndex.value < 0 || targetIndex.value < 0 || sourceIndex.value === targetIndex.value)
        return shortcuts.items
      const next = [...shortcuts.items]
      const [item] = next.splice(sourceIndex.value, 1)
      if (!item)
        return shortcuts.items
      next.splice(targetIndex.value, 0, item)
      return next
    })

    const percent = computed(() => {
      const allUse = spaceInfo?.state?.data?.space_info?.all_use?.size ?? 0
      const allTotal = spaceInfo?.state?.data?.space_info?.all_total?.size ?? 1
      return (allUse / allTotal * 100).toFixed(2)
    })

    async function cloudDownload(defaultUrls = '') {
      if (await action.cloudDownload(store.nav.cid, store.path, defaultUrls))
        store.afterAction()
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

    function openShortcutMenu(id: string, name: string, event: MouseEvent) {
      event.preventDefault()
      context.value = undefined
      shortcutContext.value = { id, name, x: event.clientX, y: event.clientY }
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
      event.preventDefault()
      shortcutContext.value = undefined
      context.value = { tag, x: event.clientX, y: event.clientY }
    }

    function start(id: string, event: PointerEvent, source: DndSourceBindings) {
      const row = (event.currentTarget as HTMLElement).closest<HTMLElement>('[data-app-shortcut-id]')
      if (row) {
        const bounds = row.getBoundingClientRect()
        dragOffset.x = event.clientX - bounds.left
        dragOffset.y = event.clientY - bounds.top
        dragWidth.value = bounds.width
      }
      dragging.value = id
      targetIndex.value = sourceIndex.value
      let overList = true
      const move = (pointer: PointerEvent) => {
        const ul = list.value?.querySelector('ul')
        const row = ul?.firstElementChild as HTMLElement | null
        if (!ul || !row)
          return
        const bounds = ul.getBoundingClientRect()
        overList = pointer.clientX >= bounds.left
          && pointer.clientX <= bounds.right
          && pointer.clientY >= bounds.top
          && pointer.clientY <= bounds.bottom
        if (!overList)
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
        queueMicrotask(() => {
          dragging.value = ''
          targetIndex.value = -1
        })
      }
      function drop() {
        if (overList) {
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
      source.onPointerdown(event)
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
              <nav aria-label="快捷入口">
                <h2 class="text-base-content/50 mb-1 flex h-(--sider-heading-height) items-center border border-transparent px-4 text-xs font-medium">
                  快捷入口
                </h2>
                <DndMonitor>
                  {{ default: ({ active }: { active: boolean }) => (
                    <div
                      ref={(value) => {
                        list.value = value as HTMLElement | undefined
                      }}
                    >
                      <ul class="flex w-full flex-col gap-0.5 rounded-xl p-1">
                        <TransitionGroup moveClass="transition-transform duration-200 ease-[var(--ui-ease-standard)]">
                          {(active ? projected.value : shortcuts.items).map(item => (
                            <li
                              key={item.id}
                              class={[
                                'group transition-[opacity,transform] duration-200 ease-[var(--ui-ease-standard)]',
                                active && dragging.value === item.id ? 'opacity-0' : 'opacity-100',
                              ]}
                              data-app-shortcut-id={item.id}
                              data-app-shortcut-sort-source={active && dragging.value === item.id}
                              onContextmenu={event => openShortcutMenu(item.id, item.name, event)}
                            >
                              <DndSource
                                payload={() => ({ id: item.id, type: 'shortcut' } satisfies ShortcutDrag)}
                                offset={dragOffset}
                              >
                                {{
                                  default: ({ sourceProps }: { sourceProps: DndSourceBindings }) => (
                                    <FileDndTarget
                                      cid={item.id}
                                      onDrop={files => props.onDragMove(item.id, files)}
                                    >
                                      {{ default: ({ targetProps: fileTarget, hovering: fileHovering }: { targetProps: FileDndTargetBindings, hovering: boolean }) => (
                                        <div ref={fileTarget.ref} class="relative h-9 sm:h-8">
                                          <RouterLink
                                            class={[
                                              'hover:bg-primary/10 hover:border-primary/10 hover:text-primary data-[drop-zone=true]:bg-primary/10 data-[drop-zone=true]:ring-primary flex h-9 w-full items-center justify-start gap-2 rounded-lg border border-transparent pr-3 pl-9 text-sm font-normal transition-[background-color,border-color,color,padding-left] duration-200 ease-[var(--ui-ease-standard)] data-[drop-zone=true]:ring-2 data-[drop-zone=true]:ring-inset sm:h-8 md:pl-3 md:group-hover:pl-9 md:group-has-[button:focus-visible]:pl-9',
                                              shortcutContext.value?.id === item.id && 'bg-primary/10 text-primary ring-primary/40 ring-1 ring-inset',
                                            ]}
                                            activeClass="bg-primary/10 border-primary/10 text-primary font-medium"
                                            data-drop-zone={fileHovering}
                                            title={item.name}
                                            to={{ name: 'drive', params: { cid: item.id } }}
                                          >
                                            <LocationIcon avatar={avatars.value[item.name.trim()]} />
                                            <span class="min-w-0 truncate">{item.name}</span>
                                          </RouterLink>
                                          <button
                                            type="button"
                                            aria-label={`拖动快捷入口：${item.name}`}
                                            class="text-base-content/40 hover:bg-base-content/10 hover:text-base-content focus-visible:ring-primary absolute top-1/2 left-1 flex size-7 -translate-y-1/2 cursor-grab touch-none items-center justify-center rounded-md opacity-100 transition-opacity duration-200 focus-visible:ring-2 focus-visible:outline-none active:cursor-grabbing md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100"
                                            onPointerdown={event => start(item.id, event, sourceProps)}
                                          >
                                            <Icon name={I.DRAG_HANDLE} size="lg" />
                                          </button>
                                        </div>
                                      ) }}
                                    </FileDndTarget>
                                  ),
                                  ghost: () => (
                                    <div
                                      class="bg-base-100/95 relative h-9 rounded-lg text-sm shadow-xl backdrop-blur-md sm:h-8"
                                      style={`width:${dragWidth.value}px`}
                                    >
                                      <span class="flex h-full items-center gap-2 pr-3 pl-9">
                                        <LocationIcon avatar={avatars.value[item.name.trim()]} />
                                        <span class="min-w-0 truncate">{item.name}</span>
                                      </span>
                                      <span class="text-base-content/50 absolute top-1/2 left-1 flex size-7 -translate-y-1/2 items-center justify-center">
                                        <Icon name={I.DRAG_HANDLE} size="lg" />
                                      </span>
                                    </div>
                                  ),
                                }}
                              </DndSource>
                            </li>
                          ))}
                        </TransitionGroup>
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
                    <li key={tag.id}>
                      <RouterLink
                        class={[
                          'hover:bg-primary/10 hover:border-primary/10 hover:text-primary flex h-9 w-full items-center justify-start gap-2 rounded-lg border border-transparent px-3 text-sm font-normal transition-colors duration-200 ease-[var(--ui-ease-standard)] sm:h-8',
                          store.query.tags === tag.id && 'bg-primary/10 border-primary/10 text-primary font-medium',
                          context.value?.tag.id === tag.id && 'bg-primary/10 text-primary ring-primary/40 ring-1 ring-inset',
                        ]}
                        activeClass=""
                        exactActiveClass=""
                        ariaCurrentValue={store.query.tags === tag.id ? 'page' : 'false'}
                        title={tag.name}
                        to={{ name: 'drive', query: { tags: tag.id } }}
                        onContextmenu={event => openTagMenu(tag, event)}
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
