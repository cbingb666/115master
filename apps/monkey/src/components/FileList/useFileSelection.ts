import type { Share } from '@115master/drive115'
import type { CollectionSelectionAdapter, CollectionSelectionOptions } from '@115master/ui'
import { useCollectionSelection, useModalMonitor } from '@115master/ui'
import { computed } from 'vue'
import { getFilesItemId } from '@/utils/filesItem'

export interface FileSelectionOptions {
  items: Share.Entity.FilesItem[]
  keyboard?: boolean
  selected: Set<Share.Entity.FilesItem>
  set: (item: Share.Entity.FilesItem, selected: boolean) => void
  clear: () => void
  batch?: CollectionSelectionAdapter<Share.Entity.FilesItem>['batch']
  container: () => HTMLElement | undefined
  queryKeysInRect?: CollectionSelectionOptions<Share.Entity.FilesItem>['queryKeysInRect']
  onActivate: (item: Share.Entity.FilesItem) => void
  onDragMove?: (cid: string, items: Share.Entity.FilesItem[]) => void
}

export function useFileSelection(options: FileSelectionOptions) {
  const modal = useModalMonitor()
  const selection = useCollectionSelection<Share.Entity.FilesItem>({
    items: () => options.items,
    key: getFilesItemId,
    selection: {
      has: item => options.selected.has(item),
      set: options.set,
      clear: options.clear,
      size: () => options.selected.size,
      batch: options.batch,
    },
    container: () => {
      const element = options.container()
      return modal.active.value && (!element || !modal.element.value?.contains(element)) ? undefined : element
    },
    onActivate: options.onActivate,
    keyboard: options.keyboard,
    queryKeysInRect: options.queryKeysInRect,
  })

  const contextmenuShow = computed({
    get: () => selection.menu.value !== null,
    set: (show) => {
      if (!show)
        selection.closeMenu()
    },
  })
  const contextmenuPosition = computed(() => selection.menu.value ?? { x: 0, y: 0 })

  const dragPayload = (item: Share.Entity.FilesItem) => () => {
    if (!options.selected.has(item))
      selection.set(item, true)
    return options.selected.size > 0 ? Array.from(options.selected) : [item]
  }

  const itemProps = (item: Share.Entity.FilesItem, dragging: boolean) => ({
    ...selection.itemProps(item),
    checked: options.selected.has(item),
    data: item,
    dragging: dragging && options.selected.has(item),
    pathSelect: false,
    menuOpen: selection.menu.value !== null && getFilesItemId(selection.menu.value.item) === getFilesItemId(item),
    onMore: (position: { x: number, y: number }) => selection.openMenu(item, position),
    onChecked: (checked: boolean) => selection.set(item, checked),
    dragPayload: dragPayload(item),
    onDragMove: (cid: string, items: Share.Entity.FilesItem[]) => options.onDragMove?.(cid, items),
  })

  return {
    selectMode: selection.active,
    allSelected: selection.allSelected,
    exitSelectMode: selection.clear,
    selectAll: selection.selectAll,
    contextmenuShow,
    menuItem: computed(() => selection.menu.value?.item),
    contextmenuPosition,
    itemProps,
  }
}
