import type { Share } from '@115master/drive115'
import type { Ref } from 'vue'
import type { FileListHandle } from '@/components/FileList/FileList'
import type { DriveActionId, LIST_ACTIONS } from '@/preferences/driveShortcuts'
import type { useDriveStore } from '@/store/driveList'
import { isUnresolvedShortcut, matchAction } from '@115master/shared/shortcuts'
import { useEventListener } from '@vueuse/core'
import { computed, nextTick, shallowRef, watch } from 'vue'
import { driveListFocus } from '@/app/driveListFocus'
import { useDriveShortcutModel } from '@/hooks/useShortcutPreferences'
import { getFilesItemId } from '@/utils/filesItem'

type Item = Share.Entity.FilesItem
type Handler = () => void

export function useDriveKeyboard(options: {
  store: ReturnType<typeof useDriveStore>
  host: Ref<HTMLElement | undefined>
  list: Ref<FileListHandle | undefined>
  blocked: () => boolean
  open: (item: Item) => void
  clear: () => void
  selectAll: () => void
  actions: (item: Item | undefined, single: Item | undefined) => Record<DriveActionId, (() => void) | undefined>
}) {
  const { store, host, list } = options
  const model = useDriveShortcutModel()
  const focusedId = shallowRef<string>()
  const focused = shallowRef(false)
  const activeItem = computed(() => store.items.find(item => getFilesItemId(item) === focusedId.value) ?? store.items[0])
  let range: { anchor: string, items: readonly Item[] } | undefined
  let composing = false
  useEventListener(host, 'compositionstart', () => composing = true)
  useEventListener(host, 'compositionend', () => composing = false)

  watch(() => store.query.page, () => {
    focusedId.value = undefined
    range = undefined
  })

  function focusItem(item?: Item, scroll = true) {
    if (item) {
      focusedId.value = getFilesItemId(item)
      if (scroll)
        list.value?.scrollToItem(store.items.indexOf(item))
    }
    host.value?.focus({ preventScroll: true })
  }

  const focusReady = () => store.active && !store.loading && !options.blocked() && !!host.value
    && driveListFocus.value === store.route.fullPath
  watch(focusReady, async (ready) => {
    if (!ready)
      return
    await nextTick()
    if (focusReady()) {
      driveListFocus.value = undefined
      focusItem(activeItem.value, false)
    }
  }, { flush: 'post', immediate: true })

  function step(offset: number, extend: boolean) {
    const item = activeItem.value
    const items = store.items
    if (!item)
      return
    const index = items.indexOf(item)
    const targetIndex = Math.max(0, Math.min(items.length - 1, index + offset))
    const target = items[targetIndex]!
    if (extend) {
      range ??= { anchor: getFilesItemId(item), items: [...store.selection.values] }
      const anchor = items.findIndex(item => getFilesItemId(item) === range?.anchor)
      if (anchor < 0)
        range = { anchor: getFilesItemId(item), items: [...store.selection.values] }
      const origin = anchor < 0 ? index : anchor
      const add = new Set([...range.items, ...items.slice(Math.min(origin, targetIndex), Math.max(origin, targetIndex) + 1)])
      store.selection.batch({ add: [...add], remove: store.selection.values.filter(item => !add.has(item)) })
    }
    else {
      range = undefined
    }
    focusItem(target)
  }

  const navigation = {
    up: () => step(-1, false),
    down: () => step(1, false),
    rangeUp: () => step(-1, true),
    rangeDown: () => step(1, true),
    toggle: () => {
      range = undefined
      const item = activeItem.value
      if (item)
        store.selection.toggle(item, !store.selection.checked.has(item))
    },
    open: () => {
      if (activeItem.value)
        options.open(activeItem.value)
    },
    selectAll: () => {
      range = undefined
      options.selectAll()
    },
    escape: () => {
      range = undefined
      options.clear()
    },
  } satisfies Record<keyof typeof LIST_ACTIONS, Handler>

  function keydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.target !== host.value || composing || isUnresolvedShortcut(event)
      || !store.active || store.loading || options.blocked()) {
      return
    }
    const selected = store.selection.values
    const current = activeItem.value
    const single = selected.length === 0 ? current : selected.length === 1 ? selected[0] : undefined
    const match = matchAction(event, model.mergedActionKeyBindings.value, {
      ...navigation,
      ...options.actions(current, single),
      escape: selected.length ? navigation.escape : undefined,
    })
    if (!match?.action)
      return
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat || event.key.startsWith('Arrow'))
      match.action()
  }

  function pointerdown(event: PointerEvent) {
    const target = event.target
    if (!(target instanceof Element) || target.closest('button, a, input, textarea, select, [contenteditable], [role="button"]'))
      return
    const cell = target.closest<HTMLElement>('[data-file-cell]')
    const index = cell ? Number(cell.dataset.fileCell) : -1
    range = undefined
    focusItem(store.items[index], false)
  }

  return {
    activeItem,
    focused,
    focusItem,
    keydown,
    pointerdown,
    focus: () => focused.value = true,
    blur: () => {
      focused.value = false
      composing = false
    },
    tip: (...ids: DriveActionId[]) => model.getShortcutsTip(...ids),
    restoreAfterOverlay: () => nextTick(() => {
      if (store.active && !options.blocked())
        focusItem(activeItem.value, false)
    }),
  }
}
