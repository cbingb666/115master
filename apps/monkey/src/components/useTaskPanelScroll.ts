import type { PanelScrollAreaHandle } from '@115master/ui'
import { useResizeObserver } from '@vueuse/core'
import { computed, nextTick, shallowRef } from 'vue'

export interface TaskPanelScrollPosition {
  section: 'controls' | 'list'
  top: number
}

const twoTouchRowHeightsInRem = 6

export function useTaskPanelScroll() {
  const body = shallowRef<PanelScrollAreaHandle>()
  const list = shallowRef<PanelScrollAreaHandle>()
  const controls = shallowRef<HTMLElement>()
  const actions = shallowRef<HTMLElement>()
  const independent = shallowRef(false)
  const bodyElement = computed(() => body.value?.element)
  const listElement = computed(() => list.value?.element)
  const scrollContainer = computed(() => independent.value ? listElement.value : bodyElement.value)

  function readPosition(): TaskPanelScrollPosition | undefined {
    const target = scrollContainer.value
    if (!target)
      return undefined

    const top = Math.max(0, target.scrollTop)
    const controlsHeight = independent.value ? 0 : controls.value?.offsetHeight ?? 0
    return top > controlsHeight
      ? { section: 'list', top: top - controlsHeight }
      : { section: 'controls', top }
  }

  function scrollToPosition(position: TaskPanelScrollPosition) {
    const target = scrollContainer.value
    if (!target)
      return

    const controlsHeight = independent.value ? 0 : controls.value?.offsetHeight ?? 0
    target.scrollTop = position.section === 'list'
      ? controlsHeight + position.top
      : Math.min(controlsHeight, position.top)
  }

  useResizeObserver([bodyElement, controls, listElement, actions], async () => {
    const viewport = bodyElement.value
    const toolbar = controls.value
    const rows = listElement.value
    if (!viewport || !toolbar || !rows) {
      independent.value = false
      return
    }
    const root = viewport.ownerDocument.documentElement
    const padding = getComputedStyle(rows)
    const listInset = (Number.parseFloat(padding.paddingBlockStart) || 0) + (Number.parseFloat(padding.paddingBlockEnd) || 0)
    const available = viewport.clientHeight - toolbar.offsetHeight - listInset - (actions.value?.offsetHeight ?? 0)
    const minimum = Number.parseFloat(getComputedStyle(root).fontSize) * twoTouchRowHeightsInRem
    const fits = available >= minimum
    if (fits === independent.value)
      return

    const position = readPosition()
    independent.value = fits
    await nextTick()
    if (independent.value !== fits || bodyElement.value !== viewport || listElement.value !== rows)
      return
    if (fits)
      viewport.scrollTop = 0
    if (position?.top)
      scrollToPosition(position)
  })

  return { body, controls, list, actions, independent, scrollContainer, readPosition, scrollToPosition }
}
