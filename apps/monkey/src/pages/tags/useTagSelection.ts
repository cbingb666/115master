import type { Tag, useTagStore } from '@/store/tagList'
import { useCollectionSelection } from '@115master/ui'
import { computed } from 'vue'

export function useTagSelection(
  store: ReturnType<typeof useTagStore>,
  container: () => HTMLElement | undefined,
  activate: (tag: Tag) => void,
) {
  const selection = useCollectionSelection({
    items: () => store.filtered,
    key: tag => tag.id,
    selection: {
      has: tag => store.isSelected(tag.id),
      set: (tag, selected) => store.toggle(tag.id, selected),
      clear: store.clearSelection,
      size: () => store.selectedCount,
    },
    container,
    onActivate: activate,
  })

  const contextmenuShow = computed(() => selection.menu.value !== null)
  const contextmenuPosition = computed(() => selection.menu.value ?? { x: 0, y: 0 })

  function openContextmenu(tag: Tag, event: MouseEvent) {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    selection.openMenu(tag, { x: rect.right, y: rect.bottom })
  }

  return {
    selectMode: selection.active,
    allSelected: selection.allSelected,
    exit: selection.clear,
    selectAll: selection.selectAll,
    itemProps: selection.itemProps,
    set: selection.set,
    contextmenuShow,
    contextmenuPosition,
    openContextmenu,
    closeContextmenu: selection.closeMenu,
  }
}
